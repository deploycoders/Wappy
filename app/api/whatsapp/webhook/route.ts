import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  generateAIResponse,
  cleanJsonArtifacts,
  transcribeAudioWithGemini,
  analyzeImageWithGemini,
  generateHandoffSummary,
} from "@/lib/ai";
import { sendWhatsAppMessage, sendWhatsAppImage, downloadWhatsAppMedia } from "@/lib/whatsapp";
import {
  formatMetaErrorSummary,
  resolveIncomingWhatsAppSender,
} from "@/lib/whatsappSender";
import {
  evaluateTenantAiQuota,
  getNextMonthlyResetIso,
} from "@/lib/planQuota";
import {
  searchCatalog,
  formatCatalogForPrompt,
  filterCatalogProductsForPhotoSend,
  normalizeImageUrl,
} from "@/lib/catalog";
import { uploadWhatsAppMediaToStorage } from "@/lib/mediaStorage";
import { getActiveBotConfig } from "@/lib/botConfig";
import {
  bookAppointment,
  cancelAppointment,
  formatAvailabilityForPrompt,
  formatLocalDateTimeSpanish,
  getCalendarSettings,
  rescheduleAppointment,
  updateAppointmentDetails,
} from "@/lib/appointments";
import { VALID_CRM_TAG_IDS } from "@/lib/tags";
import {
  notifyTenantOwner,
  shouldTriggerImportantOwnerAlert,
} from "@/lib/ownerAlerts";

// Permitir hasta 60s en Vercel Serverless para descarga de audios/fotos + Gemini + envío WhatsApp
export const maxDuration = 60;

/**
 * Verifica la firma criptográfica HMAC-SHA256 de Meta (X-Hub-Signature-256)
 * si WHATSAPP_APP_SECRET está configurado en el entorno.
 */
function verifyMetaSignature(rawBody: string, signatureHeader: string | null): boolean {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) return true; // Opcional hasta que se configure el App Secret en Vercel
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;

  const expected =
    "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");

  const sigBuf = Buffer.from(signatureHeader, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

// 1. Verificación del Webhook por parte de Meta (GET)
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);

  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || "crm_bot_secret_token_2026";

  if (mode === "subscribe" && token === verifyToken) {
    console.log("✅ Webhook verificado con éxito por Meta");
    return new NextResponse(challenge, { status: 200 });
  }

  console.warn("❌ Fallo de verificación de Webhook: Token incorrecto");
  return new NextResponse("Token de verificación no válido", { status: 403 });
}

// Caché global en memoria para deduplicar mensajes reintentados por Meta
const processedMessageIds = new Map<string, number>();

function isDuplicateMessage(msgId: string): boolean {
  if (!msgId) return false;
  const now = Date.now();
  // Limpiar mensajes con más de 10 minutos
  for (const [id, timestamp] of processedMessageIds.entries()) {
    if (now - timestamp > 10 * 60 * 1000) {
      processedMessageIds.delete(id);
    }
  }
  if (processedMessageIds.has(msgId)) {
    return true;
  }
  processedMessageIds.set(msgId, now);
  return false;
}

