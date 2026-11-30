// DinkIA: responde con las reglas del Método ERI y el perfil de la alumna. Solo Plan Comunidad.
// No guarda conversaciones ni fotos: solo cuenta las consultas del día.
import { sb, exigirSesion } from "./_lib/seguridad.js";
import { REGLAS_DINKIA, FASES_NOMBRE, LIMITE_FOTOS, LIMITE_PREGUNTAS } from "./_lib/reglas-dinkia.js";

const MODELO_FOTO = "claude-sonnet-5-5";
const MODELO_TEXTO = "claude-haiku-5-5";
const TIPOS_IMAGEN = ["image/jpeg", "image/png", "image/webp"];
const ESTADOS = { si: 1, cuidado: 1, evita: 1 };

const txt = (v, n) => String(v ?? "").slice(0, n);

function limpiarRespuesta(r) {
  const tipo = ["plato", "respuesta", "dosis", "medicamento", "alarma"].includes(r?.tipo) ? r.tipo : "respuesta";
  const out = { tipo, texto: txt(r?.texto, 1200), fuente: r?.fuente === "funcional" ? "funcional" : "metodo" };
  if (tipo === "dosis") out.pregunta_coach = txt(r?.pregunta_coach, 600);
  if (tipo === "plato" && r?.plato) {
    out.plato = {
      puntaje: Math.max(0, Math.min(100, Math.round(Number(r.plato.puntaje) || 0))),
      titulo: txt(r.plato.titulo, 120),
      items: (Array.isArray(r.plato.items) ? r.plato.items : []).slice(0, 15).map((i) => ({
        nombre: txt(i?.nombre, 80),
        estado: ESTADOS[i?.estado] ? i.estado : "si",
        regla: ["ERI", "FODMAP"].includes(i?.regla) ? i.regla : "",
        nota: txt(i?.nota, 240),
      })),
      cambios: (Array.isArray(r.plato.cambios) ? r.plato.cambios : []).slice(0, 6).map((c) => ({ de: txt(c?.de, 80), a: txt(c?.a, 120) })),
    };
  }
  return out;
}

// Si la IA no entrega un JSON válido (comillas sin escapar, saltos de línea, respuesta cortada),
// rescata los campos de texto: la alumna nunca ve código.
const CAMPOS = "tipo|texto|fuente|pregunta_coach|plato";
function campo(t, nombre) {
  const re = new RegExp(`"${nombre}"\\s*:\\s*"([\\s\\S]*?)"\\s*(?:,\\s*"(?:${CAMPOS})"|\\}\\s*$)`);
  const m = t.match(re);
  if (!m) return "";
  return m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
}
function parsear(texto) {
  const t = String(texto || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(t); } catch {}
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  if (t.startsWith("{")) {
    let tx = campo(t, "texto");
    if (!tx) {
      const a = t.match(/"texto"\s*:\s*"([\s\S]*)/);
      if (a) tx = a[1].replace(/"\s*[,}][\s\S]*$/, "").replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
    }
    const tipo = campo(t, "tipo");
    const out = { tipo: tipo === "dosis" || tipo === "medicamento" || tipo === "alarma" ? tipo : "respuesta", texto: tx || "No alcancé a terminar la respuesta. Pregúntamelo otra vez, por favor.", fuente: campo(t, "fuente") === "funcional" ? "funcional" : "metodo" };
    const pc = campo(t, "pregunta_coach");
    if (pc) out.pregunta_coach = pc;
    return out;
  }
  return { tipo: "respuesta", texto: t };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const s = await exigirSesion(req, res, { plan: "community" });
  if (!s) return;

  const mensaje = txt(req.body?.mensaje, 1000).trim();
  const imagen = req.body?.imagen;
  const historial = Array.isArray(req.body?.historial) ? req.body.historial.slice(-6) : [];
  if (!mensaje && !imagen) return res.status(400).json({ error: "mensaje_vacio" });
  if (imagen) {
    if (!TIPOS_IMAGEN.includes(imagen?.tipo) || typeof imagen?.datos !== "string" || imagen.datos.length > 2000000 || !/^[A-Za-z0-9+/=]+$/.test(imagen.datos)) {
      return res.status(400).json({ error: "imagen_no_valida" });
    }
  }

  // Perfil y autorización de datos de salud.
  const p = await sb("GET", `perfil_intestinal?email=eq.${encodeURIComponent(s.email)}&select=fase,diagnosticos,fodmap,reintroducidos,consentimiento_at&limit=1`);
  const perfil = Array.isArray(p.data) ? p.data[0] : null;
  if (!perfil?.consentimiento_at) return res.status(403).json({ error: "consentimiento" });

  // Topes diarios separados: fotos y preguntas (se cuentan en la base de datos, no en el celular).
  const u = await sb("POST", "rpc/dinkia_consumir2", { p_email: s.email, p_foto: !!imagen });
  if (!u.ok || !u.data || typeof u.data !== "object") {
    console.error("DinkIA contador:", u.status);
    return res.status(503).json({ error: "ia_no_disponible" });
  }
  const fotosUsadas = Number(u.data.fotos) || 0;
  const preguntasUsadas = Number(u.data.textos) || 0;
  const restantes = {
    fotos: Math.max(0, LIMITE_FOTOS - fotosUsadas),
    preguntas: Math.max(0, LIMITE_PREGUNTAS - preguntasUsadas),
  };
  if (imagen ? fotosUsadas > LIMITE_FOTOS : preguntasUsadas > LIMITE_PREGUNTAS) {
    return res.status(429).json({ error: "limite", tipo: imagen ? "foto" : "texto", restantes });
  }

  const reintro = (perfil.reintroducidos || []).map((r) => `${r.nombre} (${r.estado})`).join(", ") || "ninguno";
  const perfilTxt = `PERFIL DE LA ALUMNA: fase ${FASES_NOMBRE[perfil.fase] || "Eliminación"}; diagnósticos: ${(perfil.diagnosticos || []).join(", ") || "ninguno"}; restricción FODMAP: ${perfil.fodmap ? "ACTIVA" : "no"}; alimentos reintroducidos: ${reintro}.`;
  const hist = historial.map((h) => `${h?.r === "u" ? "Alumna" : "DinkIA"}: ${txt(h?.t, 400)}`).join("\n");
  const texto = `${perfilTxt}\n\n${hist ? "CONVERSACIÓN PREVIA:\n" + hist + "\n\n" : ""}MENSAJE DE LA ALUMNA: ${mensaje || "¿Cómo va mi plato?"}${imagen ? "\n(Adjunta una foto de su plato.)" : ""}`;

  const content = [];
  if (imagen) content.push({ type: "image", source: { type: "base64", media_type: imagen.tipo, data: imagen.datos } });
  content.push({ type: "text", text: texto });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: imagen ? MODELO_FOTO : MODELO_TEXTO,
        max_tokens: imagen ? 2500 : 1800,
        system: [{ type: "text", text: REGLAS_DINKIA, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content }],
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      console.error("DinkIA API error:", r.status, data?.error?.type);
      return res.status(502).json({ error: "ia_no_disponible" });
    }
    const salida = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    if (data.stop_reason === "max_tokens") console.error("DinkIA: respuesta cortada", imagen ? "foto" : "texto", salida.length);
    return res.status(200).json({ respuesta: limpiarRespuesta(parsear(salida)), restantes });
  } catch (e) {
    return res.status(502).json({ error: "ia_no_disponible" });
  }
}
