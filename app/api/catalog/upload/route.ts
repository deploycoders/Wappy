import { NextRequest, NextResponse } from "next/server";
import { getTenantContext, isTenantAdmin } from "@/lib/tenant";
import { uploadWhatsAppMediaToStorage } from "@/lib/mediaStorage";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB máximo (Meta exige <= 5 MB para imágenes)
const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

/**
 * POST /api/catalog/upload
 * Sube una foto de producto al Storage público (carpeta aislada por tenant_id)
 * y devuelve la URL lista para guardar en `tenant_catalog.image_url` y enviar por WhatsApp.
 */
export async function POST(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    if (!isTenantAdmin(tenant)) {
      return NextResponse.json(
        { error: "Permisos insuficientes para subir imágenes del catálogo" },
        { status: 403 }
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No se recibió ninguna imagen." }, { status: 400 });
    }

    const mimeType = (file.type || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      return NextResponse.json(
        { error: "Formato no permitido. Usa JPG, PNG o WebP." },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: "La imagen debe pesar menos de 5 MB." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const url = await uploadWhatsAppMediaToStorage({
      tenantId: tenant.tenantId,
      buffer,
      mimeType,
      kind: "catalog",
    });

    if (!url) {
      return NextResponse.json(
        { error: "No se pudo subir la imagen al almacenamiento." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, url });
  } catch (error: any) {
    console.error("[catalog:upload] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Error interno al subir la imagen." },
      { status: 500 }
    );
  }
}
