import { GoogleGenAI } from "@google/genai";
import { getActiveBotConfig, buildDynamicSystemPrompt } from "./botConfig";
import { recordTenantTokenUsage } from "./aiUsage";

export function isGeminiKeyConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && !key.includes("placeholder") && key.trim().length > 10);
}

export function getGenAIClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
  if (!isGeminiKeyConfigured() || !key) return null;
  return new GoogleGenAI({ apiKey: key.trim() });
}

export interface ConversationMessage {
  sender: "client" | "bot" | "agent" | "system";
  content: string;
  media_url?: string | null;
  media_type?: string | null;
}

export interface AppointmentAction {
  type: "book" | "reschedule" | "update" | "cancel";
  date?: string;
  time?: string;
  patientName?: string;
  reason?: string;
  isUrgent?: boolean;
  appointmentId?: string;
}

export interface AIResponse {
  replyText: string;
  requestHandoff: boolean;
  handoffReason?: string;
  notifyOwner?: boolean;
  ownerAlertReason?: string;
  ownerAlertSeverity?: "alta" | "media" | "baja";
  detectedIntent?: string;
  conversationStage?: string;
  suggestedTags?: string[];
  detectedEntities?: Record<string, any>;
  mediaProductIds?: string[];
  appointmentAction?: AppointmentAction | null;
}

export interface HandoffSummary {
  executiveSummary: string;
  clientInterest: string;
  urgencyLevel: "alta" | "media" | "baja";
  recommendedAction: string;
}

// Modelos activos y verificados: 3.5-flash primero para máxima precisión en agenda/fechas/horas
const GEMINI_MODELS = [
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
];

async function callWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout tras ${timeoutMs}ms`)), timeoutMs)
    ),
  ]);
}

async function callGeminiWithFallback(
  prompt: string,
  tenantId?: string,
  systemInstruction?: string,
  catalogContext?: string,
  availabilityContext?: string
): Promise<string> {
  const ai = getGenAIClient();
  if (!ai) {
    throw new Error("GEMINI_API_KEY no configurada o es placeholder");
  }

  let lastError: unknown;
  const config = tenantId ? await getActiveBotConfig(tenantId) : null;
  const instruction =
    systemInstruction ||
    (config
      ? buildDynamicSystemPrompt(config, catalogContext, availabilityContext)
      : "Eres un asistente comercial de ventas en WhatsApp.");

  for (const model of GEMINI_MODELS) {
    try {
      console.log(`🤖 Intentando modelo: ${model}`);
      const response = await callWithTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: instruction,
            responseMimeType: "application/json",
            temperature: 0.3,
          },
        }),
        15000
      );
      console.log(`✅ Éxito con modelo: ${model}`);
      if (tenantId && response.usageMetadata) {
        void recordTenantTokenUsage(tenantId, {
          promptTokens: response.usageMetadata.promptTokenCount,
          outputTokens: response.usageMetadata.candidatesTokenCount,
          totalTokens: response.usageMetadata.totalTokenCount,
          model,
        });
      }
      return response.text || "{}";
    } catch (err: any) {
      const status = err?.status ?? err?.error?.code;
      console.warn(`⚠️ Modelo ${model} no respondió a tiempo o no disponible (${status || err.message}), probando siguiente...`);
      lastError = err;
      continue;
    }
  }

  throw lastError;
}

/**
 * Normaliza el mimeType que llega de WhatsApp a uno que Gemini acepta.
 */
function normalizeAudioMimeType(rawMime: string): string {
  const base = rawMime.split(";")[0].trim().toLowerCase();

  const mimeMap: Record<string, string> = {
    "audio/opus": "audio/ogg",
    "audio/mpeg": "audio/mp3",
    "audio/mp4": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
    "audio/m4a": "audio/mp4",
    "audio/ogg": "audio/ogg",
    "audio/wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/flac": "audio/flac",
    "audio/aac": "audio/aac",
    "audio/aiff": "audio/aiff",
    "audio/x-aiff": "audio/aiff",
  };

  return mimeMap[base] ?? "audio/ogg";
}

/**
 * Transcribe un audio o nota de voz de WhatsApp usando Google Gemini.
 */
export async function transcribeAudioWithGemini(
  audioBuffer: Buffer,
  mimeType: string
): Promise<string> {
  const ai = getGenAIClient();
  if (!ai) {
    return "Nota de voz recibida (Gemini API key no configurada o es placeholder)";
  }

  const normalizedMime = normalizeAudioMimeType(mimeType);
  const fileSizeKb = Math.round(audioBuffer.length / 1024);
  console.log(`🎙️ Transcribiendo audio: ${fileSizeKb}KB, mimeType original="${mimeType}" → normalizado="${normalizedMime}"`);

  const AUDIO_MODELS = [
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite",
  ];

  const TRANSCRIPTION_PROMPT =
    "Transcribe en español el contenido hablado en este audio o nota de voz de WhatsApp. " +
    "Si el audio es inaudible o contiene solo ruido, responde exactamente: [Audio inaudible]. " +
    "Devuelve ÚNICAMENTE el texto transcrito, sin saludos, sin explicaciones, sin comillas adicionales.";

  // Procesamiento directo en memoria (base64) ultra rápido y sin dependencia de Files API
  if (audioBuffer.length <= 10 * 1024 * 1024) {
    for (const model of AUDIO_MODELS) {
      try {
        const response = await callWithTimeout(
          ai.models.generateContent({
            model,
            contents: [
              { text: TRANSCRIPTION_PROMPT },
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: audioBuffer.toString("base64"),
                },
              },
            ] as any,
          }),
          20000
        );

        const text = response.text?.trim();
        if (text && text.length > 0) {
          console.log(`✅ Audio transcrito exitosamente con ${model}: "${text.slice(0, 60)}..."`);
          return text;
        }
      } catch (err: any) {
        console.warn(`⚠️ Modelo ${model} falló para transcripción:`, err?.message || err);
        continue;
      }
    }
  }

  return "🎤 Nota de voz recibida (transcripción no disponible en este momento)";
}

/**
 * Analiza una imagen o foto enviada por el cliente mediante Gemini Visión multimodal.
 * Compara visualmente con el catálogo real e identifica piezas, repuestos o productos.
 */
export async function analyzeImageWithGemini(
  imageBuffer: Buffer,
  mimeType: string,
  catalogContext?: string,
  userCaption?: string
): Promise<{
  description: string;
  identifiedItems: string[];
  suggestedReply?: string;
}> {
  const ai = getGenAIClient();
  if (!ai) {
    return {
      description: userCaption || "Foto enviada por el cliente (Visión IA no configurada)",
      identifiedItems: [],
    };
  }

  const normalizedMime = mimeType.split(";")[0].trim().toLowerCase() || "image/jpeg";
  const VISION_MODELS = [
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite",
  ];

  const visionPrompt = `
