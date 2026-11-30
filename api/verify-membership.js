// Compatibilidad: ahora la membresía se lee SOLO desde la sesión segura (nunca desde un email enviado).
import { obtenerSesion } from "./_lib/seguridad.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const s = await obtenerSesion(req);
  if (!s) return res.status(200).json({ membership: "free", plan_type: "general" });
  return res.status(200).json({ membership: s.membership, plan_type: s.plan_type, email: s.email });
}
