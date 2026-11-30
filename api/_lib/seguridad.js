// Utilidades de seguridad compartidas (Vercel no publica archivos que empiezan con "_").
import crypto from "crypto";

export const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY;

const COOKIE = "sh_sesion";
const DIAS_SESION = 90;
const MAX_DISPOSITIVOS = 1;

// Llamada al REST de Supabase con la clave secreta (solo servidor).
export async function sb(method, path, body = null, prefer = "return=representation") {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      Prefer: prefer,
    },
    body: body ? JSON.stringify(body) : null,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

const q = (v) => encodeURIComponent(String(v));

// Normaliza un código de compra Hotmart: "hp 1234-5678" -> "HP12345678".
export function normalizarTransaccion(t) {
  return String(t || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Hash con clave secreta (HMAC-SHA256). Sin la clave, el hash no sirve para adivinar códigos.
export function hashTransaccion(t) {
  const clave = process.env.HOTMART_WEBHOOK_SECRET || "";
  return crypto.createHmac("sha256", clave).update(normalizarTransaccion(t)).digest("hex");
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

// Comparación en tiempo constante (evita ataques de tiempo).
export function igualSeguro(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

export function emailValido(e) {
  return typeof e === "string" && e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

export function ipDe(req) {
  return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "desconocida";
}

// Solo aceptamos peticiones que vienen de la propia app (protección CSRF).
export function mismoOrigen(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// ── Cookies de sesión ────────────────────────────────────────────────────────
function leerCookie(req) {
  const raw = req.headers.cookie || "";
  for (const parte of raw.split(";")) {
    const i = parte.indexOf("=");
    if (i > -1 && parte.slice(0, i).trim() === COOKIE) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return null;
}
export function ponerCookie(res, token) {
  res.setHeader("Set-Cookie", `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DIAS_SESION * 86400}`);
}
export function borrarCookie(res) {
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}

// ── Sesiones ─────────────────────────────────────────────────────────────────
export async function crearSesion(email, dispositivo) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expira = new Date(Date.now() + DIAS_SESION * 86400000).toISOString();
  await sb("POST", "sesiones", {
    token_hash: hashToken(token), email, dispositivo: String(dispositivo || "").slice(0, 200), expira_at: expira,
  }, "return=minimal");
  // Un solo dispositivo: al entrar en uno nuevo, se cierra la sesión anterior.
  const act = await sb("GET", `sesiones?email=eq.${q(email)}&revocada=eq.false&select=token_hash&order=creado_at.desc`);
  const sobran = Array.isArray(act.data) ? act.data.slice(MAX_DISPOSITIVOS) : [];
  for (const s of sobran) {
    await sb("PATCH", `sesiones?token_hash=eq.${q(s.token_hash)}`, { revocada: true }, "return=minimal");
  }
  return token;
}

export async function obtenerSesion(req) {
  const token = leerCookie(req);
  if (!token || token.length > 100) return null;
  const th = hashToken(token);
  const r = await sb("GET", `sesiones?token_hash=eq.${q(th)}&select=email,expira_at,revocada,ultimo_uso&limit=1`);
  const s = Array.isArray(r.data) ? r.data[0] : null;
  if (!s || s.revocada || new Date(s.expira_at) < new Date()) return null;
  if (Date.now() - new Date(s.ultimo_uso).getTime() > 3600000) {
    await sb("PATCH", `sesiones?token_hash=eq.${q(th)}`, { ultimo_uso: new Date().toISOString() }, "return=minimal");
  }
  const p = await sb("GET", `profiles?email=eq.${q(s.email)}&select=membership,plan_type&limit=1`);
  const perfil = Array.isArray(p.data) ? p.data[0] : null;
  return {
    email: s.email,
    tokenHash: th,
    membership: perfil?.membership === "premium" ? "premium" : "free",
    plan_type: perfil?.plan_type || "general",
  };
}

// Exige sesión válida. Devuelve la sesión o responde con error y devuelve null.
export async function exigirSesion(req, res, { premium = false, plan = null } = {}) {
  if (!mismoOrigen(req)) { res.status(403).json({ error: "origen_no_permitido" }); return null; }
  const s = await obtenerSesion(req);
  if (!s) { res.status(401).json({ error: "sin_sesion" }); return null; }
  if ((premium || plan) && s.membership !== "premium") { res.status(403).json({ error: "plan_inactivo" }); return null; }
  if (plan && s.plan_type !== plan) { res.status(403).json({ error: "solo_comunidad" }); return null; }
  return s;
}

// ── Límite de intentos (anti fuerza bruta) ───────────────────────────────────
export async function dentroDelLimite(claves, max, minutos) {
  const desde = new Date(Date.now() - minutos * 60000).toISOString();
  for (const c of claves) {
    const r = await sb("GET", `intentos_acceso?clave=eq.${q(c)}&creado_at=gte.${q(desde)}&select=id&limit=${max}`);
    if (Array.isArray(r.data) && r.data.length >= max) return false;
  }
  return true;
}
export async function registrarIntento(claves) {
  await sb("POST", "intentos_acceso", claves.map((clave) => ({ clave })), "return=minimal");
}
