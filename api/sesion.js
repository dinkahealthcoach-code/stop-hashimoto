// GET: estado de la sesión de este dispositivo. POST {accion:"salir"}: cierra la sesión.
import { sb, obtenerSesion, borrarCookie, mismoOrigen } from "./_lib/seguridad.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") {
    const s = await obtenerSesion(req);
    if (!s) return res.status(200).json({ activa: false });
    return res.status(200).json({ activa: true, email: s.email, membership: s.membership, plan_type: s.plan_type });
  }
  if (req.method === "POST" && req.body?.accion === "salir") {
    if (!mismoOrigen(req)) return res.status(403).json({ error: "origen_no_permitido" });
    const s = await obtenerSesion(req);
    if (s) await sb("PATCH", `sesiones?token_hash=eq.${s.tokenHash}`, { revocada: true }, "return=minimal");
    borrarCookie(res);
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: "Method not allowed" });
}
