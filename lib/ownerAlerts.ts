import { getSupabaseAdmin } from "@/lib/supabase";
import { getActiveBotConfig } from "@/lib/botConfig";
import { getCalendarSettings } from "@/lib/appointments";
import { sendWhatsAppMessage } from "@/lib/whatsapp";

export type OwnerAlertCategory =
  | "handoff"
  | "important_event"
  | "urgent_appointment"
  | "appointment_cancelled"
  | "quota_exceeded";

export type OwnerAlertSeverity = "alta" | "media" | "baja";

export interface OwnerAlertPayload {
  tenantId: string;
  conversationId: string;
  contactName: string;
  contactPhone: string;
  category: OwnerAlertCategory;
  severity: OwnerAlertSeverity;
  title: string;
  reason: string;
  summary: string;
  recommendedAction?: string;
  clientInterest?: string;
  companyName?: string;
}

export interface OwnerAlertCard {
  type: "owner_alert_card";
  category: OwnerAlertCategory;
  severity: OwnerAlertSeverity;
  title: string;
  reason: string;
  summary: string;
  recommendedAction?: string;
  whatsappNotified: boolean;
}

export interface ImportantAlertDecision {
  shouldNotify: boolean;
  severity: OwnerAlertSeverity;
  reason: string;
}

/**
 * Resuelve el número de WhatsApp del dueño/responsable del tenant.
 * Prioriza `handoffAlertPhone` (Configuración del Bot) y hace fallback a `dailyReportPhone` (Agenda/Citas).
 * Evita enviarse alertas a sí mismo si el cliente coincide con el número del dueño.
 */
export function resolveOwnerAlertPhone(options: {
  handoffAlertPhone?: string | null;
  dailyReportPhone?: string | null;
  clientPhone?: string | null;
}): string | null {
  const clientDigits = (options.clientPhone || "").replace(/\D/g, "").trim();
  const candidates = [options.handoffAlertPhone, options.dailyReportPhone];

  for (const raw of candidates) {
    const digits = (raw || "").replace(/\D/g, "").trim();
    if (digits.length >= 8 && digits !== clientDigits) {
      return digits;
    }
  }

  return null;
}

/**
 * Determina si una respuesta de la IA sin handoff amerita notificar al dueño del tenant
 * por tratarse de un evento importante (pago/cierre, reclamo, urgencia, pedido VIP o alerta explícita de la IA).
 * Si `requestHandoff` es true, devuelve false porque la ruta de handoff ya emite su alerta unificada.
 */
export function shouldTriggerImportantOwnerAlert(aiResult: {
  requestHandoff?: boolean;
  notifyOwner?: boolean;
  ownerAlertReason?: string;
  ownerAlertSeverity?: OwnerAlertSeverity;
  detectedIntent?: string;
  suggestedTags?: string[];
  conversationStage?: string;
}): ImportantAlertDecision {
  if (aiResult.requestHandoff) {
    return { shouldNotify: false, severity: "media", reason: "" };
  }

  const tags = new Set((aiResult.suggestedTags || []).map((t) => t.toLowerCase()));

  if (aiResult.notifyOwner) {
    const inferredSeverity: OwnerAlertSeverity =
      aiResult.ownerAlertSeverity ||
      (tags.has("urgent") || tags.has("support") || tags.has("won") ? "alta" : "media");
    return {
      shouldNotify: true,
      severity: inferredSeverity,
      reason:
        aiResult.ownerAlertReason?.trim() ||
        "Evento importante detectado por el asistente",
    };
  }

  if (tags.has("urgent")) {
    return {
      shouldNotify: true,
      severity: "alta",
      reason: "El cliente reportó una urgencia o emergencia",
    };
  }

  if (tags.has("won") || aiResult.conversationStage === "cerrado") {
    return {
      shouldNotify: true,
      severity: "alta",
      reason: "Compra o cierre confirmado por el cliente",
    };
  }

  if (aiResult.detectedIntent === "soporte" || tags.has("support")) {
    return {
      shouldNotify: true,
      severity: "alta",
      reason: "Reclamo, garantía o soporte prioritario reportado",
    };
  }

  if (aiResult.detectedIntent === "mayoreo_negociacion" || tags.has("vip")) {
    return {
      shouldNotify: true,
      severity: "media",
      reason: "Oportunidad VIP o consulta de pedido al mayoreo",
    };
  }

  return { shouldNotify: false, severity: "baja", reason: "" };
}

/**
 * Construye el mensaje de WhatsApp para notificar al dueño del tenant.
 */
