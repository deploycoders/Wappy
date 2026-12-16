import { getSupabaseAdmin } from "@/lib/supabase";

export interface TenantAiUsageMetrics {
  monthKey: string;
  monthlyPromptTokens: number;
  monthlyOutputTokens: number;
  monthlyTotalTokens: number;
  monthlyCalls: number;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCalls: number;
  lastModel?: string;
  updatedAt?: string;
}

export const AI_USAGE_SETTINGS_KEY = "ai_usage_metrics";

export function getCurrentMonthKey(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function getStartOfMonthIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0)).toISOString();
}

export function emptyTenantAiUsage(now = new Date()): TenantAiUsageMetrics {
  return {
    monthKey: getCurrentMonthKey(now),
    monthlyPromptTokens: 0,
    monthlyOutputTokens: 0,
    monthlyTotalTokens: 0,
    monthlyCalls: 0,
    totalPromptTokens: 0,
    totalOutputTokens: 0,
    totalTokens: 0,
    totalCalls: 0,
  };
}

/**
 * Estima el costo referencial en USD basado en tarifas estándar de Gemini Flash
 * (~$0.10 / 1M tokens de entrada, ~$0.40 / 1M tokens de salida).
 */
export function estimateGeminiCostUsd(promptTokens: number, outputTokens: number): number {
  const inputCost = (Math.max(0, promptTokens) / 1_000_000) * 0.1;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * 0.4;
  return Number((inputCost + outputCost).toFixed(4));
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

/**
 * Acumula el consumo real de tokens de Gemini por tenant en `tenant_bot_settings`
 * sin requerir migración adicional y reiniciando contadores mensuales automáticamente.
 */
export async function recordTenantTokenUsage(
  tenantId: string,
  usage: {
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    model?: string;
  }
): Promise<void> {
  if (!tenantId) return;
  const promptTokens = Math.max(0, Math.round(Number(usage.promptTokens) || 0));
  const outputTokens = Math.max(0, Math.round(Number(usage.outputTokens) || 0));
  const totalTokens = Math.max(
    promptTokens + outputTokens,
    Math.round(Number(usage.totalTokens) || 0)
  );
  if (totalTokens <= 0) return;

  try {
    const admin = getSupabaseAdmin();
    const currentMonth = getCurrentMonthKey();

    const { data } = await admin
      .from("tenant_bot_settings")
      .select("value")
      .eq("tenant_id", tenantId)
      .eq("key", AI_USAGE_SETTINGS_KEY)
      .maybeSingle();

    const prev: Partial<TenantAiUsageMetrics> =
      data?.value && typeof data.value === "object" ? data.value : {};
    const sameMonth = prev.monthKey === currentMonth;

    const next: TenantAiUsageMetrics = {
      monthKey: currentMonth,
      monthlyPromptTokens: (sameMonth ? Number(prev.monthlyPromptTokens) || 0 : 0) + promptTokens,
      monthlyOutputTokens: (sameMonth ? Number(prev.monthlyOutputTokens) || 0 : 0) + outputTokens,
      monthlyTotalTokens: (sameMonth ? Number(prev.monthlyTotalTokens) || 0 : 0) + totalTokens,
      monthlyCalls: (sameMonth ? Number(prev.monthlyCalls) || 0 : 0) + 1,
      totalPromptTokens: (Number(prev.totalPromptTokens) || 0) + promptTokens,
      totalOutputTokens: (Number(prev.totalOutputTokens) || 0) + outputTokens,
      totalTokens: (Number(prev.totalTokens) || 0) + totalTokens,
      totalCalls: (Number(prev.totalCalls) || 0) + 1,
      lastModel: usage.model || prev.lastModel,
      updatedAt: new Date().toISOString(),
    };

    await admin.from("tenant_bot_settings").upsert(
      {
        tenant_id: tenantId,
        key: AI_USAGE_SETTINGS_KEY,
        value: next,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,key" }
    );
  } catch (err) {
    console.warn("[aiUsage] No se pudo registrar consumo de tokens:", err);
  }
}
