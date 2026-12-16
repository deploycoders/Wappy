export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const DOCUMENT_MIMES = new Set(["application/pdf"]);
const AUDIO_MIMES = new Set([
  "audio/ogg",
  "audio/opus",
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/aac",
  "audio/wav",
]);

export type ChatMediaValidationResult =
  | { valid: true; mediaType: "image" | "document" | "audio"; safeName: string }
  | { valid: false; error: string };

export function sanitizeUploadFilename(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base || `archivo_${Date.now()}`;
}

export function validateChatMediaFile(meta: {
  name: string;
  type: string;
  size: number;
}): ChatMediaValidationResult {
  if (!meta || typeof meta.size !== "number" || meta.size <= 0) {
    return { valid: false, error: "El archivo está vacío." };
  }

  if (meta.size > MAX_UPLOAD_BYTES) {
    return { valid: false, error: "El archivo supera el límite máximo de 10 MB." };
  }

  const mime = (meta.type || "").split(";")[0].toLowerCase().trim();
  if (IMAGE_MIMES.has(mime)) {
    return {
      valid: true,
      mediaType: "image",
      safeName: sanitizeUploadFilename(meta.name || "imagen.png"),
    };
  }

  if (DOCUMENT_MIMES.has(mime)) {
    return {
      valid: true,
      mediaType: "document",
      safeName: sanitizeUploadFilename(meta.name || "documento.pdf"),
    };
  }

  if (AUDIO_MIMES.has(mime)) {
    return {
      valid: true,
      mediaType: "audio",
      safeName: sanitizeUploadFilename(meta.name || "nota-de-voz.ogg"),
    };
  }

  return {
    valid: false,
    error: "Formato no permitido. Solo se aceptan imágenes (JPG, PNG, WEBP), PDF o audio.",
  };
}
