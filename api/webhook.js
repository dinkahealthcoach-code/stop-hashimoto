import { sb, hashTransaccion, igualSeguro } from "./_lib/seguridad.js";

const PLAN_COMUNIDAD_ID = "7960502";
const PLAN_GENERAL_ID = "7960716";

const ACTIVATION_EVENTS = ["PURCHASE_APPROVED", "PURCHASE_COMPLETE"];
const DEACTIVATION_EVENTS = [
  "PURCHASE_CANCELED",
  "PURCHASE_REFUNDED",
  "PURCHASE_CHARGEBACK",
  "SUBSCRIPTION_CANCELLATION",
];

function getPlanType(productId) {
  if (String(productId) === PLAN_COMUNIDAD_ID) return "community";
  if (String(productId) === PLAN_GENERAL_ID) return "general";
  return "general";
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Verificación de la firma de Hotmart (comparación en tiempo constante).
  const secret = process.env.HOTMART_WEBHOOK_SECRET;
  const signature = req.headers["x-hotmart-hottok"];
  if (!secret || !signature || !igualSeguro(signature, secret)) {
    return res.status(401).json({ error: "Invalid signature" });
  }

  const event = req.body || {};
  const eventName = event.event;
  const data = event.data || {};
  // En cancelaciones de suscripción Hotmart envía "subscriber" en vez de "buyer".
  const email = data.buyer?.email || data.subscriber?.email;
  const productId = data.product?.id;
  const transaccion = data.purchase?.transaction;

  if (!email) {
    return res.status(200).json({ received: true, processed: false, reason: "no email" });
  }
  const normalizedEmail = email.toLowerCase().trim();

  if (ACTIVATION_EVENTS.includes(eventName)) {
    const planType = getPlanType(productId);

    const up = await sb("POST", "profiles?on_conflict=email", {
      email: normalizedEmail,
      membership: "premium",
      plan_type: planType,
    }, "resolution=merge-duplicates");
    if (!up.ok) {
      console.error("Supabase upsert failed:", up.data);
      return res.status(200).json({ received: true, processed: false });
    }

    // Guardar la "llave" de acceso: el código de compra, cifrado.
    if (transaccion) {
      const k = await sb("POST", "compras_hotmart?on_conflict=transaccion_hash", {
        transaccion_hash: hashTransaccion(transaccion),
        email: normalizedEmail,
        producto_id: String(productId || ""),
      }, "resolution=merge-duplicates");
      if (!k.ok) console.error("Guardar compra failed:", k.data);
    }

    return res.status(200).json({ received: true, processed: true, action: "activated", planType });
  }

  if (DEACTIVATION_EVENTS.includes(eventName)) {
    const upd = await sb(
      "PATCH",
      `profiles?email=eq.${encodeURIComponent(normalizedEmail)}`,
      { membership: "free", plan_type: "general" }
    );
    if (!upd.ok) {
      console.error("Supabase deactivation failed:", upd.data);
      return res.status(200).json({ received: true, processed: false });
    }

    // Cerrar todas las sesiones abiertas de esa alumna al instante.
    await sb(
      "PATCH",
      `sesiones?email=eq.${encodeURIComponent(normalizedEmail)}&revocada=eq.false`,
      { revocada: true }
    );

    return res.status(200).json({ received: true, processed: true, action: "deactivated" });
  }

  return res.status(200).json({ received: true, processed: false, reason: "event not handled", event: eventName });
}