export function formatOwnerWhatsAppAlert(
  payload: OwnerAlertPayload,
  appUrl?: string
): string {
  const baseUrl = (
    appUrl ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://deploy-crm-bot.vercel.app"
  ).replace(/\/$/, "");

  const severityLabel =
    payload.severity === "alta"
      ? "🔴 ALTA"
      : payload.severity === "media"
      ? "🟡 MEDIA"
      : "🟢 BAJA";

  const headerEmoji =
    payload.category === "handoff"
      ? "🚨"
      : payload.category === "urgent_appointment"
      ? "🩺"
      : payload.category === "quota_exceeded"
      ? "⚠️"
      : payload.category === "appointment_cancelled"
      ? "❌"
      : "🔔";

  const company = payload.companyName || "CRM";
  const lines = [
    `${headerEmoji} *${payload.title} — ${company}*`,
    `👤 Cliente: ${payload.contactName} (${payload.contactPhone})`,
    `⚡ Prioridad: ${severityLabel}`,
    `📌 Motivo: ${payload.reason}`,
  ];

  if (payload.clientInterest) {
    lines.push(`🎯 Interés: ${payload.clientInterest}`);
  }
  if (payload.summary) {
    lines.push(`📝 Resumen: ${payload.summary}`);
  }
  if (payload.recommendedAction) {
    lines.push(`✅ Acción sugerida: ${payload.recommendedAction}`);
  }

  lines.push("", `Abrir chat: ${baseUrl}/chat?id=${payload.conversationId}`);
  return lines.join("\n");
}

/**
 * Notifica al dueño del tenant por WhatsApp (si tiene número configurado) y opcionalmente
 * registra una tarjeta estructurada `owner_alert_card` en la conversación para disparar
 * la alerta en tiempo real en el CRM (toast, sonido, historial y notificación de escritorio).
 */
export async function notifyTenantOwner(
  payload: OwnerAlertPayload,
  options?: {
    recordSystemCard?: boolean;
    handoffAlertPhone?: string | null;
    dailyReportPhone?: string | null;
  }
): Promise<{ whatsappSent: boolean; targetPhone: string | null; error?: string }> {
  let companyName = payload.companyName;
  let handoffAlertPhone = options?.handoffAlertPhone;
  let dailyReportPhone = options?.dailyReportPhone;

  try {
    if (handoffAlertPhone === undefined || !companyName) {
      const botConfig = await getActiveBotConfig(payload.tenantId);
      if (handoffAlertPhone === undefined) {
        handoffAlertPhone = botConfig.handoffAlertPhone;
      }
      if (!companyName) {
        companyName = botConfig.companyName;
      }
    }
  } catch {
    // Continuar con valores disponibles
  }

  try {
    if (dailyReportPhone === undefined && !handoffAlertPhone?.replace(/\D/g, "").trim()) {
      const calSettings = await getCalendarSettings(payload.tenantId);
      dailyReportPhone = calSettings.daily_report_phone;
    }
  } catch {
    // Continuar si no hay configuración de calendario
  }

  const targetPhone = resolveOwnerAlertPhone({
    handoffAlertPhone,
    dailyReportPhone,
    clientPhone: payload.contactPhone,
  });

  let whatsappSent = false;
  let errorMsg: string | undefined;

  if (targetPhone) {
    try {
      const alertText = formatOwnerWhatsAppAlert({
        ...payload,
        companyName: companyName || "CRM",
      });
      const res = await sendWhatsAppMessage(targetPhone, alertText, {
        tenantId: payload.tenantId,
      });
      whatsappSent = Boolean(res.success);
      if (!res.success) {
        errorMsg =
          typeof res.error === "string"
            ? res.error
            : JSON.stringify(res.error || "Error enviando WhatsApp");
        console.warn(
          `⚠️ [OwnerAlert] Meta rechazó alerta para ${targetPhone} (${payload.category}): ${errorMsg}`
        );
      } else {
        console.log(
          `📲 [OwnerAlert] Alerta (${payload.category}) enviada al dueño (${targetPhone}).`
        );
      }
    } catch (err: any) {
      errorMsg = err?.message || String(err);
      console.warn(`⚠️ [OwnerAlert] Error enviando alerta por WhatsApp:`, err);
    }
  } else {
    console.log(
      `ℹ️ [OwnerAlert] Sin número de alertas configurado para tenant ${payload.tenantId}; se registra alerta en CRM.`
    );
  }

  if (options?.recordSystemCard) {
    try {
      const supabase = getSupabaseAdmin();
      const card: OwnerAlertCard = {
        type: "owner_alert_card",
        category: payload.category,
        severity: payload.severity,
        title: payload.title,
        reason: payload.reason,
        summary: payload.summary,
        recommendedAction: payload.recommendedAction,
        whatsappNotified: whatsappSent,
      };
      await supabase.from("messages").insert({
        tenant_id: payload.tenantId,
        conversation_id: payload.conversationId,
        sender: "system",
        content: JSON.stringify(card),
      });
    } catch (cardErr) {
      console.warn("⚠️ [OwnerAlert] No se pudo guardar tarjeta de alerta en CRM:", cardErr);
    }
  }

  return { whatsappSent, targetPhone, error: errorMsg };
}
