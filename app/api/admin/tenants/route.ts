import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isSuperAdminUser } from "@/lib/tenant";
import {
  AI_USAGE_SETTINGS_KEY,
  TenantAiUsageMetrics,
  estimateGeminiCostUsd,
  getCurrentMonthKey,
  getStartOfMonthIso,
} from "@/lib/aiUsage";

async function verifySuperAdmin(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;

  const admin = getSupabaseAdmin();
  const { data: userResult, error: userError } = await admin.auth.getUser(token);
  if (userError || !userResult.user) return null;

  if (!isSuperAdminUser(userResult.user)) return null;
  return userResult.user;
}

/**
 * GET /api/admin/tenants
 * Lista todos los tenants de la plataforma con métricas, canales y dueños.
 */
export async function GET(request: NextRequest) {
  try {
    const superAdmin = await verifySuperAdmin(request);
    if (!superAdmin) {
      return NextResponse.json(
        { success: false, error: "Acceso denegado: Requiere permisos de Super Administrador" },
        { status: 403 }
      );
    }

    const admin = getSupabaseAdmin();

    // 1. Obtener todos los tenants
    const { data: tenants, error: tenantsErr } = await admin
      .from("tenants")
      .select("*")
      .order("created_at", { ascending: false });

    if (tenantsErr) {
      return NextResponse.json({ success: false, error: tenantsErr.message }, { status: 500 });
    }

    // 2. Obtener lista de usuarios de Auth para enriquecer los owners
    const { data: authUsersData } = await admin.auth.admin.listUsers();
    const authUsersMap = new Map((authUsersData?.users || []).map((u) => [u.id, u]));

    const startOfMonthIso = getStartOfMonthIso();
    const currentMonthKey = getCurrentMonthKey();

    // 3. Enriquecer cada tenant con métricas, canal, uso de IA y owner
    const enrichedTenants = await Promise.all(
      (tenants || []).map(async (t) => {
        const [
          { count: memberCount },
          { count: convCount },
          { count: botMessagesTotal },
          { count: humanMessagesTotal },
          { count: botMessagesMonth },
          { count: humanMessagesMonth },
          { data: usageRow },
          { data: channel },
          { data: ownerMember },
        ] = await Promise.all([
          admin
            .from("organization_members")
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", t.id),
          admin
            .from("conversations")
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", t.id),
          admin
            .from("messages")
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", t.id)
            .eq("sender", "bot"),
          admin
            .from("messages")
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", t.id)
            .eq("sender", "agent"),
          admin
            .from("messages")
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", t.id)
            .eq("sender", "bot")
            .gte("created_at", startOfMonthIso),
          admin
            .from("messages")
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", t.id)
            .eq("sender", "agent")
            .gte("created_at", startOfMonthIso),
          admin
            .from("tenant_bot_settings")
            .select("value")
            .eq("tenant_id", t.id)
            .eq("key", AI_USAGE_SETTINGS_KEY)
            .maybeSingle(),
          admin
            .from("tenant_channels")
            .select("id, external_id, display_name, is_active, access_token")
            .eq("tenant_id", t.id)
            .eq("provider", "whatsapp")
            .maybeSingle(),
          admin
            .from("organization_members")
            .select("user_id, role")
            .eq("tenant_id", t.id)
            .eq("role", "owner")
            .limit(1)
            .maybeSingle(),
        ]);

        const rawUsage = (usageRow?.value || {}) as Partial<TenantAiUsageMetrics>;
        const sameMonth = rawUsage.monthKey === currentMonthKey;
        const monthlyPromptTokens = sameMonth ? Number(rawUsage.monthlyPromptTokens) || 0 : 0;
        const monthlyOutputTokens = sameMonth ? Number(rawUsage.monthlyOutputTokens) || 0 : 0;
        const monthlyTotalTokens = sameMonth ? Number(rawUsage.monthlyTotalTokens) || 0 : 0;
        const totalPromptTokens = Number(rawUsage.totalPromptTokens) || 0;
        const totalOutputTokens = Number(rawUsage.totalOutputTokens) || 0;
        const totalTokens = Number(rawUsage.totalTokens) || 0;

        const ownerUser = ownerMember ? authUsersMap.get(ownerMember.user_id) : null;
        const ownerMeta = ownerUser?.user_metadata || {};

        return {
          id: t.id,
          slug: t.slug,
          name: t.name,
          isActive: t.is_active,
          createdAt: t.created_at,
          planTier: (t as any).plan_tier || "starter",
          subscriptionEndsAt: (t as any).subscription_ends_at || null,
          monthlyAiLimit: typeof (t as any).monthly_ai_limit === "number" ? (t as any).monthly_ai_limit : 1500,
          monthlyAiUsed: typeof (t as any).monthly_ai_used === "number" ? (t as any).monthly_ai_used : 0,
          aiQuotaResetAt: (t as any).ai_quota_reset_at || null,
          memberCount: memberCount || 0,
          conversationCount: convCount || 0,
          messageStats: {
            botTotal: botMessagesTotal || 0,
            humanTotal: humanMessagesTotal || 0,
            botMonth: botMessagesMonth || 0,
            humanMonth: humanMessagesMonth || 0,
          },
          tokenUsage: {
            monthlyTotalTokens,
            monthlyPromptTokens,
            monthlyOutputTokens,
            totalTokens,
            lastModel: rawUsage.lastModel || null,
            estimatedMonthlyCostUsd: estimateGeminiCostUsd(
              monthlyPromptTokens,
              monthlyOutputTokens,
              rawUsage.lastModel
            ),
            estimatedTotalCostUsd: estimateGeminiCostUsd(
              totalPromptTokens,
              totalOutputTokens,
              rawUsage.lastModel
            ),
          },
          owner: {
            userId: ownerMember?.user_id || null,
            email: ownerUser?.email || "Sin asignar",
            name: ownerMeta.name || (ownerUser?.email ? ownerUser.email.split("@")[0] : "Desconocido"),
          },
          whatsapp: channel
            ? {
                id: channel.id,
                phoneNumberId: channel.external_id,
                displayName: channel.display_name,
                isActive: channel.is_active,
                hasCustomToken: Boolean(channel.access_token),
              }
            : null,
        };
      })
    );

    return NextResponse.json({ success: true, tenants: enrichedTenants });
  } catch (error: any) {
    console.error("[admin:tenants:GET] Error:", error);
    return NextResponse.json({ success: false, error: error.message || "Error interno" }, { status: 500 });
  }
}

