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

export interface GeminiModelRate {
  id: string;
  label: string;
  inputPerMillion: number;
  outputPerMillion: number;
}

export const GEMINI_MODEL_RATES: GeminiModelRate[] = [
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", inputPerMillion: 0.1, outputPerMillion: 0.4 },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite", inputPerMillion: 0.25, outputPerMillion: 1.5 },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", inputPerMillion: 0.3, outputPerMillion: 2.5 },
  { id: "gemini-3-flash-preview", label: "Gemini 3 Flash Preview", inputPerMillion: 0.5, outputPerMillion: 3.0 },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", inputPerMillion: 0.5, outputPerMillion: 3.0 },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Intro)", inputPerMillion: 0.75, outputPerMillion: 3.75 },
];

export function getModelRate(modelId?: string): GeminiModelRate {
  if (modelId) {
    const clean = modelId.toLowerCase().trim();
    const exact = GEMINI_MODEL_RATES.find((m) => m.id === clean);
    if (exact) return exact;
    if (clean.includes("3.5-flash-lite") || clean.includes("3.1-flash-lite")) {
      return GEMINI_MODEL_RATES[1];
    }
    if (clean.includes("flash-lite")) return GEMINI_MODEL_RATES[0];
    if (clean.includes("3.8")) return GEMINI_MODEL_RATES[5];
    if (clean.includes("2.5-flash")) return GEMINI_MODEL_RATES[2];
  }
  return GEMINI_MODEL_RATES[3]; // gemini-3-flash-preview por defecto
}

/**
 * Estima el costo en USD según las tarifas oficiales por 1M de tokens del modelo usado.
 */
export function estimateGeminiCostUsd(
  promptTokens: number,
  outputTokens: number,
  modelId?: string
): number {
  const rate = getModelRate(modelId);
  const inputCost = (Math.max(0, promptTokens) / 1_000_000) * rate.inputPerMillion;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * rate.outputPerMillion;
  return Number((inputCost + outputCost).toFixed(4));
}

export function calculateSaasPlanEconomics(params: {
  modelId: string;
  repliesPerMonth: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  planPriceUsd: number;
  clientCount: number;
}) {
  const replies = Math.max(0, params.repliesPerMonth);
  const clients = Math.max(1, params.clientCount);
  const price = Math.max(0, params.planPriceUsd);

  const inputTokensPerClient = replies * Math.max(0, params.avgInputTokens);
  const outputTokensPerClient = replies * Math.max(0, params.avgOutputTokens);
  const totalTokensPerClient = inputTokensPerClient + outputTokensPerClient;

  const aiCostPerClient = estimateGeminiCostUsd(
    inputTokensPerClient,
    outputTokensPerClient,
    params.modelId
  );
  const profitPerClient = Number((price - aiCostPerClient).toFixed(2));
  const marginPct = price > 0 ? Number((((price - aiCostPerClient) / price) * 100).toFixed(1)) : 0;

  return {
    totalTokensPerClient,
    aiCostPerClient,
    profitPerClient,
    marginPct,
    totalRevenue: Number((price * clients).toFixed(2)),
    totalAiCost: Number((aiCostPerClient * clients).toFixed(2)),
    totalProfit: Number(((price - aiCostPerClient) * clients).toFixed(2)),
  };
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
