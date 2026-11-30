// Entrada segura: email + código de compra Hotmart -> sesión de 90 días en este dispositivo.
import {
  sb, hashTransaccion, normalizarTransaccion, emailValido, ipDe, mismoOrigen,
  dentroDelLimite, registrarIntento, crearSesion, ponerCookie,
} from "./_lib/seguridad.js";

const ERROR_GENERICO = "El email o el código de compra no coinciden. Revisa tu comprobante de Hotmart.";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!mismoOrigen(req)) return res.status(403).json({ error: "origen_no_permitido" });

  const email = String(req.body?.email || "").toLowerCase().trim();
  const codigo = normalizarTransaccion(req.body?.codigo);
  if (!emailValido(email) || !/^HP[0-9A-Z]{6,24}$/.test(codigo)) {
    return res.status(400).json({ error: "Revisa tu email y tu código de compra (empieza con HP)." });
  }

  const claves = [`email:${email}`, `ip:${ipDe(req)}`];
  if (!(await dentroDelLimite(claves, 5, 60))) {
    return res.status(429).json({ error: "Demasiados intentos. Espera una hora e intenta de nuevo." });
  }
  await registrarIntento(claves);

  const compra = await sb(
    "GET",
    `compras_hotmart?transaccion_hash=eq.${hashTransaccion(codigo)}&email=eq.${encodeURIComponent(email)}&select=email&limit=1`
  );
  if (!Array.isArray(compra.data) || compra.data.length === 0) {
    return res.status(401).json({ error: ERROR_GENERICO });
  }

  const p = await sb("GET", `profiles?email=eq.${encodeURIComponent(email)}&select=membership,plan_type&limit=1`);
  const perfil = Array.isArray(p.data) ? p.data[0] : null;
  if (!perfil || perfil.membership !== "premium") {
    return res.status(403).json({ error: "Tu plan no está activo. Si crees que es un error, escríbenos al soporte de Stop Hashimoto." });
  }

  const token = await crearSesion(email, req.headers["user-agent"]);
  ponerCookie(res, token);
  return res.status(200).json({ ok: true, email, membership: "premium", plan_type: perfil.plan_type || "general" });
}
