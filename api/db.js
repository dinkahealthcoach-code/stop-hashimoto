// Guarda y lee los datos de la alumna. El email SIEMPRE sale de la sesión, nunca del navegador.
import { sb, exigirSesion } from "./_lib/seguridad.js";

// Tablas y la única columna que se puede escribir en cada una.
const PERMITIDO = {
  pantry: "items",
  recipes_history: "items",
  symptoms: "registros",
  macros: "data",
  profiles: "profile_data", // nunca membership ni plan_type
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const s = await exigirSesion(req, res);
  if (!s) return;

  const { table, data, action } = req.body || {};
  const columna = PERMITIDO[table];
  if (!columna) return res.status(400).json({ error: "tabla_no_permitida" });
  const email = encodeURIComponent(s.email);

  if (action === "get") {
    const r = await sb("GET", `${table}?email=eq.${email}&select=${columna},updated_at&order=updated_at.desc&limit=1`);
    return res.status(200).json(Array.isArray(r.data) ? r.data[0] || null : null);
  }

  if (!data || typeof data !== "object" || !(columna in data)) return res.status(400).json({ error: "datos_invalidos" });
  if (JSON.stringify(data[columna] ?? null).length > 500000) return res.status(413).json({ error: "demasiado_grande" });

  const r = await sb(
    "POST",
    `${table}?on_conflict=email`,
    { email: s.email, [columna]: data[columna], updated_at: new Date().toISOString() },
    "resolution=merge-duplicates,return=representation"
  );
  const fila = Array.isArray(r.data) ? r.data[0] : null;
  return res.status(200).json(fila ? { [columna]: fila[columna] } : null);
}