Actúa como un analista experto en identificación visual técnica y comercial de productos, herramientas, piezas o repuestos para atención por WhatsApp.

OBJETIVO:
1. Inspecciona minuciosamente la imagen adjunta enviada por el cliente.
${userCaption ? `Texto o consulta que el cliente incluyó con la foto: "${userCaption}"` : ""}
2. Describe de manera técnica, precisa y clara lo que ves (tipo de objeto, características visibles, material, color, código/modelo impreso o estado de desgaste/daño).
3. Contrasta con el catálogo de productos disponible a continuación:
${catalogContext || "(Sin catálogo inyectado)"}

REGLAS ESTRICTAS:
- Si el objeto coincide con algún producto o repuesto del catálogo, identifícalo con su nombre o SKU.
- Si no está en el catálogo, describe lo que es objetivamente sin forzar coincidencias falsas.
- Devuelve ÚNICAMENTE un JSON con:
{
  "description": "Descripción clara de lo que se aprecia en la imagen",
  "identifiedItems": ["Nombre o modelo del producto detectado o categoría de la pieza"],
  "suggestedReply": "Respuesta directa para el cliente indicando qué se observa en la foto y qué opciones o alternativas de catálogo tenemos disponibles con precio."
}`;

  if (imageBuffer.length <= 10 * 1024 * 1024) {
    for (const model of VISION_MODELS) {
      try {
        const response = await callWithTimeout(
          ai.models.generateContent({
            model,
            contents: [
              { text: visionPrompt },
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: imageBuffer.toString("base64"),
                },
              },
            ] as any,
            config: {
              responseMimeType: "application/json",
              temperature: 0.2,
            },
          }),
          20000
        );

        const text = response.text?.trim() || "";
        const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
        const firstBrace = cleaned.indexOf("{");
        const lastBrace = cleaned.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
          const parsed = JSON.parse(cleaned.substring(firstBrace, lastBrace + 1));
          return {
            description: parsed.description || "Foto de producto o referencia",
            identifiedItems: Array.isArray(parsed.identifiedItems) ? parsed.identifiedItems : [],
            suggestedReply: parsed.suggestedReply || undefined,
          };
        }
      } catch (err) {
        console.warn(`[Vision] Falló modelo ${model} analizando imagen:`, err);
        continue;
      }
    }
  }

  return {
    description: userCaption || "Foto enviada por el cliente",
    identifiedItems: [],
  };
}

/**
 * Genera una Ficha Ejecutiva de Transferencia (Handoff) para el asesor humano
 */
export async function generateHandoffSummary(
  history: ConversationMessage[],
  clientMessage: string,
  handoffReason?: string
): Promise<HandoffSummary> {
  const fallback: HandoffSummary = {
    executiveSummary: "El cliente solicitó asesoría comercial o cotización personalizada.",
    clientInterest: handoffReason || "Consulta de servicios y cotizaciones",
    urgencyLevel: "media",
    recommendedAction: "Saludar cordialmente, validar los requerimientos del proyecto y cotizar.",
  };

  if (!isGeminiKeyConfigured()) return fallback;

  try {
    const formatted = history
      .slice(-6)
      .map((m) => `${m.sender === "client" ? "Cliente" : "Asistente"}: ${m.content}`)
      .join("\n");

    const prompt = `
