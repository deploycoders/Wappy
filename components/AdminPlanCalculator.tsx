"use client";

import { useMemo, useState } from "react";
import { Calculator, ChevronDown, Cpu, DollarSign, TrendingUp, Users } from "lucide-react";
import {
  GEMINI_MODEL_RATES,
  calculateSaasPlanEconomics,
  formatCompactTokens,
  getModelRate,
} from "@/lib/aiUsage";

interface AdminPlanCalculatorProps {
  defaultClientCount?: number;
}

const PLAN_PRESETS = [
  { label: "Starter", replies: 1500, price: 29 },
  { label: "Pro", replies: 5000, price: 59 },
  { label: "Business", replies: 15000, price: 129 },
] as const;

export function AdminPlanCalculator({ defaultClientCount = 10 }: AdminPlanCalculatorProps) {
  const [open, setOpen] = useState(false);
  const [modelId, setModelId] = useState("gemini-3-flash-preview");
  const [repliesPerMonth, setRepliesPerMonth] = useState(1500);
  const [planPriceUsd, setPlanPriceUsd] = useState(29);
  const [clientCount, setClientCount] = useState(Math.max(1, defaultClientCount));
  const [avgInputTokens, setAvgInputTokens] = useState(2000);
  const [avgOutputTokens, setAvgOutputTokens] = useState(250);

  const selectedRate = useMemo(() => getModelRate(modelId), [modelId]);
  const econ = useMemo(
    () =>
      calculateSaasPlanEconomics({
        modelId,
        repliesPerMonth,
        avgInputTokens,
        avgOutputTokens,
        planPriceUsd,
        clientCount,
      }),
    [modelId, repliesPerMonth, avgInputTokens, avgOutputTokens, planPriceUsd, clientCount]
  );

  return (
    <section className="rounded-xl border border-line bg-panel/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-white/[0.02] transition cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary border border-primary/25 shrink-0">
            <Calculator className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-semibold text-on-surface">
              Calculadora de Planes SaaS y Costo de Tokens IA
            </h2>
            <p className="text-[11px] text-on-surface-variant truncate">
              Simula límites mensuales, tarifas reales de Gemini y margen neto por cliente.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!open && (
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-surface-container px-2.5 py-1 text-[11px] font-mono text-on-surface-variant">
              <span>{repliesPerMonth.toLocaleString()} resp/mes</span>
              <span>·</span>
              <span className="text-primary font-semibold">
                ~${econ.aiCostPerClient.toFixed(2)} IA/cliente
              </span>
            </span>
          )}
          <ChevronDown
            className={`size-4 text-on-surface-variant transition-transform ${
              open ? "rotate-180" : ""
            }`}
          />
        </div>
      </button>

      {open && (
        <div className="border-t border-line/70 p-4 sm:p-5 space-y-5">
          {/* Presets rápidos */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-on-surface-variant">
                Plantillas rápidas:
              </span>
              {PLAN_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRepliesPerMonth(preset.replies);
                    setPlanPriceUsd(preset.price);
                  }}
                  className="rounded-lg border border-line bg-surface-container-low hover:border-primary/40 hover:text-primary px-2.5 py-1 text-[11px] font-semibold text-on-surface transition cursor-pointer"
                >
                  {preset.label} ({preset.replies.toLocaleString()} · ${preset.price})
                </button>
              ))}
            </div>

            <span className="text-[11px] font-mono text-on-surface-variant">
              Tarifa modelo: ${selectedRate.inputPerMillion} in / ${selectedRate.outputPerMillion} out por 1M
            </span>
          </div>

          {/* Controles */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-on-surface-variant block">
                Modelo Gemini
              </label>
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
              >
                {GEMINI_MODEL_RATES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-on-surface-variant block">
                Respuestas IA / mes
              </label>
              <input
                type="number"
                min={0}
                step={100}
                value={repliesPerMonth}
                onChange={(e) => setRepliesPerMonth(Math.max(0, Number(e.target.value) || 0))}
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-on-surface-variant block">
                Precio del plan (USD/mes)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={planPriceUsd}
                onChange={(e) => setPlanPriceUsd(Math.max(0, Number(e.target.value) || 0))}
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-on-surface-variant block">
                Cantidad de clientes
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={clientCount}
                onChange={(e) => setClientCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-on-surface-variant block">
                Tokens prom. (In / Out)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={avgInputTokens}
                  onChange={(e) => setAvgInputTokens(Math.max(0, Number(e.target.value) || 0))}
                  title="Tokens promedio de entrada por respuesta"
                  className="w-full rounded-lg border border-line bg-background px-2 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
                />
                <input
                  type="number"
                  min={50}
                  step={50}
                  value={avgOutputTokens}
                  onChange={(e) => setAvgOutputTokens(Math.max(0, Number(e.target.value) || 0))}
                  title="Tokens promedio de salida por respuesta"
                  className="w-full rounded-lg border border-line bg-background px-2 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
                />
              </div>
            </div>
          </div>

          {/* Resultados */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-background/60 p-3.5 space-y-1">
              <div className="flex items-center justify-between text-on-surface-variant text-[11px]">
                <span>Tokens / cliente / mes</span>
                <Cpu className="size-3.5 text-violet-400" />
              </div>
              <p className="text-lg font-bold font-mono text-on-surface">
                {formatCompactTokens(econ.totalTokensPerClient)}
              </p>
              <p className="text-[10px] text-on-surface-variant font-mono">
                {repliesPerMonth.toLocaleString()} resp × {(avgInputTokens + avgOutputTokens).toLocaleString()} tok
              </p>
            </div>

            <div className="rounded-xl border border-line bg-background/60 p-3.5 space-y-1">
              <div className="flex items-center justify-between text-on-surface-variant text-[11px]">
                <span>Costo IA / cliente / mes</span>
                <DollarSign className="size-3.5 text-amber-400" />
              </div>
              <p className="text-lg font-bold font-mono text-amber-300">
                ${econ.aiCostPerClient.toFixed(2)}
              </p>
              <p className="text-[10px] text-on-surface-variant">
                Consumo tope si usa el 100% del límite
              </p>
            </div>

            <div className="rounded-xl border border-line bg-background/60 p-3.5 space-y-1">
              <div className="flex items-center justify-between text-on-surface-variant text-[11px]">
                <span>Margen bruto / cliente</span>
                <TrendingUp className="size-3.5 text-emerald-400" />
              </div>
              <p
                className={`text-lg font-bold font-mono ${
                  econ.profitPerClient >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                ${econ.profitPerClient.toFixed(2)}{" "}
                <span className="text-xs font-semibold">({econ.marginPct}%)</span>
              </p>
              <p className="text-[10px] text-on-surface-variant">
                Precio ${planPriceUsd} − IA ${econ.aiCostPerClient.toFixed(2)}
              </p>
            </div>

            <div className="rounded-xl border border-primary/30 bg-primary/10 p-3.5 space-y-1">
              <div className="flex items-center justify-between text-primary text-[11px] font-semibold">
                <span>Proyección ({clientCount} clientes)</span>
                <Users className="size-3.5" />
              </div>
              <p className="text-lg font-bold font-mono text-on-surface">
                ${econ.totalProfit.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[10px] text-on-surface-variant font-mono">
                Ingreso ${econ.totalRevenue.toLocaleString()} · IA ${econ.totalAiCost.toFixed(2)}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
