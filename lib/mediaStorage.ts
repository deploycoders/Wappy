import { getSupabaseAdmin } from "@/lib/supabase";

const BUCKET_NAME = "whatsapp-media";
let bucketChecked = false;

function extensionFromMime(mimeType: string): string {
  const base = (mimeType || "").split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/wav": "wav",
    "application/pdf": "pdf",
  };
  return map[base] || "bin";
}

async function ensureMediaBucket(): Promise<boolean> {
  if (bucketChecked) return true;
  try {
    const admin = getSupabaseAdmin();
    const { data: buckets } = await admin.storage.listBuckets();
    const exists = (buckets || []).some((b) => b.id === BUCKET_NAME || b.name === BUCKET_NAME);

    if (!exists) {
      const { error } = await admin.storage.createBucket(BUCKET_NAME, {
        public: true,
        fileSizeLimit: 15 * 1024 * 1024,
      });
      if (error && !error.message?.toLowerCase().includes("already exists")) {
        console.warn("[MediaStorage] No se pudo crear bucket whatsapp-media:", error.message);
        return false;
      }
    }

    bucketChecked = true;
    return true;
  } catch (err) {
    console.warn("[MediaStorage] Error verificando bucket:", err);
    return false;
  }
}

/**
 * Sube un archivo multimedia descargado de WhatsApp (foto o nota de voz)
 * a Supabase Storage y devuelve su URL pública para renderizarlo en el CRM.
 */
export async function uploadWhatsAppMediaToStorage(params: {
  tenantId: string;
  buffer: Buffer;
  mimeType: string;
  kind: "image" | "audio" | "document" | "catalog";
  mediaId?: string;
}): Promise<string | null> {
  try {
    const ready = await ensureMediaBucket();
    if (!ready) return null;

    const admin = getSupabaseAdmin();
    const ext = extensionFromMime(params.mimeType);
    const safeId = (params.mediaId || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).replace(
      /[^a-zA-Z0-9_-]/g,
      ""
    );
    const filePath = `${params.tenantId}/${params.kind}/${Date.now()}_${safeId}.${ext}`;
    const cleanMime = (params.mimeType || "application/octet-stream").split(";")[0].trim();

    const { error } = await admin.storage.from(BUCKET_NAME).upload(filePath, params.buffer, {
      contentType: cleanMime,
      upsert: true,
    });

    if (error) {
      console.warn("[MediaStorage] Error subiendo archivo a Storage:", error.message);
      return null;
    }

    const { data } = admin.storage.from(BUCKET_NAME).getPublicUrl(filePath);
    return data?.publicUrl || null;
  } catch (err) {
    console.warn("[MediaStorage] Excepción subiendo media:", err);
    return null;
  }
}