/**
 * POST /api/admin/tenants
 * Registra una nueva empresa/tenant, crea a su dueño y vincula su canal.
 */
export async function POST(request: NextRequest) {
  try {
    const superAdmin = await verifySuperAdmin(request);
    if (!superAdmin) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 403 });
    }

    const body = await request.json();
    const {
      name,
      slug,
      ownerEmail,
      ownerName,
      initialPassword,
      whatsappPhoneNumberId,
      whatsappAccessToken,
      whatsappDisplayName = "WhatsApp Principal",
    } = body;

    if (!name || typeof name !== "string") {
      return NextResponse.json({ success: false, error: "El nombre de la empresa es obligatorio" }, { status: 400 });
    }

    const cleanSlug = (slug || name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");

    const admin = getSupabaseAdmin();

    // 1. Crear Tenant
    const { data: tenant, error: tenantErr } = await admin
      .from("tenants")
      .insert({
        name: name.trim(),
        slug: cleanSlug,
        is_active: true,
      })
      .select()
      .single();

    if (tenantErr) {
      if (tenantErr.code === "23505") {
        return NextResponse.json(
          { success: false, error: `El slug '${cleanSlug}' ya pertenece a otra organización.` },
          { status: 409 }
        );
      }
      return NextResponse.json({ success: false, error: tenantErr.message }, { status: 500 });
    }

    // 2. Si se suministra email de propietario, crear o vincular usuario
    let ownerUserId: string | null = null;
    if (ownerEmail && ownerEmail.includes("@")) {
      const cleanEmail = ownerEmail.toLowerCase().trim();
      const { data: listData } = await admin.auth.admin.listUsers();
      let targetUser = listData?.users?.find((u) => u.email?.toLowerCase() === cleanEmail);

      if (!targetUser) {
        const pass = initialPassword?.trim() || `Client${Math.random().toString(36).slice(2, 8)}!2026`;
        const { data: newUser, error: createErr } = await admin.auth.admin.createUser({
          email: cleanEmail,
          password: pass,
          email_confirm: true,
          user_metadata: {
            name: ownerName || cleanEmail.split("@")[0],
            role: "admin",
          },
        });
        if (!createErr && newUser.user) {
          targetUser = newUser.user;
        }
      }

      if (targetUser) {
        ownerUserId = targetUser.id;
        await admin.from("organization_members").insert({
          tenant_id: tenant.id,
          user_id: targetUser.id,
          role: "owner",
          is_active: true,
        });
      }
    }

    // 3. Inicializar configuración limpia del asistente propia de esta nueva empresa
    await admin.from("tenant_bot_settings").upsert(
      {
        tenant_id: tenant.id,
        key: "system_prompt_config",
        value: {
          botName: "Asistente Virtual",
          companyName: tenant.name,
          tone: "Profesional, amable, conciso y directo para WhatsApp.",
          closingMode: "hybrid",
          customRules: "- Responde únicamente con información oficial configurada en este espacio de trabajo.",
          handoffAlertPhone: "",
          followupTemplateName: "seguimiento_comercial",
          faqs: [],
          updatedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,key" }
    );

    // 4. Si se suministra Phone Number ID de WhatsApp, registrar canal (limpiando caracteres Unicode invisibles de Meta)
    const sanitizedPhoneNumberId = (whatsappPhoneNumberId || "")
      .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\s]/g, "");
    const sanitizedAccessToken = (whatsappAccessToken || "")
      .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\s]/g, "");

    if (sanitizedPhoneNumberId) {
      await admin.from("tenant_channels").insert({
        tenant_id: tenant.id,
        provider: "whatsapp",
        external_id: sanitizedPhoneNumberId,
        display_name: whatsappDisplayName.trim(),
        access_token: sanitizedAccessToken || null,
        is_active: true,
      });
    }

    return NextResponse.json({
      success: true,
      message: `Tenant '${tenant.name}' creado con éxito.`,
      tenant,
    });
  } catch (error: any) {
    console.error("[admin:tenants:POST] Error:", error);
    return NextResponse.json({ success: false, error: error.message || "Error interno" }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/tenants
 * Suspende o reactiva un tenant, o actualiza su nombre.
 */
export async function PATCH(request: NextRequest) {
  try {
    const superAdmin = await verifySuperAdmin(request);
    if (!superAdmin) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 403 });
    }

    const body = await request.json();
    const { tenantId, isActive, name, planTier, subscriptionEndsAt, monthlyAiLimit, resetAiUsage } = body;

    if (!tenantId) {
      return NextResponse.json({ success: false, error: "tenantId es obligatorio" }, { status: 400 });
    }

    const admin = getSupabaseAdmin();
    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (typeof isActive === "boolean") updates.is_active = isActive;
    if (name && typeof name === "string") updates.name = name.trim();
    if (planTier && ["starter", "pro", "enterprise"].includes(planTier)) {
      updates.plan_tier = planTier;
    }
    if (subscriptionEndsAt !== undefined) {
      updates.subscription_ends_at = subscriptionEndsAt || null;
    }
    if (typeof monthlyAiLimit === "number" && monthlyAiLimit >= 0) {
      updates.monthly_ai_limit = Math.floor(monthlyAiLimit);
    }
    if (resetAiUsage === true) {
      updates.monthly_ai_used = 0;
    }

    const { data: updated, error } = await admin
      .from("tenants")
      .update(updates)
      .eq("id", tenantId)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, tenant: updated });
  } catch (error: any) {
    console.error("[admin:tenants:PATCH] Error:", error);
    return NextResponse.json({ success: false, error: error.message || "Error interno" }, { status: 500 });
  }
}

