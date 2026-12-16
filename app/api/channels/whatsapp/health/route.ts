import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantContext, isSuperAdminUser, isTenantAdmin } from "@/lib/tenant";
import { sanitizeMetaCredential } from "@/lib/metaEmbeddedSignup";

/**
 * GET /api/channels/whatsapp/health
 * Diagnóstico en vivo contra Meta Graph API v22.0 del canal WhatsApp de un tenant:
 * verifica validez del token, estado del número (CONNECTED/PENDING), calidad (GREEN/YELLOW/RED)
 * y URL de webhook configurada.
 */
export async function GET(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const requestedTenantId = searchParams.get("tenantId")?.trim();
    const admin = getSupabaseAdmin();

    let targetTenantId = tenant.tenantId;
    if (requestedTenantId && requestedTenantId !== tenant.tenantId) {
      const authHeader = request.headers.get("authorization");
      const jwt = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
      const { data: userRes } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
      if (!userRes?.user || !isSuperAdminUser(userRes.user)) {
        return NextResponse.json({ success: false, error: "Permisos insuficientes" }, { status: 403 });
      }
      targetTenantId = requestedTenantId;
    } else if (!isTenantAdmin(tenant)) {
      return NextResponse.json({ success: false, error: "Permisos insuficientes" }, { status: 403 });
    }

    const { data: channel } = await admin
      .from("tenant_channels")
      .select("external_id, display_name, access_token, credentials, is_active")
      .eq("tenant_id", targetTenantId)
      .eq("provider", "whatsapp")
      .maybeSingle();

    if (!channel?.external_id) {
      return NextResponse.json({
        success: true,
        healthy: false,
        issues: ["No hay ningún canal de WhatsApp configurado para esta organización."],
      });
    }

    const phoneNumberId = sanitizeMetaCredential(channel.external_id);
    const token = sanitizeMetaCredential(
      channel.access_token ||
        (channel.credentials as any)?.access_token ||
        process.env.WHATSAPP_ACCESS_TOKEN ||
        ""
    );

    if (!token) {
      return NextResponse.json({
        success: true,
        healthy: false,
        phoneNumberId,
        issues: ["Falta el Access Token de Meta para este canal."],
      });
    }

    const metaRes = await fetch(
      `https://graph.facebook.com/v22.0/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,status,quality_rating,platform_type,account_mode,webhook_configuration`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      }
    );

    const metaData = await metaRes.json().catch(() => ({}));
    if (!metaRes.ok) {
      const errMsg =
        metaData?.error?.message || `Meta devolvió HTTP ${metaRes.status} al consultar el número.`;
      return NextResponse.json({
        success: true,
        healthy: false,
        phoneNumberId,
        tokenValid: metaRes.status !== 401,
        issues: [errMsg],
      });
    }

    const issues: string[] = [];
    if (metaData.status !== "CONNECTED") {
      issues.push(`El número está en estado "${metaData.status || "DESCONOCIDO"}" (debe ser CONNECTED).`);
    }
    if (metaData.platform_type && metaData.platform_type !== "CLOUD_API") {
      issues.push(`Tipo de plataforma: ${metaData.platform_type} (esperado CLOUD_API).`);
    }
    if (metaData.quality_rating === "RED") {
      issues.push("Calidad del número en ROJO en Meta (riesgo de limitación de envíos).");
    }
    const webhookUrl = metaData?.webhook_configuration?.application || null;
    if (!webhookUrl) {
      issues.push("No se detectó URL de webhook vinculada a este número.");
    }

    return NextResponse.json({
      success: true,
      healthy: issues.length === 0,
      phoneNumberId,
      tokenValid: true,
      displayPhoneNumber: metaData.display_phone_number || null,
      verifiedName: metaData.verified_name || null,
      status: metaData.status || null,
      qualityRating: metaData.quality_rating || null,
      platformType: metaData.platform_type || null,
      accountMode: metaData.account_mode || null,
      webhookUrl,
      issues,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Error consultando estado en Meta." },
      { status: 500 }
    );
  }
}
