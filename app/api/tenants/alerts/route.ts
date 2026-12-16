import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantContext } from "@/lib/tenant";
import { evaluateTenantAiQuota, getSubscriptionBadge } from "@/lib/planQuota";

/**
 * GET /api/tenants/alerts
 * Devuelve el estado de cuota mensual IA y vencimiento de suscripción del tenant activo
 * para mostrar alertas preventivas (80% cuota, 100% bot pausado, o <= 5 días de vencimiento).
 */
export async function GET(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }

    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("tenants")
      .select("plan_tier, monthly_ai_limit, monthly_ai_used, ai_quota_reset_at, subscription_ends_at")
      .eq("id", tenant.tenantId)
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json({
        success: true,
        quotaStatus: "ok",
        quotaPct: 0,
        used: 0,
        limit: 1500,
        subscription: { status: "none", daysRemaining: null, label: "Sin vencimiento" },
      });
    }

    const quota = evaluateTenantAiQuota({
      monthlyAiLimit: (data as any).monthly_ai_limit,
      monthlyAiUsed: (data as any).monthly_ai_used,
      aiQuotaResetAt: (data as any).ai_quota_reset_at,
    });

    const quotaPct =
      quota.limit > 0 ? Math.min(100, Math.round((quota.effectiveUsed / quota.limit) * 100)) : 100;
    const quotaStatus: "ok" | "warning" | "exceeded" = !quota.allowed
      ? "exceeded"
      : quotaPct >= 80
      ? "warning"
      : "ok";

    const subscription = getSubscriptionBadge((data as any).subscription_ends_at);

    return NextResponse.json({
      success: true,
      planTier: (data as any).plan_tier || "starter",
      quotaStatus,
      quotaPct,
      used: quota.effectiveUsed,
      limit: quota.limit,
      subscription,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Error consultando alertas del plan." },
      { status: 500 }
    );
  }
}
