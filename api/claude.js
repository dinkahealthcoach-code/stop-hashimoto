// IA de recetas y etiquetas: solo para planes activos y con límites, para que nadie use tu clave.
import { exigirSesion } from "./_lib/seguridad.js";

const MODELOS = ["claude-haiku-4-5-20251001", "claude-haiku-5-5", "claude-sonnet-5-5"];

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: { message: "Method not allowed" } });
  const s = await exigirSesion(req, res, { premium: true });
  if (!s) return;

  const { model, max_tokens, messages, system } = req.body || {};
  if (!MODELOS.includes(model) || !Array.isArray(messages) || messages.length === 0 || messages.length > 20) {
    return res.status(400).json({ error: { message: "Solicitud no válida" } });
  }
  if (JSON.stringify(req.body).length > 3000000) return res.status(413).json({ error: { message: "Imagen demasiado grande" } });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: Math.min(Number(max_tokens) || 1500, 4000),
        messages,
        ...(typeof system === "string" ? { system } : {}),
      }),
    });
    const data = await r.json();
    return res.status(r.status).json(data);
  } catch (e) {
    return res.status(500).json({ error: { message: "Error de conexión con la IA" } });
  }
}
