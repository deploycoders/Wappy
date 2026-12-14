import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantContext, isTenantAdmin } from "@/lib/tenant";
import {
  completeEmbeddedSignupOnMeta,
  sanitizeMetaCredential,
} from "@/lib/metaEmbeddedSignup";

/**
 * POST /api/channels/whatsapp/embedded-signup
 * Completa el flujo oficial de Meta Embedded Signup (Tech Provider):
 * - Intercambia el `code` de Facebook Login por un token de acceso.
 * - Suscribe automáticamente el webhook a la WABA del cliente.
 * - Registra el número en Cloud API si llega en estado PENDING.
 * - Guarda el canal en `tenant_channels` para el tenant activo.
 */
export async function POST(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }
    if (!isTenantAdmin(tenant)) {
      return NextResponse.json(
        { success: false, error: "Solo los administradores pueden conectar WhatsApp." },
        { status: 403 }
      );
    }

    const appId = sanitizeMetaCredential(process.env.NEXT_PUBLIC_META_APP_ID);
    const appSecret = sanitizeMetaCredential(process.env.META_APP_SECRET);

    if (!appId || !appSecret) {
      return NextResponse.json(
        {
          success: false,
          error:
            "El registro automático con Facebook aún no está habilitado en el servidor (faltan NEXT_PUBLIC_META_APP_ID o META_APP_SECRET).",
        },
        { status: 503 }
      );
    }

    const body = await request.json();
    const code = sanitizeMetaCredential(body?.code);
    const wabaId = sanitizeMetaCredential(body?.wabaId);
    const phoneNumberId = sanitizeMetaCredential(body?.phoneNumberId);

    if (!code || !wabaId || !phoneNumberId) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Meta no devolvió el código de autorización, la cuenta de WhatsApp (WABA) o el Phone Number ID.",
        },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    // Evitar colisiones entre organizaciones distintas
    const { data: existingChannel } = await supabase
      .from("tenant_channels")
      .select("id, tenant_id")
      .eq("provider", "whatsapp")
      .eq("external_id", phoneNumberId)
      .maybeSingle();

    if (existingChannel && existingChannel.tenant_id !== tenant.tenantId) {
      return NextResponse.json(
        {
          success: false,
          error: "Este número de WhatsApp ya está conectado en otra organización.",
        },
        { status: 409 }
      );
    }

    let metaResult;
    try {
      metaResult = await completeEmbeddedSignupOnMeta({
        code,
        wabaId,
        phoneNumberId,
        appId,
        appSecret,
      });
    } catch (metaErr: any) {
      console.error("[embedded-signup] Error completando con Meta:", metaErr);
      return NextResponse.json(
        {
          success: false,
          error: metaErr?.message || "Meta rechazó la autorización del número de WhatsApp.",
        },
        { status: 502 }
      );
    }

    const credentialsPayload = {
      waba_id: wabaId,
      display_phone_number: metaResult.displayPhoneNumber,
      verified_name: metaResult.verifiedName,
      signup_method: "embedded_signup",
      webhook_subscribed: metaResult.webhookSubscribed,
      connected_at: new Date().toISOString(),
    };

    const { data: currentChannel } = await supabase
      .from("tenant_channels")
      .select("id")
      .eq("tenant_id", tenant.tenantId)
      .eq("provider", "whatsapp")
      .maybeSingle();

    const saveResult = currentChannel
      ? await supabase
          .from("tenant_channels")
          .update({
            external_id: phoneNumberId,
            display_name: metaResult.displayName,
            access_token: metaResult.accessToken,
            credentials: credentialsPayload,
            is_active: true,
          })
          .eq("id", currentChannel.id)
          .select("id, external_id, display_name, is_active")
          .single()
      : await supabase
          .from("tenant_channels")
          .insert({
            tenant_id: tenant.tenantId,
            provider: "whatsapp",
            external_id: phoneNumberId,
            display_name: metaResult.displayName,
            access_token: metaResult.accessToken,
            credentials: credentialsPayload,
            is_active: true,
          })
          .select("id, external_id, display_name, is_active")
          .single();

    if (saveResult.error) {
      console.error("[embedded-signup] Error guardando canal:", saveResult.error);
      return NextResponse.json(
        { success: false, error: saveResult.error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "WhatsApp Business conectado automáticamente con Facebook.",
      channel: {
        phoneNumberId,
        displayName: metaResult.displayName,
        wabaId,
        webhookSubscribed: metaResult.webhookSubscribed,
        registeredNow: metaResult.registeredNow,
      },
    });
  } catch (error: any) {
    console.error("[embedded-signup] Error inesperado:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Error interno del servidor" },
      { status: 500 }
    );
  }
}