// 2. Recepción y procesamiento de Mensajes entrantes de WhatsApp (POST)
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get("x-hub-signature-256");

    if (!verifyMetaSignature(rawBody, signature)) {
      console.warn("❌ Firma X-Hub-Signature-256 inválida. Webhook rechazado.");
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const body = JSON.parse(rawBody);

    const entries = body.entry;
    if (!entries || entries.length === 0) {
      return NextResponse.json({ status: "ignored" });
    }

    const supabase = getSupabaseAdmin();

    for (const entry of entries) {
      const changes = entry.changes || [];
      for (const change of changes) {
        const value = change.value;
        if (!value) continue;

        // Meta identifies the receiving business number on each event.
        const phoneNumberId = value.metadata?.phone_number_id
          ? String(value.metadata.phone_number_id).trim()
          : "";
        const displayPhoneDigits = value.metadata?.display_phone_number
          ? String(value.metadata.display_phone_number).replace(/\D/g, "")
          : "";

        let channel: any = null;
        if (phoneNumberId) {
          const { data: byId } = await supabase
            .from("tenant_channels")
            .select("tenant_id, tenants(id, is_active)")
            .eq("provider", "whatsapp")
            .eq("external_id", phoneNumberId)
            .eq("is_active", true)
            .maybeSingle();
          channel = byId;
        }

        // Respaldo por si el administrador registró los dígitos del número en lugar del Phone Number ID
        if (!channel && displayPhoneDigits) {
          const { data: byDigits } = await supabase
            .from("tenant_channels")
            .select("tenant_id, tenants(id, is_active)")
            .eq("provider", "whatsapp")
            .in("external_id", [
              displayPhoneDigits,
              `+${displayPhoneDigits}`,
              displayPhoneDigits.replace(/^58/, "0"),
            ])
            .eq("is_active", true)
            .maybeSingle();
          channel = byDigits;
        }

        if (channel?.tenants && channel.tenants.is_active === false) {
          console.warn(
            `Webhook pausado: el tenant ${channel.tenant_id} se encuentra suspendido (is_active = false).`
          );
          continue;
        }

        let tenantId: string | undefined = channel?.tenant_id;

        // Fallback exclusivo para la organización 'legacy' sólo si coincide exactamente con WHATSAPP_PHONE_NUMBER_ID
        if (!tenantId && phoneNumberId && phoneNumberId === process.env.WHATSAPP_PHONE_NUMBER_ID) {
          const { data: legacyTenant } = await supabase
            .from("tenants")
            .select("id, is_active")
            .eq("slug", "legacy")
            .maybeSingle();
          if (legacyTenant?.is_active !== false) {
            tenantId = legacyTenant?.id;
          }
        }

        if (!tenantId) {
          console.warn(
            `Webhook ignorado: canal WhatsApp no asociado a ningún tenant activo (${phoneNumberId || "sin phone_number_id"}).`
          );
          continue;
        }

        // Procesar confirmaciones de entrega y lectura (statuses) y registrar fallos reales de Meta
        if (value.statuses && Array.isArray(value.statuses)) {
          for (const statusUpdate of value.statuses) {
            if (statusUpdate.status === "failed") {
              const errSummary = formatMetaErrorSummary(statusUpdate.errors?.[0] || statusUpdate.errors);
              console.error(
                `❌ Meta WhatsApp FALLÓ entrega: Mensaje ${statusUpdate.id} -> Destinatario ${statusUpdate.recipient_id} | ${errSummary}`
              );
              try {
                const rawRec = String(statusUpdate.recipient_id || "").trim();
                const digits = rawRec.replace(/\D/g, "");
                const candidateKeys = [
                  digits ? `+${digits}` : "",
                  rawRec ? `bsuid:${rawRec}` : "",
                  rawRec,
                ].filter(Boolean);

                if (candidateKeys.length > 0) {
                  const { data: failedContact } = await supabase
                    .from("contacts")
                    .select("id")
                    .eq("tenant_id", tenantId)
                    .in("phone", candidateKeys)
                    .maybeSingle();

                  if (failedContact?.id) {
                    const { data: failedConv } = await supabase
                      .from("conversations")
                      .select("id")
                      .eq("tenant_id", tenantId)
                      .eq("contact_id", failedContact.id)
                      .order("last_message_at", { ascending: false })
                      .limit(1)
                      .maybeSingle();

                    if (failedConv?.id) {
                      await supabase.from("messages").insert({
                        tenant_id: tenantId,
                        conversation_id: failedConv.id,
                        sender: "system",
                        content: `Aviso de entrega WhatsApp: Meta no pudo entregar el mensaje (${errSummary}).`,
                      });
                    }
                  }
                }
              } catch (statusErr) {
                console.warn("No se pudo registrar aviso de fallo de entrega:", statusErr);
              }
            } else {
              console.log(
                `📡 Estado WhatsApp: Mensaje ${statusUpdate.id} -> ${statusUpdate.status} (Destinatario: ${statusUpdate.recipient_id})`
              );
            }
          }
        }

        if (!value.messages) continue;

        const contactProfile = value.contacts?.[0];
        const contactName = contactProfile?.profile?.name || "Cliente WhatsApp";

        for (const msg of value.messages) {
          // DEDUPLICACIÓN: En memoria + persistente en Supabase (wamid) para entornos Serverless
          if (msg.id && isDuplicateMessage(msg.id)) {
            console.log(`⏩ Mensaje duplicado ${msg.id} de WhatsApp ignorado (memoria).`);
            continue;
          }

          if (msg.id) {
            const { data: existingWamid, error: wamidErr } = await supabase
              .from("messages")
              .select("id")
              .eq("tenant_id", tenantId)
              .eq("external_message_id", msg.id)
              .maybeSingle();

            if (!wamidErr && existingWamid) {
              console.log(`⏩ Mensaje duplicado ${msg.id} ignorado (ya registrado en Supabase).`);
              continue;
            }
          }

          const resolvedSender = resolveIncomingWhatsAppSender(msg, contactProfile);
          if (!resolvedSender) {
            console.warn(
              "⚠️ Mensaje de WhatsApp ignorado: remitente sin teléfono ni BSUID válido.",
              JSON.stringify({ from: msg.from, from_user_id: msg.from_user_id, contactProfile })
            );
            continue;
          }

          const fromPhone = resolvedSender.contactKey;
          let messageText = "";
          let incomingMediaUrl: string | null = null;
          let incomingMediaType: "image" | "audio" | "document" | null = null;

          if (msg.type === "text") {
            messageText = msg.text.body;
          } else if (msg.type === "audio" || msg.type === "voice") {
            const mediaId = msg.audio?.id || msg.voice?.id;
            if (mediaId) {
              console.log(`🎙️ Descargando y transcribiendo nota de voz de ${fromPhone} (Media ID: ${mediaId})...`);
              const downloaded = await downloadWhatsAppMedia(mediaId, { tenantId });
              if (downloaded) {
                const [transcription, storedUrl] = await Promise.all([
                  transcribeAudioWithGemini(downloaded.buffer, downloaded.mimeType),
                  uploadWhatsAppMediaToStorage({
                    tenantId,
                    buffer: downloaded.buffer,
                    mimeType: downloaded.mimeType,
                    kind: "audio",
                    mediaId,
                  }),
                ]);
                incomingMediaUrl = storedUrl;
                incomingMediaType = storedUrl ? "audio" : null;
                messageText = `🎤 [Nota de voz]: "${transcription}"`;
                console.log(`✅ Nota de voz transcrita para ${fromPhone}: "${transcription}"`);
              } else {
                messageText = "🎤 [Nota de voz recibida]";
              }
            } else {
              messageText = "🎤 [Nota de voz recibida]";
            }
          } else if (msg.type === "image") {
            const mediaId = msg.image?.id;
            const caption = msg.image?.caption || "";
            if (mediaId) {
              console.log(`📷 Descargando y analizando imagen de ${fromPhone} (Media ID: ${mediaId})...`);
              const downloaded = await downloadWhatsAppMedia(mediaId, { tenantId });
              if (downloaded) {
                // Obtener catálogo para que la visión compare y reconozca modelos/referencias reales
                const catalogItems = await searchCatalog(tenantId, caption || "", 15);
                const catalogCtx = formatCatalogForPrompt(catalogItems);
                const [visionResult, storedUrl] = await Promise.all([
                  analyzeImageWithGemini(
                    downloaded.buffer,
                    downloaded.mimeType,
                    catalogCtx,
                    caption
                  ),
                  uploadWhatsAppMediaToStorage({
                    tenantId,
                    buffer: downloaded.buffer,
                    mimeType: downloaded.mimeType,
                    kind: "image",
                    mediaId,
                  }),
                ]);
                incomingMediaUrl = storedUrl;
                incomingMediaType = storedUrl ? "image" : null;
                const itemsTag =
                  visionResult.identifiedItems.length > 0
                    ? ` [Detectado: ${visionResult.identifiedItems.join(", ")}]`
                    : "";
                messageText = `📷 [Foto analizada]: "${visionResult.description}"${itemsTag}${caption ? ` (Nota: "${caption}")` : ""}`;
                console.log(`✅ Imagen analizada para ${fromPhone}: "${visionResult.description}"`);
              } else {
                messageText = caption ? `📷 [Foto]: ${caption}` : "📷 [Foto recibida]";
              }
            } else {
              messageText = caption ? `📷 [Foto]: ${caption}` : "📷 [Foto recibida]";
            }
          } else {
            messageText = `[Mensaje de tipo ${msg.type}]`;
          }

          // A. Buscar o crear el contacto
          let contactId: string | null = null;
          const { data: existingContact } = await supabase
            .from("contacts")
            .select("id, name")
            .eq("tenant_id", tenantId)
            .eq("phone", fromPhone)
            .single();

          if (existingContact) {
            contactId = existingContact.id;
          } else {
            const { data: newContact, error: contactError } = await supabase
              .from("contacts")
              .insert({ tenant_id: tenantId, phone: fromPhone, name: contactName })
              .select("id")
              .single();

            if (contactError) {
              console.error("Error al crear contacto:", contactError);
              continue;
            }
            contactId = newContact.id;
          }

          // B. Buscar o crear la conversación
          let conversationId: string | null = null;
          let convStatus = "ai_active";

          const { data: existingConv } = await supabase
            .from("conversations")
            .select("id, status")
            .eq("tenant_id", tenantId)
            .eq("contact_id", contactId)
            .order("created_at", { ascending: false })
            .limit(1)
            .single();

          if (existingConv) {
            conversationId = existingConv.id;
            convStatus = existingConv.status;
          } else {
            const nowIso = new Date().toISOString();
            let { data: newConv, error: convError } = await supabase
              .from("conversations")
              .insert({
                tenant_id: tenantId,
                contact_id: contactId,
                channel: "whatsapp",
                status: "ai_active",
                last_message_preview: messageText,
                last_message_at: nowIso,
                last_customer_message_at: nowIso,
                pipeline_stage: "nuevo",
              })
              .select("id, status")
              .single();

            // Fallback si aún no se ha ejecutado la migración 03 (last_customer_message_at / pipeline_stage)
            if (convError) {
              const fallbackRes = await supabase
                .from("conversations")
                .insert({
                  tenant_id: tenantId,
                  contact_id: contactId,
                  channel: "whatsapp",
                  status: "ai_active",
                  last_message_preview: messageText,
                  last_message_at: nowIso,
                })
                .select("id, status")
                .single();
              newConv = fallbackRes.data;
              convError = fallbackRes.error;
            }

            if (convError || !newConv) {
              console.error("Error al crear conversación:", convError);
              continue;
            }
            conversationId = newConv.id;
            convStatus = newConv.status;
          }

          // C. Guardar el mensaje entrante del cliente y obtener su ID (con media_url y external_message_id)
          let currentMsgId: string | null = null;
          const clientMsgPayload: Record<string, any> = {
            tenant_id: tenantId,
            conversation_id: conversationId,
            sender: "client",
            content: messageText,
          };
          if (msg.id) clientMsgPayload.external_message_id = msg.id;
          if (incomingMediaUrl) {
            clientMsgPayload.media_url = incomingMediaUrl;
            clientMsgPayload.media_type = incomingMediaType;
          }

          let { data: insertedMsg, error: msgInsertErr } = await supabase
            .from("messages")
            .insert(clientMsgPayload)
            .select("id")
            .single();

          // Fallback si aún no existe la columna external_message_id / media_url en BD
          if (msgInsertErr && msgInsertErr.code !== "23505") {
            const fallbackMsg = await supabase
              .from("messages")
              .insert({
                tenant_id: tenantId,
                conversation_id: conversationId,
                sender: "client",
                content: messageText,
              })
              .select("id")
              .single();
            insertedMsg = fallbackMsg.data;
            msgInsertErr = fallbackMsg.error;
          } else if (msgInsertErr?.code === "23505") {
            console.log(`⏩ Mensaje duplicado ${msg.id} bloqueado por índice único.`);
            continue;
          }

          if (msgInsertErr) {
            console.error("Error al insertar mensaje del cliente:", msgInsertErr);
          } else if (insertedMsg) {
            currentMsgId = insertedMsg.id;
          }

          // Cancelar cualquier seguimiento automático pendiente porque el cliente ya respondió
          if (conversationId) {
            await supabase
              .from("scheduled_followups")
              .update({ status: "cancelled" })
              .eq("tenant_id", tenantId)
              .eq("conversation_id", conversationId)
              .eq("status", "pending");
          }

          // Actualizar vista previa y hora del cliente (Ventana 24h)
          const updateNowIso = new Date().toISOString();
          const { error: convUpdateErr } = await supabase
            .from("conversations")
            .update({
              last_message_preview: messageText,
              last_message_at: updateNowIso,
              last_customer_message_at: updateNowIso,
            })
            .eq("tenant_id", tenantId)
            .eq("id", conversationId);

          if (convUpdateErr) {
            await supabase
              .from("conversations")
              .update({
                last_message_preview: messageText,
                last_message_at: updateNowIso,
              })
              .eq("tenant_id", tenantId)
              .eq("id", conversationId);
          }

          console.log(`📩 Mensaje de ${fromPhone}: "${messageText}" | Estado: ${convStatus}`);

          // D. LÓGICA DE DECISIÓN: ¿Responde la IA o interviene el humano?
          // Si la conversación estaba resuelta y el cliente vuelve a escribir, reactivar la IA
          if (convStatus === "resolved") {
            convStatus = "ai_active";
            await supabase
              .from("conversations")
              .update({ status: "ai_active" })
              .eq("tenant_id", tenantId)
              .eq("id", conversationId);
          }

          // FIX CRÍTICO HANDOFF (Pieza 5): Si la conversación está en manos del asesor humano
          // (waiting_agent o human_takeover), la IA DEBE PERMANECER SILENCIADA para no hablar
          // encima del asesor. El mensaje del cliente queda guardado en el CRM.
          if (convStatus === "waiting_agent" || convStatus === "human_takeover") {
            console.log(
              `⏸️ Mensaje del cliente recibido mientras la conversación está asignada a atención humana (${convStatus}). El bot permanece silenciado.`
            );
            continue;
          }

          if (convStatus === "ai_active" && conversationId) {
            // Buffer y Debounce Serverless Seguro:
            // Esperamos 3.5 segundos dentro de la solicitud para que si el cliente envía varios mensajes
            // seguidos, el bot los consolide y responda con un único mensaje unificado.
            const DEBOUNCE_WAIT_MS = 2000;
            console.log(`⏳ Esperando ${DEBOUNCE_WAIT_MS / 1000}s para ver si el cliente ${fromPhone} envía más mensajes...`);
            await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_WAIT_MS));

            // Consultar si ha entrado un mensaje más nuevo de este cliente después de este
            if (currentMsgId) {
              const { data: latestClientMsgs } = await supabase
                .from("messages")
                .select("id, created_at")
                .eq("tenant_id", tenantId)
                .eq("conversation_id", conversationId)
                .eq("sender", "client")
                .order("created_at", { ascending: false })
                .limit(1);

              const latestId = latestClientMsgs?.[0]?.id;
              if (latestId && latestId !== currentMsgId) {
                console.log(`⏩ Mensaje posterior detectado (${latestId} vs ${currentMsgId}) para ${fromPhone}. Este webhook delega la respuesta al mensaje más reciente.`);
                continue;
              }
            }

            // Verificar si el estado de la conversación sigue siendo ai_active (por si intervino un asesor)
            const { data: currentConv } = await supabase
              .from("conversations")
              .select("status")
              .eq("tenant_id", tenantId)
              .eq("id", conversationId)
              .single();

            if (currentConv && currentConv.status !== "ai_active") {
              console.log(`⏸️ IA silenciada para ${fromPhone} (Estado actual: ${currentConv.status}).`);
              continue;
            }

            // Verificar cuota mensual de respuestas IA del tenant (nunca bloquea atención humana)
            let quotaEval: ReturnType<typeof evaluateTenantAiQuota> | null = null;
            try {
              const { data: quotaRow, error: quotaErr } = await supabase
                .from("tenants")
                .select("monthly_ai_limit, monthly_ai_used, ai_quota_reset_at")
                .eq("id", tenantId)
                .maybeSingle();

              if (!quotaErr && quotaRow) {
                quotaEval = evaluateTenantAiQuota({
                  monthlyAiLimit: (quotaRow as any).monthly_ai_limit,
                  monthlyAiUsed: (quotaRow as any).monthly_ai_used,
                  aiQuotaResetAt: (quotaRow as any).ai_quota_reset_at,
                });
                if (!quotaEval.allowed) {
                  console.warn(`⚠️ ${quotaEval.reason} (tenant=${tenantId}). IA pausada; asesores humanos siguen activos.`);
                  // Pasar la conversación a waiting_agent para atención manual y evitar avisos duplicados
                  await supabase
                    .from("conversations")
                    .update({ status: "waiting_agent" })
                    .eq("id", conversationId)
                    .eq("tenant_id", tenantId);

                  await supabase.from("messages").insert({
                    tenant_id: tenantId,
                    conversation_id: conversationId,
                    sender: "system",
                    content: `Límite mensual del plan alcanzado (${quotaEval.effectiveUsed}/${quotaEval.limit} respuestas IA). Bot pausado automáticamente: continúa respondiendo de forma manual.`,
                  });

                  // Notificar al dueño del tenant que el bot se pausó y el cliente espera atención manual
                  await notifyTenantOwner(
                    {
                      tenantId,
                      conversationId,
                      contactName,
                      contactPhone: fromPhone,
                      category: "quota_exceeded",
                      severity: "alta",
                      title: "Bot pausado — Límite mensual alcanzado",
                      reason: `Cuota IA agotada (${quotaEval.effectiveUsed}/${quotaEval.limit})`,
                      summary: `El cliente escribió: "${messageText.slice(0, 180)}" y espera atención manual.`,
                      recommendedAction: "Responder manualmente en el chat o ampliar el plan del tenant.",
                    },
                    { recordSystemCard: false }
                  ).catch(() => {});
                  continue;
                }
              }
            } catch {
              // Compatibilidad antes de aplicar la migración 07
            }

            // 1. Obtener los 20 mensajes MÁS RECIENTES en orden cronológico para la memoria de la IA
            let rawHistoryMsgs: Array<{
              sender: string;
              content: string;
              created_at: string;
              media_url?: string | null;
              media_type?: string | null;
            }> | null = null;

            const { data: historyWithMedia, error: historyMediaErr } = await supabase
              .from("messages")
              .select("sender, content, created_at, media_url, media_type")
              .eq("tenant_id", tenantId)
              .eq("conversation_id", conversationId)
              .order("created_at", { ascending: false })
              .limit(20);

            if (!historyMediaErr) {
              rawHistoryMsgs = historyWithMedia;
            } else {
              const { data: historyFallback } = await supabase
                .from("messages")
                .select("sender, content, created_at")
                .eq("tenant_id", tenantId)
                .eq("conversation_id", conversationId)
                .order("created_at", { ascending: false })
                .limit(20);
              rawHistoryMsgs = historyFallback;
            }

            const historyMsgs = (rawHistoryMsgs || []).reverse();

            // 2. Identificar los mensajes del cliente acumulados desde la última respuesta del bot o asesor
            let lastBotIdx = -1;
            if (historyMsgs) {
              for (let i = historyMsgs.length - 1; i >= 0; i--) {
                if (historyMsgs[i].sender === "bot" || historyMsgs[i].sender === "agent") {
                  lastBotIdx = i;
                  break;
                }
              }
            }

            const unrepliedClientMsgs = (historyMsgs || [])
              .slice(lastBotIdx + 1)
              .filter((m) => m.sender === "client");

            const combinedClientText = unrepliedClientMsgs.length > 0
              ? unrepliedClientMsgs.map((m) => m.content.trim()).filter(Boolean).join("\n")
              : messageText;

            const priorHistory = (historyMsgs || []).slice(0, lastBotIdx + 1);

            // Último mensaje de texto del bot (excluyendo captions de imágenes) para detectar si ofreció reenviar foto
            let lastBotTextMessage: string | null = null;
            for (let i = priorHistory.length - 1; i >= 0; i--) {
              const m = priorHistory[i];
              if (m.sender === "bot" && m.media_type !== "image") {
                lastBotTextMessage = m.content;
                break;
              }
            }

            console.log(`🤖 Generando respuesta consolidada para ${fromPhone} (${unrepliedClientMsgs.length} mensaje(s)): "${combinedClientText.replace(/\n/g, " // ")}"`);

            // 3. Consultar en paralelo: Catálogo real + Disponibilidad real + Fotos ya enviadas en este chat
            const sentImageUrlsPromise = (async (): Promise<Set<string>> => {
              const urls = new Set<string>();
              try {
                const { data: sentImgRows, error: sentImgErr } = await supabase
                  .from("messages")
                  .select("media_url")
                  .eq("tenant_id", tenantId)
                  .eq("conversation_id", conversationId)
                  .eq("sender", "bot")
                  .eq("media_type", "image")
                  .not("media_url", "is", null);

                if (!sentImgErr && sentImgRows) {
                  for (const row of sentImgRows) {
                    const normalized = normalizeImageUrl((row as any).media_url);
                    if (normalized) urls.add(normalized);
                  }
                }
              } catch {
                // Compatibilidad si la columna media_url aún no existe
              }
              return urls;
            })();

            const [catalogItems, availabilityContext, sentImageUrls] = await Promise.all([
              searchCatalog(tenantId, combinedClientText, 6),
              formatAvailabilityForPrompt(tenantId, fromPhone),
              sentImageUrlsPromise,
            ]);
            const catalogContext = formatCatalogForPrompt(catalogItems, sentImageUrls);

            // Generar respuesta con Gemini inyectando catálogo + agenda real
            const aiResult = await generateAIResponse(
              priorHistory as any,
              combinedClientText,
              tenantId,
              catalogContext,
              availabilityContext
            );
            let finalReplyText = cleanJsonArtifacts(aiResult.replyText);
            console.log(
              `🤖 Respuesta IA generada: "${finalReplyText.slice(0, 80)}..." | Intent: ${aiResult.detectedIntent || "n/a"} | Stage: ${aiResult.conversationStage || "n/a"} | Handoff: ${aiResult.requestHandoff} | Appt: ${aiResult.appointmentAction?.type || "none"}`
            );

            // 3.5 Ejecutar acción real de Agenda / Google Calendar (book / reschedule / cancel)
            let appointmentBooked = false;
            let ownerNotifiedInTurn = false;
            if (aiResult.appointmentAction) {
              const action = aiResult.appointmentAction;
              const calSettings = await getCalendarSettings(tenantId);

              if (action.type === "book" && action.date && action.time) {
                const bookRes = await bookAppointment({
                  tenantId,
                  contactId,
                  conversationId,
                  patientName: action.patientName?.trim() || contactName,
                  patientPhone: fromPhone,
                  date: action.date,
                  time: action.time,
                  reason: action.reason || "Cita / Reunión",
                  isUrgent: Boolean(action.isUrgent),
                });

                if (bookRes.success && bookRes.appointment) {
                  appointmentBooked = true;
                  const appt = bookRes.appointment;
                  const extraLines: string[] = [];
                  if (appt.meet_link && !finalReplyText.includes(appt.meet_link)) {
                    extraLines.push(`📹 Enlace de Google Meet: ${appt.meet_link}`);
                  }
                  if (
                    calSettings.location_address &&
                    !finalReplyText.toLowerCase().includes(calSettings.location_address.toLowerCase().slice(0, 12))
                  ) {
                    extraLines.push(
                      `📍 Ubicación: ${calSettings.location_address}${
                        calSettings.location_maps_url ? `\n🗺️ Mapa: ${calSettings.location_maps_url}` : ""
                      }`
                    );
                  }
                  if (extraLines.length > 0) {
                    finalReplyText = `${finalReplyText}\n\n${extraLines.join("\n")}`;
                  }

                  await supabase.from("messages").insert({
                    tenant_id: tenantId,
                    conversation_id: conversationId,
                    sender: "system",
                    content: `📅 Cita agendada (${appt.google_event_id ? "Google Calendar + CRM" : "CRM"}): ${formatLocalDateTimeSpanish(appt.start_at, appt.timezone)} — ${appt.reason || appt.title}`,
                  });

                  // Aviso urgente al dueño/especialista si el cliente reportó emergencia
                  if (action.isUrgent) {
                    ownerNotifiedInTurn = true;
                    await notifyTenantOwner(
                      {
                        tenantId,
                        conversationId,
                        contactName: appt.patient_name || contactName,
                        contactPhone: fromPhone,
                        category: "urgent_appointment",
                        severity: "alta",
                        title: "Cita Urgente Agendada",
                        reason: appt.reason || appt.title || "Urgencia reportada por el cliente",
                        summary: `Agendada para ${formatLocalDateTimeSpanish(appt.start_at, appt.timezone)}.`,
                        recommendedAction: "Revisar el caso prioritariamente y confirmar con el cliente.",
                      },
                      {
                        recordSystemCard: true,
                        dailyReportPhone: calSettings.daily_report_phone,
                      }
                    ).catch(() => {});
                  }
                } else {
                  const altText =
                    bookRes.alternatives && bookRes.alternatives.length > 0
                      ? bookRes.alternatives
                          .map((s) => `• ${s.dayLabel} a las ${s.time12h}`)
                          .join("\n")
                      : "Indícame otro día u horario y reviso de inmediato.";
                  finalReplyText = `Ese horario acaba de ocuparse en nuestra agenda. Tengo estos espacios libres disponibles:\n\n${altText}\n\n¿Cuál de estos te funciona mejor?`;
                }
              } else if (action.type === "update" && action.appointmentId) {
                const updRes = await updateAppointmentDetails({
                  tenantId,
                  appointmentId: action.appointmentId,
                  patientName: action.patientName,
                  reason: action.reason,
                });
                if (updRes.success && updRes.appointment) {
                  await supabase.from("messages").insert({
                    tenant_id: tenantId,
                    conversation_id: conversationId,
                    sender: "system",
                    content: `✏️ Cita actualizada: ${updRes.appointment.patient_name} — ${updRes.appointment.reason || updRes.appointment.title}`,
                  });
                }
              } else if (
                action.type === "reschedule" &&
                action.appointmentId &&
                action.date &&
                action.time
              ) {
                const reschRes = await rescheduleAppointment({
                  tenantId,
                  appointmentId: action.appointmentId,
                  newDate: action.date,
                  newTime: action.time,
                  patientName: action.patientName,
                  reason: action.reason,
                });

                if (reschRes.success && reschRes.appointment) {
                  await supabase.from("messages").insert({
                    tenant_id: tenantId,
                    conversation_id: conversationId,
                    sender: "system",
                    content: `🔄 Cita reprogramada para: ${formatLocalDateTimeSpanish(reschRes.appointment.start_at, reschRes.appointment.timezone)}`,
                  });
                } else {
                  const altText =
                    reschRes.alternatives && reschRes.alternatives.length > 0
                      ? reschRes.alternatives
                          .map((s) => `• ${s.dayLabel} a las ${s.time12h}`)
                          .join("\n")
                      : "";
                  finalReplyText = altText
                    ? `Ese nuevo horario no está disponible. Tengo libres estas opciones:\n\n${altText}\n\n¿Cuál prefieres para reprogramar tu cita?`
                    : finalReplyText;
                }
              } else if (action.type === "cancel" && action.appointmentId) {
                const cancelRes = await cancelAppointment({
                  tenantId,
                  appointmentId: action.appointmentId,
                });
                if (cancelRes.success) {
                  await supabase.from("messages").insert({
                    tenant_id: tenantId,
                    conversation_id: conversationId,
                    sender: "system",
                    content: `❌ Cita cancelada por el cliente (liberada en agenda).`,
                  });

                  ownerNotifiedInTurn = true;
                  await notifyTenantOwner(
                    {
                      tenantId,
                      conversationId,
                      contactName,
                      contactPhone: fromPhone,
                      category: "appointment_cancelled",
                      severity: "media",
                      title: "Cita Cancelada por Cliente",
                      reason: "El cliente canceló su cita y el horario quedó libre en la agenda",
                      summary: `Mensaje del cliente: "${combinedClientText.slice(0, 180)}"`,
                      recommendedAction: "Verificar disponibilidad o dar seguimiento si desea reprogramar.",
                    },
                    {
                      recordSystemCard: true,
                      dailyReportPhone: calSettings.daily_report_phone,
                    }
                  ).catch(() => {});
                }
              }
            }

            // 4. Enviar respuesta por WhatsApp con credenciales del tenant
            const waResult = await sendWhatsAppMessage(fromPhone, finalReplyText, { tenantId });
            if (!waResult.success) {
              const errSummary = formatMetaErrorSummary(waResult.error);
              console.error("❌ Error enviando mensaje a WhatsApp:", errSummary);
              await supabase.from("messages").insert({
                tenant_id: tenantId,
                conversation_id: conversationId,
                sender: "system",
                content: `Error al entregar respuesta por WhatsApp (${errSummary}). Respuesta generada: ${finalReplyText}`,
              });
            } else {
              console.log(`✅ Mensaje enviado a WhatsApp para ${fromPhone}`);
              // 5. Guardar respuesta del bot en Supabase solo si Meta aceptó el envío
              await supabase.from("messages").insert({
                tenant_id: tenantId,
                conversation_id: conversationId,
                sender: "bot",
                content: finalReplyText,
              });

              // 5.1 Enviar fotos oficiales del catálogo si la IA las solicitó (estrictamente aisladas al tenant)
              // Política anti-spam de fotos: primera vez se envía; si ya se envió en este chat, solo se reenvía si el cliente lo pide/confirma.
              if (aiResult.mediaProductIds && aiResult.mediaProductIds.length > 0) {
                try {
                  const { data: photoProducts } = await supabase
                    .from("tenant_catalog")
                    .select("id, name, price, currency, image_url")
                    .eq("tenant_id", tenantId)
                    .eq("is_active", true)
                    .in("id", aiResult.mediaProductIds.slice(0, 3))
                    .not("image_url", "is", null);

                  const allowedPhotoProducts = filterCatalogProductsForPhotoSend(
                    photoProducts || [],
                    sentImageUrls,
                    combinedClientText,
                    lastBotTextMessage
                  );

                  const suppressedCount = (photoProducts || []).length - allowedPhotoProducts.length;
                  if (suppressedCount > 0) {
                    console.log(
                      `🖼️ [CatalogPhoto] ${suppressedCount} foto(s) ya enviada(s) previamente omitida(s) para ${fromPhone} (solo texto).`
                    );
                  }

                  for (const prod of allowedPhotoProducts) {
                    const imgUrl = normalizeImageUrl(prod.image_url);
                    if (!imgUrl) continue;

                    const priceText =
                      typeof prod.price === "number"
                        ? `${prod.currency || "USD"} ${prod.price.toFixed(2)}`
                        : "";
                    const caption = priceText ? `${prod.name} — ${priceText}` : prod.name;

                    const imgRes = await sendWhatsAppImage(fromPhone, imgUrl, caption, { tenantId });
                    if (imgRes.success) {
                      sentImageUrls.add(imgUrl);
                      await supabase.from("messages").insert({
                        tenant_id: tenantId,
                        conversation_id: conversationId,
                        sender: "bot",
                        content: caption,
                        media_url: imgUrl,
                        media_type: "image",
                      });
                    }
                  }
                } catch (photoErr) {
                  console.warn("[CatalogPhoto] Error enviando fotos de catálogo:", photoErr);
                }
              }

              // Actualizar contador mensual de cuota IA del tenant
              if (quotaEval) {
                const nextUsed = quotaEval.effectiveUsed + 1;
                const quotaUpdate: Record<string, any> = { monthly_ai_used: nextUsed };
                if (quotaEval.needsMonthlyReset) {
                  quotaUpdate.ai_quota_reset_at = getNextMonthlyResetIso();
                }
                supabase
                  .from("tenants")
                  .update(quotaUpdate)
                  .eq("id", tenantId)
                  .then(() => {});
              }
            }

            // 5.5 Etiquetado automático para el tablero Kanban (contact_tags)
            if (contactId) {
              try {
                const tagsToAdd = new Set<string>();

                // Etiquetas sugeridas por Gemini validadas contra el catálogo oficial
                for (const rawTag of aiResult.suggestedTags || []) {
                  if (VALID_CRM_TAG_IDS.has(rawTag)) {
                    tagsToAdd.add(rawTag);
                  }
                }

                // Etiquetas determinísticas según intención / acción real
                if (appointmentBooked) tagsToAdd.add("cita");
                if (aiResult.appointmentAction?.isUrgent) tagsToAdd.add("urgent");
                if (aiResult.detectedIntent === "mayoreo_negociacion") {
                  tagsToAdd.add("vip");
                  tagsToAdd.add("hot");
                }
                if (aiResult.detectedIntent === "cierre_apartado") tagsToAdd.add("hot");
                if (
                  aiResult.detectedIntent === "precio_disponibilidad" ||
                  aiResult.conversationStage === "cotizado"
                ) {
                  tagsToAdd.add("proposal");
                }
                if (aiResult.detectedIntent === "seguimiento") tagsToAdd.add("followup");
                if (aiResult.detectedIntent === "soporte") tagsToAdd.add("support");
                if (aiResult.conversationStage === "cerrado") tagsToAdd.add("won");

                if (tagsToAdd.size > 0) {
                  const rows = Array.from(tagsToAdd).map((tag) => ({
                    tenant_id: tenantId,
                    contact_id: contactId,
                    tag,
                  }));
                  await supabase
                    .from("contact_tags")
                    .upsert(rows, { onConflict: "tenant_id,contact_id,tag", ignoreDuplicates: true });
                  console.log(`🏷️ Etiquetas asignadas automáticamente a ${fromPhone}: [${Array.from(tagsToAdd).join(", ")}]`);
                }
              } catch (tagErr) {
                console.warn("⚠️ Aviso asignando etiquetas automáticas:", tagErr);
              }
            }

            // 6. Si la IA detecta que el cliente necesita un asesor humano (Handoff)
            if (aiResult.requestHandoff) {
              console.log(`📋 Generando Ficha Ejecutiva de Transferencia con IA para ${fromPhone}...`);
              const handoffSummary = await generateHandoffSummary(
                (historyMsgs || []) as any,
                combinedClientText,
                aiResult.handoffReason
              );

              const { error: handoffUpdErr } = await supabase
                .from("conversations")
                .update({
                  status: "waiting_agent",
                  pipeline_stage: "handoff",
                  last_message_preview: finalReplyText,
                  last_message_at: new Date().toISOString(),
                })
                .eq("tenant_id", tenantId)
                .eq("id", conversationId);

              if (handoffUpdErr) {
                await supabase
                  .from("conversations")
                  .update({
                    status: "waiting_agent",
                    last_message_preview: finalReplyText,
                    last_message_at: new Date().toISOString(),
                  })
                  .eq("tenant_id", tenantId)
                  .eq("id", conversationId);
              }

              // Guardar la tarjeta ejecutiva estructurada para el asesor
              const summaryCardContent = JSON.stringify({
                type: "handoff_summary_card",
                executiveSummary: handoffSummary.executiveSummary,
                clientInterest: handoffSummary.clientInterest,
                urgencyLevel: handoffSummary.urgencyLevel,
                recommendedAction: handoffSummary.recommendedAction,
                reason: aiResult.handoffReason || "Lead Calificado",
              });

              await supabase.from("messages").insert({
                tenant_id: tenantId,
                conversation_id: conversationId,
                sender: "system",
                content: summaryCardContent,
              });

              // Notificación inmediata al WhatsApp del dueño del tenant (con fallback a daily_report_phone)
              await notifyTenantOwner(
                {
                  tenantId,
                  conversationId,
                  contactName,
                  contactPhone: fromPhone,
                  category: "handoff",
                  severity: handoffSummary.urgencyLevel,
                  title: "Cliente requiere asistencia humana",
                  reason: aiResult.handoffReason || "Derivado a atención humana",
                  clientInterest: handoffSummary.clientInterest,
                  summary: handoffSummary.executiveSummary,
                  recommendedAction: handoffSummary.recommendedAction,
                },
                { recordSystemCard: false }
              ).catch(() => {});
            } else {
              // 6.1 Si NO hubo handoff, verificar si ocurrió un evento importante que el dueño deba conocer
              if (!ownerNotifiedInTurn) {
                const importantDecision = shouldTriggerImportantOwnerAlert(aiResult);
                if (importantDecision.shouldNotify) {
                  await notifyTenantOwner(
                    {
                      tenantId,
                      conversationId,
                      contactName,
                      contactPhone: fromPhone,
                      category: "important_event",
                      severity: importantDecision.severity,
                      title: "Alerta Importante del Bot",
                      reason: importantDecision.reason,
                      summary: `Cliente: "${combinedClientText.slice(0, 200)}"`,
                      recommendedAction: "Revisar la conversación en el CRM por si requieres intervenir.",
                    },
                    { recordSystemCard: true }
                  ).catch(() => {});
                }
              }

              const botNowIso = new Date().toISOString();
              const updatePayload: Record<string, any> = {
                last_message_preview: finalReplyText,
                last_message_at: botNowIso,
              };
              if (aiResult.conversationStage) {
                updatePayload.pipeline_stage = aiResult.conversationStage;
              }
              const { error: updErr } = await supabase
                .from("conversations")
                .update(updatePayload)
                .eq("tenant_id", tenantId)
                .eq("id", conversationId);

              if (updErr) {
                await supabase
                  .from("conversations")
                  .update({
                    last_message_preview: finalReplyText,
                    last_message_at: botNowIso,
                  })
                  .eq("tenant_id", tenantId)
                  .eq("id", conversationId);
              }

              // Programación automática de seguimiento si el cliente dice "lo pienso" / "luego aviso"
              if (aiResult.detectedIntent === "seguimiento" && contactId) {
                try {
                  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
                  const { data: recentFollowups } = await supabase
                    .from("scheduled_followups")
                    .select("id")
                    .eq("tenant_id", tenantId)
                    .eq("conversation_id", conversationId)
                    .gte("created_at", sevenDaysAgo)
                    .limit(1);

                  if (!recentFollowups || recentFollowups.length === 0) {
                    const botConfig = await getActiveBotConfig(tenantId);
                    const templateName =
                      botConfig.followupTemplateName?.trim() || "seguimiento_comercial";
                    const scheduledAt = new Date(Date.now() + 22 * 60 * 60 * 1000).toISOString();

                    await supabase.from("scheduled_followups").insert({
                      tenant_id: tenantId,
                      conversation_id: conversationId,
                      contact_id: contactId,
                      template_name: templateName,
                      scheduled_at: scheduledAt,
                      status: "pending",
                    });
                    console.log(
                      `⏰ Seguimiento automático programado para ${fromPhone} (${scheduledAt}) con plantilla "${templateName}".`
                    );
                  }
                } catch (fuErr) {
                  console.warn("⚠️ No se pudo programar seguimiento automático:", fuErr);
                }
              }
            }
          } else {
            console.log(`⏸️ IA silenciada para ${fromPhone} (Estado: ${convStatus}). El asesor responderá.`);
          }
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Error en Webhook de WhatsApp:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
