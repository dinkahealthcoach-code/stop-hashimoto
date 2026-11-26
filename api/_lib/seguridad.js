// Utilidades de seguridad compartidas (Vercel no publica archivos que empiezan con "_").
import crypto from "crypto";

export const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY;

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