Historial reciente de la conversación:
${formatted}

Último mensaje recibido:
"${clientMessage}"

Razón o disparador de la transferencia:
${handoffReason || "Atención personalizada o cotización"}

Genera una ficha ejecutiva de transferencia para el asesor humano en formato JSON estricto con las siguientes claves:
{
  "executiveSummary": "Resumen conciso en 1 o 2 oraciones de lo que el cliente necesita y su contexto",
  "clientInterest": "Servicio o tema principal de interés (ej: Desarrollo Web, Bot WhatsApp, etc.)",
  "urgencyLevel": "alta" o "media" o "baja",
  "recommendedAction": "Acción directa y concreta que el asesor humano debe realizar al intervenir"
}`;

    const raw = await callGeminiWithFallback(
      prompt,
      undefined,
      "Eres un analista de CRM senior. Tu tarea es resumir con alta precisión el estado y necesidad del prospecto para el asesor humano en JSON estricto."
    );

    const cleaned = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const parsed = JSON.parse(cleaned.substring(firstBrace, lastBrace + 1));
      return {
        executiveSummary: parsed.executiveSummary || fallback.executiveSummary,
        clientInterest: parsed.clientInterest || fallback.clientInterest,
        urgencyLevel: ["alta", "media", "baja"].includes(parsed.urgencyLevel)
          ? parsed.urgencyLevel
          : fallback.urgencyLevel,
        recommendedAction: parsed.recommendedAction || fallback.recommendedAction,
      };
    }
  } catch (error) {
    console.error("Error al generar resumen ejecutivo de handoff:", error);
  }

  return fallback;
}

/**
 * Motor conversacional de respaldo inteligente cuando la IA no está disponible
 */
export function getIntelligentFallback(
  newMessage: string,
  history: ConversationMessage[] = []
): AIResponse {
  const text = (newMessage || "").toLowerCase().trim();
  const recentContext = history.slice(-6).map((message) => message.content.toLowerCase()).join(" ");
  const context = `${recentContext} ${text}`;

  if (/receta|cocina|perr[oa]|mascota|veterinar|medic[oa]|salud|enferm|abogad[oa]|pol[ií]tica|religión/i.test(text)) {
    return {
      replyText: "Soy el asistente de Deploy y puedo ayudarte con servicios, páginas web, automatizaciones y proyectos tecnológicos. ¿Qué necesitas para tu negocio?",
      requestHandoff: false,
    };
  }

  if (/asesor|humano|persona real|llamarme|contáctenme|contactarme/.test(text)) {
    return {
      replyText: "Claro, gestionaré tu solicitud con el equipo comercial para que puedan atenderte de forma personalizada.",
      requestHandoff: true,
      handoffReason: "El cliente solicitó atención humana",
    };
  }

  if (/quiero contratar|quiero comprar|quiero comenzar|iniciar el proyecto|cotización personalizada|presupuesto formal|propuesta formal/.test(text)) {
    return {
      replyText: "Excelente. Para preparar una propuesta adecuada, gestionaré tu solicitud con el equipo comercial.",
      requestHandoff: true,
      handoffReason: "Intención de contratación o cotización personalizada",
    };
  }

  if (/cuánto tarda|cuanto tarda|tiempo de entrega|plazo/.test(text)) {
    if (/landing|página|pagina|web|sitio/.test(context)) {
      return { replyText: "El tiempo depende del alcance. Como referencia, una landing page suele entregarse entre 3 y 7 días hábiles; una web corporativa puede requerir más según sus secciones y funciones. ¿Qué tipo de página necesitas?", requestHandoff: false };
    }
    return { replyText: "El tiempo de entrega depende del alcance y las funcionalidades del proyecto. ¿Sobre cuál servicio o proyecto quieres conocer el plazo?", requestHandoff: false };
  }

  if (/precio|precios|cuánto cuesta|cuanto cuesta|presupuesto|cotización|cotizacion/.test(text)) {
    if (/landing|página|pagina|web|sitio/.test(context)) {
      return { replyText: "El costo de una página web depende de las secciones, diseño y funcionalidades necesarias. Para orientarte mejor, ¿buscas una landing page para captar clientes o una web corporativa con varias secciones?", requestHandoff: false };
    }
    return { replyText: "El precio depende del alcance del proyecto. Cuéntame qué necesitas automatizar, desarrollar o mejorar y te orientaré con los datos necesarios para cotizarlo.", requestHandoff: false };
  }

  if (/página|pagina|sitio web|web corporativa|landing/.test(text)) {
    return { replyText: "Sí, podemos desarrollar una página ejecutiva para tu empresa, adaptada a móviles y enfocada en presentar tus servicios. ¿Buscas una landing page para captar contactos o una web corporativa con secciones como servicios, nosotros y contacto?", requestHandoff: false };
  }

  if (/chatbot|whatsapp|bot/.test(text)) {
    return { replyText: "Podemos crear un chatbot para WhatsApp que atienda consultas frecuentes, califique clientes y automatice procesos según tu negocio. ¿Qué tipo de mensajes o tareas quieres automatizar?", requestHandoff: false };
  }

  if (/automat|integraci|api|pedido|crm|proceso/.test(text)) {
    return { replyText: "Sí, podemos evaluar una automatización para reducir tareas repetitivas e integrar tus procesos. ¿Qué ocurre hoy y qué resultado te gustaría automatizar?", requestHandoff: false };
  }

  if (/^(hola|buenas|buenos días|buenas tardes|buenas noches)[!. ]*$/i.test(text)) {
    return { replyText: "¡Hola! Soy el asistente de Deploy. Puedo ayudarte con páginas web, software, chatbots y automatizaciones. ¿Qué necesitas para tu negocio?", requestHandoff: false };
  }

  return { replyText: "Gracias por contarnos. Para orientarte mejor, ¿qué objetivo tiene tu proyecto o qué problema de tu negocio te gustaría resolver?", requestHandoff: false };
}

export async function generateAIResponse(
  history: ConversationMessage[],
  newMessage: string,
  tenantId: string,
  catalogContext?: string,
  availabilityContext?: string
): Promise<AIResponse> {
  if (!isGeminiKeyConfigured()) {
    console.warn("ℹ️ GEMINI_API_KEY no configurada. Respondiendo mediante motor inteligente integrado.");
    return getIntelligentFallback(newMessage, history);
  }

  try {
    const formattedHistory = history
      .filter((m) => m.sender !== "system")
      .map((m) => {
        if (m.sender === "bot" && m.media_type === "image") {
          return `Asistente: [Foto enviada del producto: ${m.content}]`;
        }
        return `${m.sender === "client" ? "Cliente" : "Asistente"}: ${m.content}`;
      })
      .join("\n");

    const prompt = `
