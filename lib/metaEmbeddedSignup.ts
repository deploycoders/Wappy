const GRAPH_API_VERSION = "v22.0";
const DEFAULT_REGISTRATION_PIN = "202601";

export type EmbeddedSignupEvent =
  | { type: "FINISH"; phoneNumberId: string; wabaId: string }
  | { type: "CANCEL"; currentStep?: string }
  | { type: "ERROR"; errorMessage: string };

export interface MetaPhoneMetadata {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  status?: string;
}

export interface CompleteEmbeddedSignupParams {
  code: string;
  wabaId: string;
  phoneNumberId: string;
  appId: string;
  appSecret: string;
  registrationPin?: string;
  fetchFn?: typeof fetch;
}

export interface CompleteEmbeddedSignupResult {
  accessToken: string;
  displayName: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  registeredNow: boolean;
  webhookSubscribed: boolean;
}

/**
 * Elimina caracteres Unicode bidireccionales/invisibles (como U+2069 que Meta Developers
 * inyecta al copiar IDs) y cualquier espacio en blanco.
 */
export function sanitizeMetaCredential(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\s]/g, "");
}

/**
 * Valida que el origen de un evento postMessage sea estrictamente HTTPS de facebook.com.
 */
export function isAllowedMetaOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "facebook.com" || host.endsWith(".facebook.com");
  } catch {
    return false;
  }
}

/**
 * Parsea de forma segura el evento `WA_EMBEDDED_SIGNUP` emitido por el popup de Meta.
 */
export function parseEmbeddedSignupMessage(
  origin: string,
  rawData: unknown
): EmbeddedSignupEvent | null {
  if (!isAllowedMetaOrigin(origin)) return null;

  let payload: any = rawData;
  if (typeof rawData === "string") {
    try {
      payload = JSON.parse(rawData);
    } catch {
      return null;
    }
  }

  if (!payload || typeof payload !== "object" || payload.type !== "WA_EMBEDDED_SIGNUP") {
    return null;
  }

  const eventName = String(payload.event || "").toUpperCase();
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};

  if (eventName === "FINISH" || eventName === "FINISH_ONLY_WABA") {
    const phoneNumberId = sanitizeMetaCredential(data.phone_number_id);
    const wabaId = sanitizeMetaCredential(data.waba_id);
    if (!phoneNumberId || !wabaId) return null;
    return { type: "FINISH", phoneNumberId, wabaId };
  }

  if (eventName === "CANCEL") {
    return {
      type: "CANCEL",
      currentStep: typeof data.current_step === "string" ? data.current_step : undefined,
    };
  }

  if (eventName === "ERROR") {
    return {
      type: "ERROR",
      errorMessage:
        typeof data.error_message === "string" && data.error_message.trim()
          ? data.error_message.trim()
          : "Meta reportó un error durante la autorización.",
    };
  }

  return null;
}

export function resolveChannelDisplayName(
  metaPhone: MetaPhoneMetadata | null,
  fallbackName = "WhatsApp Business"
): string {
  const verified = metaPhone?.verified_name?.trim();
  const displayPhone = metaPhone?.display_phone_number?.trim();
  if (verified && displayPhone) return `${verified} (${displayPhone})`;
  if (verified) return verified;
  if (displayPhone) return displayPhone;
  return fallbackName.trim() || "WhatsApp Business";
}

/**
 * Ejecuta el intercambio servidor-a-servidor de Meta Embedded Signup:
 * 1. Intercambia el `code` temporal por un access_token.
 * 2. Suscribe la App al webhook de la WABA (`/{wabaId}/subscribed_apps`).
 * 3. Consulta metadatos del número (`display_phone_number`, `verified_name`, `status`).
 * 4. Si llega en `PENDING`, lo registra en Cloud API (`/{phoneNumberId}/register`).
 */
export async function completeEmbeddedSignupOnMeta(
  params: CompleteEmbeddedSignupParams
): Promise<CompleteEmbeddedSignupResult> {
  const fetchImpl = params.fetchFn || fetch;
  const code = sanitizeMetaCredential(params.code);
  const wabaId = sanitizeMetaCredential(params.wabaId);
  const phoneNumberId = sanitizeMetaCredential(params.phoneNumberId);
  const appId = sanitizeMetaCredential(params.appId);
  const appSecret = sanitizeMetaCredential(params.appSecret);

  if (!code || !wabaId || !phoneNumberId) {
    throw new Error("Faltan parámetros obligatorios de Meta Embedded Signup.");
  }

  // 1. Intercambiar code -> access_token
  const tokenUrl = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token`);
  tokenUrl.searchParams.set("client_id", appId);
  tokenUrl.searchParams.set("client_secret", appSecret);
  tokenUrl.searchParams.set("code", code);

  const tokenRes = await fetchImpl(tokenUrl.toString(), { method: "GET" });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  const accessToken = sanitizeMetaCredential(tokenJson?.access_token);

  if (!tokenRes.ok || !accessToken) {
    const metaMsg =
      tokenJson?.error?.message || `No se pudo intercambiar el código de autorización (HTTP ${tokenRes.status}).`;
    throw new Error(metaMsg);
  }

  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };

  // 2. Suscribir webhook a la WABA del cliente
  let webhookSubscribed = false;
  try {
    const subRes = await fetchImpl(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(wabaId)}/subscribed_apps`,
      { method: "POST", headers: authHeaders }
    );
    webhookSubscribed = subRes.ok;
  } catch {
    webhookSubscribed = false;
  }

  // 3. Consultar metadatos del número
  let metaPhone: MetaPhoneMetadata | null = null;
  try {
    const phoneRes = await fetchImpl(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,status`,
      { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (phoneRes.ok) {
      metaPhone = (await phoneRes.json().catch(() => null)) as MetaPhoneMetadata | null;
    }
  } catch {
    metaPhone = null;
  }

  // 4. Registrar el número en Cloud API si aún está en estado PENDING
  let registeredNow = false;
  if (metaPhone?.status === "PENDING") {
    try {
      const regRes = await fetchImpl(
        `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/register`,
        {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            messaging_product: "whatsapp",
            pin: params.registrationPin || DEFAULT_REGISTRATION_PIN,
          }),
        }
      );
      registeredNow = regRes.ok;
    } catch {
      registeredNow = false;
    }
  }

  return {
    accessToken,
    displayName: resolveChannelDisplayName(metaPhone),
    displayPhoneNumber: metaPhone?.display_phone_number?.trim() || null,
    verifiedName: metaPhone?.verified_name?.trim() || null,
    registeredNow,
    webhookSubscribed,
  };
}
