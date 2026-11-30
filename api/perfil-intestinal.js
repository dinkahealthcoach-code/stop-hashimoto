// Perfil intestinal de la alumna (solo Plan Comunidad). Leer, guardar, autorizar y borrar.
import { sb, exigirSesion } from "./_lib/seguridad.js";
import { FASES_NOMBRE, DIAGNOSTICOS, ESTADOS_ALIMENTO, VERSION_CONSENTIMIENTO } from "./_lib/reglas-dinkia.js";

const CAMPOS = "fase,diagnosticos,fodmap,reintroducidos,consentimiento_version,consentimiento_at,uso_anonimo,updated_at";

function limpiarReintroducidos(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.slice(0, 40).map((x) => ({
    nombre: String(x?.nombre || "").slice(0, 60).trim(),
    estado: ESTADOS_ALIMENTO.includes(x?.estado) ? x.estado : "probando",
    fecha: String(x?.fecha || "").slice(0, 10),
  })).filter((x) => x.nombre);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const s = await exigirSesion(req, res, { plan: "community" });
  if (!s) return;
  const filtro = `email=eq.${encodeURIComponent(s.email)}`;

  if (req.method === "GET") {
    const r = await sb("GET", `perfil_intestinal?${filtro}&select=${CAMPOS}&limit=1`);
    const fila = Array.isArray(r.data) ? r.data[0] : null;
    return res.status(200).json({ perfil: fila || null, version_vigente: VERSION_CONSENTIMIENTO });
  }

  const b = req.body || {};

  if (b.accion === "consentir") {
    const r = await sb("POST", "perfil_intestinal?on_conflict=email", {
      email: s.email,
      consentimiento_version: VERSION_CONSENTIMIENTO,
      consentimiento_at: new Date().toISOString(),
      uso_anonimo: b.uso_anonimo === true,
      updated_at: new Date().toISOString(),
    }, "resolution=merge-duplicates,return=representation");
    return res.status(r.ok ? 200 : 500).json({ ok: r.ok });
  }

  if (b.accion === "guardar") {
    const fila = {
      email: s.email,
      fase: FASES_NOMBRE[b.fase] ? b.fase : "eliminacion",
      diagnosticos: Array.isArray(b.diagnosticos) ? b.diagnosticos.filter((d) => DIAGNOSTICOS.includes(d)) : [],
      fodmap: b.fodmap === true,
      reintroducidos: limpiarReintroducidos(b.reintroducidos),
      updated_at: new Date().toISOString(),
    };
    const r = await sb("POST", "perfil_intestinal?on_conflict=email", fila, "resolution=merge-duplicates,return=representation");
    return res.status(r.ok ? 200 : 500).json({ ok: r.ok });
  }

  if (b.accion === "borrar") {
    await sb("DELETE", `perfil_intestinal?${filtro}`, null, "return=minimal");
    await sb("DELETE", `dinkia_uso?${filtro}`, null, "return=minimal");
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ error: "accion_no_valida" });
}