<conversation_history>
${formattedHistory || "(Sin mensajes anteriores)"}
</conversation_history>

<latest_client_message>
${newMessage}
</latest_client_message>

Resuelve la consulta utilizando el catálogo y la agenda real inyectados en el sistema y devuelve el JSON requerido sin inventar datos ni horarios.`;

    const text = await callGeminiWithFallback(
      prompt,
      tenantId,
      undefined,
      catalogContext,
      availabilityContext
    );

    return extractCleanReply(text);
  } catch (error) {
    console.error("Error al generar respuesta con Gemini, usando respuesta inteligente de respaldo:", error);
    return getIntelligentFallback(newMessage, history);
  }
}

export function cleanJsonArtifacts(text: string): string {
  if (!text) return "";
  let s = text.trim();

  s = s.replace(/```json/gi, "").replace(/```/g, "").trim();

  if (s.includes('"replyText"')) {
    const regex = /"replyText"\s*:\s*"([\s\S]*?)"(?:\s*,\s*"requestHandoff"|\s*,\s*"handoffReason"|\s*})/i;
    const match = s.match(regex);
    if (match && match[1]) {
      s = match[1];
    } else {
      s = s
        .replace(/^\{\s*"replyText"\s*:\s*"/i, "")
        .replace(/"\s*,\s*"requestHandoff"[\s\S]*$/i, "")
        .replace(/"\s*\}$/, "");
    }
  }

  s = s
    .replace(/\\n/g, "\n")
    .replace(/\\"/g, '"')
    .replace(/\\t/g, "\t")
    .replace(/\\\\/g, "\\")
    .trim();

  return s;
}

export function extractCleanReply(rawText: string): AIResponse {
  const fallbackText =
    "¡Hola! Bienvenido. ¿En qué podemos ayudarte hoy con nuestros productos o servicios?";

  if (!rawText || !rawText.trim()) {
    return { replyText: fallbackText, requestHandoff: false };
  }

  const cleaned = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();

  try {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const candidate = cleaned.substring(firstBrace, lastBrace + 1);
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") {
        const reply = typeof parsed.replyText === "string" ? parsed.replyText : "";
        const rawAction = parsed.appointmentAction;
        const appointmentAction: AppointmentAction | null =
          rawAction &&
          typeof rawAction === "object" &&
          ["book", "reschedule", "update", "cancel"].includes(rawAction.type)
            ? {
                type: rawAction.type,
                date: typeof rawAction.date === "string" ? rawAction.date : undefined,
                time: typeof rawAction.time === "string" ? rawAction.time : undefined,
                patientName: typeof rawAction.patientName === "string" ? rawAction.patientName : undefined,
                reason: typeof rawAction.reason === "string" ? rawAction.reason : undefined,
                isUrgent: Boolean(rawAction.isUrgent),
                appointmentId:
                  typeof rawAction.appointmentId === "string" ? rawAction.appointmentId : undefined,
              }
            : null;

        const suggestedTags = Array.isArray(parsed.suggestedTags)
          ? parsed.suggestedTags
              .filter((t: unknown): t is string => typeof t === "string")
              .map((t: string) => t.trim().toLowerCase())
          : undefined;

        const mediaProductIds = Array.isArray(parsed.mediaProductIds)
          ? Array.from(
              new Set<string>(
                parsed.mediaProductIds
                  .filter((id: unknown): id is string => typeof id === "string" && id.trim().length > 0)
                  .map((id: string) => id.trim())
              )
            ).slice(0, 3)
          : undefined;

        const ownerAlertSeverity =
          parsed.ownerAlertSeverity === "alta" ||
          parsed.ownerAlertSeverity === "media" ||
          parsed.ownerAlertSeverity === "baja"
            ? parsed.ownerAlertSeverity
            : undefined;

        return {
          replyText: cleanJsonArtifacts(reply) || fallbackText,
          requestHandoff: Boolean(parsed.requestHandoff),
          handoffReason: parsed.handoffReason || undefined,
          notifyOwner: Boolean(parsed.notifyOwner),
          ownerAlertReason:
            typeof parsed.ownerAlertReason === "string" && parsed.ownerAlertReason.trim()
              ? parsed.ownerAlertReason.trim()
              : undefined,
          ownerAlertSeverity,
          detectedIntent: parsed.detectedIntent || undefined,
          conversationStage: parsed.conversationStage || undefined,
          suggestedTags,
          detectedEntities: parsed.detectedEntities || undefined,
          mediaProductIds,
          appointmentAction,
        };
      }
    }
  } catch {
    // Continuar con regex
  }

  try {
    const replyRegex = /"replyText"\s*:\s*"([\s\S]*?)"(?:\s*,\s*"requestHandoff"|\s*,\s*"handoffReason"|\s*})/i;
    const match = cleaned.match(replyRegex);

    let extractedReply = "";
    if (match && match[1]) {
      extractedReply = match[1];
    }

    const handoffMatch = cleaned.match(/"requestHandoff"\s*:\s*(true|false)/i);
    const requestHandoff = handoffMatch ? handoffMatch[1].toLowerCase() === "true" : false;

    const reasonMatch = cleaned.match(/"handoffReason"\s*:\s*(?:"([^"]*)"|null)/i);
    const handoffReason = reasonMatch && reasonMatch[1] ? reasonMatch[1] : undefined;

    const intentMatch = cleaned.match(/"detectedIntent"\s*:\s*"([^"]*)"/i);
    const detectedIntent = intentMatch ? intentMatch[1] : undefined;

    const stageMatch = cleaned.match(/"conversationStage"\s*:\s*"([^"]*)"/i);
    const conversationStage = stageMatch ? stageMatch[1] : undefined;

    if (extractedReply) {
      return {
        replyText: cleanJsonArtifacts(extractedReply) || fallbackText,
        requestHandoff,
        handoffReason,
        detectedIntent,
        conversationStage,
      };
    }
  } catch {
    // Continuar al fallback
  }

  return {
    replyText: cleanJsonArtifacts(cleaned) || fallbackText,
    requestHandoff: /"requestHandoff"\s*:\s*true/i.test(cleaned),
    handoffReason: undefined,
  };
}
