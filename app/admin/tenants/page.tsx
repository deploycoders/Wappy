"use client";

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bot,
  Building2,
  CheckCircle2,
  Cpu,
  ExternalLink,
  MessageSquare,
  PauseCircle,
  Phone,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  UserRound,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { tenantRequestHeaders } from "@/lib/tenantClient";
import { PLAN_DEFAULTS, PlanTier, getSubscriptionBadge } from "@/lib/planQuota";
import { formatCompactTokens } from "@/lib/aiUsage";
import { AdminPlanCalculator } from "@/components/AdminPlanCalculator";
import { WhatsAppHealthBadge } from "@/components/WhatsAppHealthBadge";

interface EnrichedTenant {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  planTier: PlanTier;
  subscriptionEndsAt: string | null;
  monthlyAiLimit: number;
  monthlyAiUsed: number;
  memberCount: number;
  conversationCount: number;
  messageStats?: {
    botTotal: number;
    humanTotal: number;
    botMonth: number;
    humanMonth: number;
  };
  tokenUsage?: {
    monthlyTotalTokens: number;
    monthlyPromptTokens: number;
    monthlyOutputTokens: number;
    totalTokens: number;
    estimatedMonthlyCostUsd: number;
    estimatedTotalCostUsd: number;
  };
  owner: {
    userId: string | null;
    email: string;
    name: string;
  };
  whatsapp: {
    id: string;
    phoneNumberId: string;
    displayName: string;
    isActive: boolean;
    hasCustomToken: boolean;
  } | null;
}

export default function TenantsMasterPage() {
  const router = useRouter();
  const { user, setActiveTenant, refreshTenants } = useAuth();
  const isSuperAdmin =
    user?.role === "superadmin" ||
    user?.email?.toLowerCase() === "admin@salesbot.crm";

  const [tenants, setTenants] = useState<EnrichedTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "suspended">("all");
  const [refreshing, setRefreshing] = useState(false);

  // Modal para registrar nueva empresa
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formSlug, setFormSlug] = useState("");
  const [formOwnerEmail, setFormOwnerEmail] = useState("");
  const [formOwnerName, setFormOwnerName] = useState("");
  const [formInitialPassword, setFormInitialPassword] = useState("");
  const [formPhoneId, setFormPhoneId] = useState("");
  const [formAccessToken, setFormAccessToken] = useState("");

  // Modal de Plan y Cuota SaaS
  const [planModalTenant, setPlanModalTenant] = useState<EnrichedTenant | null>(null);
  const [editPlanTier, setEditPlanTier] = useState<PlanTier>("starter");
  const [editAiLimit, setEditAiLimit] = useState("1500");
  const [editSubDate, setEditSubDate] = useState("");
  const [savingPlan, setSavingPlan] = useState(false);

  const openPlanModal = (t: EnrichedTenant) => {
    setPlanModalTenant(t);
    setEditPlanTier(t.planTier || "starter");
    setEditAiLimit(String(t.monthlyAiLimit ?? 1500));
    setEditSubDate(t.subscriptionEndsAt ? t.subscriptionEndsAt.slice(0, 10) : "");
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planModalTenant) return;
    setSavingPlan(true);
    try {
      const headers = await tenantRequestHeaders();
      const res = await fetch("/api/admin/tenants", {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          tenantId: planModalTenant.id,
          planTier: editPlanTier,
          monthlyAiLimit: Math.max(0, parseInt(editAiLimit, 10) || 0),
          subscriptionEndsAt: editSubDate ? new Date(`${editSubDate}T23:59:59Z`).toISOString() : null,
        }),
      });
      if (res.ok) {
        setPlanModalTenant(null);
        await fetchTenants();
      }
    } finally {
      setSavingPlan(false);
    }
  };

  const fetchTenants = async () => {
    setLoading(true);
    try {
      const headers = await tenantRequestHeaders();
      const res = await fetch("/api/admin/tenants", { headers });
      const data = await res.json();
      if (data.success && data.tenants) {
        setTenants(data.tenants);
      }
    } catch (err) {
      console.warn("Error cargando tenants:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchTenants();
  }, []);

  // Entrar al CRM del cliente en Modo Soporte
  const handleOpenClientCRM = async (tenant: EnrichedTenant) => {
    try {
      const headers = await tenantRequestHeaders();
      const res = await fetch("/api/admin/tenants/impersonate", {
        method: "POST",
        headers,
        body: JSON.stringify({ tenantId: tenant.id }),
      });
      const data = await res.json();
      if (data.success && data.tenant) {
        await refreshTenants();
        setActiveTenant(data.tenant);
        router.push("/");
      } else {
        alert(data.error || "No se pudo acceder a la organización.");
      }
    } catch {
      alert("Error de conexión al acceder a la organización.");
    }
  };

  // Alternar estado activo / suspendido
  const handleToggleStatus = async (tenant: EnrichedTenant) => {
    const nextStatus = !tenant.isActive;
    const actionLabel = nextStatus ? "reactivar" : "suspender";
    if (!confirm(`¿Deseas ${actionLabel} la organización '${tenant.name}'?`)) return;

    try {
      const headers = await tenantRequestHeaders();
      const res = await fetch("/api/admin/tenants", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ tenantId: tenant.id, isActive: nextStatus }),
      });
      const data = await res.json();
      if (data.success) {
        setTenants((prev) =>
          prev.map((t) => (t.id === tenant.id ? { ...t, isActive: nextStatus } : t))
        );
      } else {
        alert(data.error || "No se pudo actualizar el estado");
      }
    } catch {
      alert("Error al comunicarse con el servidor");
    }
  };

  // Registrar nueva empresa
  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;
    setCreating(true);
    setCreateError(null);

    try {
      const headers = await tenantRequestHeaders();
      const res = await fetch("/api/admin/tenants", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: formName.trim(),
          slug: formSlug.trim() || undefined,
          ownerEmail: formOwnerEmail.trim() || undefined,
          ownerName: formOwnerName.trim() || undefined,
          initialPassword: formInitialPassword.trim() || undefined,
          whatsappPhoneNumberId: formPhoneId.trim() || undefined,
          whatsappAccessToken: formAccessToken.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setCreateError(data.error || "Error al registrar empresa.");
      } else {
        setShowCreateModal(false);
        setFormName("");
        setFormSlug("");
        setFormOwnerEmail("");
        setFormOwnerName("");
        setFormInitialPassword("");
        setFormPhoneId("");
        setFormAccessToken("");
        fetchTenants();
        await refreshTenants();
      }
    } catch (err: any) {
      setCreateError(err?.message || "Error al conectar con el servidor.");
    } finally {
      setCreating(false);
    }
  };

  // Filtrado de tenants
  const filteredTenants = useMemo(() => {
    return tenants.filter((t) => {
      const q = search.toLowerCase().trim();
      const matchSearch =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.owner.email.toLowerCase().includes(q) ||
        t.owner.name.toLowerCase().includes(q);

      let matchStatus = true;
      if (filterStatus === "active") matchStatus = t.isActive;
      if (filterStatus === "suspended") matchStatus = !t.isActive;

      return matchSearch && matchStatus;
    });
  }, [tenants, search, filterStatus]);

  // Métricas globales
  const totalTenants = tenants.length;
  const activeCount = tenants.filter((t) => t.isActive).length;
  const suspendedCount = totalTenants - activeCount;
  const totalConvs = tenants.reduce((acc, t) => acc + t.conversationCount, 0);
  const waConnectedCount = tenants.filter((t) => t.whatsapp?.phoneNumberId).length;
  const totalBotMonth = tenants.reduce((acc, t) => acc + (t.messageStats?.botMonth || 0), 0);
  const totalHumanMonth = tenants.reduce((acc, t) => acc + (t.messageStats?.humanMonth || 0), 0);
  const totalMonthlyTokens = tenants.reduce(
    (acc, t) => acc + (t.tokenUsage?.monthlyTotalTokens || 0),
    0
  );
  const totalMonthlyCostUsd = tenants.reduce(
    (acc, t) => acc + (t.tokenUsage?.estimatedMonthlyCostUsd || 0),
    0
  );

  if (!isSuperAdmin) {
    return (
      <div className="min-h-screen bg-ink flex items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-8">
          <ShieldAlert className="size-12 text-rose-400 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-white">Acceso Restringido</h2>
          <p className="text-xs text-rose-300 mt-1">
            Esta sección es el Portal Maestro de Plataforma y requiere privilegios de Super Administrador.
          </p>
          <Link
            href="/"
            className="mt-4 inline-block px-4 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white transition"
          >
            Volver al Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ink p-4 sm:p-6 lg:px-8 space-y-6 w-full">
      {/* Encabezado */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-5">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-signal" />
            <span className="text-xs font-semibold tracking-wider uppercase text-signal">
              SaaS Control Plane • Super Administrador
            </span>
          </div>
          <h1 className="mt-1 text-xl sm:text-2xl font-semibold tracking-tight text-on-surface flex items-center gap-2">
            <span>Directorio Maestro de Empresas</span>
            <span className="text-xs font-medium text-primary border border-primary/30 rounded-lg px-2 py-0.5 bg-primary/10">
              Gestión SaaS
            </span>
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-400">
            Aprovisiona clientes, asigna canales de WhatsApp y entra al CRM de cada negocio para soporte técnico.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setRefreshing(true);
              fetchTenants();
            }}
            disabled={refreshing}
            className="flex items-center gap-1.5 rounded-xl border border-line bg-white/5 px-3 py-2 text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Actualizar</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setShowCreateModal(true);
            }}
            className="flex items-center gap-1.5 rounded-xl bg-signal px-4 py-2 text-xs font-bold text-ink shadow-glow hover:bg-emerald-300 active:scale-95 transition cursor-pointer"
          >
            <Plus className="size-4" />
            <span>Registrar Empresa</span>
          </button>
        </div>
      </header>

      {/* Tarjetas de Métricas Globales de Plataforma */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-line bg-panel/70 p-4 space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-semibold">Total Clientes</span>
            <Building2 className="size-4 text-primary" />
          </div>
          <p className="text-2xl font-bold text-white">{totalTenants}</p>
          <p className="text-[11px] text-slate-400">Organizaciones registradas</p>
        </div>

        <div className="rounded-xl border border-line bg-panel/70 p-4 space-y-1">
          <div className="flex items-center justify-between text-emerald-400">
            <span className="text-xs font-semibold">Tenants Activos</span>
            <CheckCircle2 className="size-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-bold text-emerald-300">{activeCount}</p>
          <p className="text-[11px] text-slate-400">{suspendedCount} suspendidos</p>
        </div>

        <div className="rounded-xl border border-line bg-panel/70 p-4 space-y-1">
          <div className="flex items-center justify-between text-sky-400">
            <span className="text-xs font-semibold">Canales WhatsApp</span>
            <Phone className="size-4 text-sky-400" />
          </div>
          <p className="text-2xl font-bold text-white">{waConnectedCount}</p>
          <p className="text-[11px] text-slate-400">Líneas Meta vinculadas</p>
        </div>

        <div className="rounded-xl border border-line bg-panel/70 p-4 space-y-1">
          <div className="flex items-center justify-between text-amber-400">
            <span className="text-xs font-semibold">Conversaciones</span>
            <MessageSquare className="size-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold text-amber-300">{totalConvs}</p>
          <p className="text-[11px] text-slate-400">Leads en la plataforma</p>
        </div>

        <div className="rounded-xl border border-line bg-panel/70 p-4 space-y-1">
          <div className="flex items-center justify-between text-primary">
            <span className="text-xs font-semibold">Bot vs Humano (Mes)</span>
            <Bot className="size-4 text-primary" />
          </div>
          <p className="text-2xl font-bold text-white">
            {totalBotMonth} <span className="text-sm font-medium text-sky-400">/ {totalHumanMonth}</span>
          </p>
          <p className="text-[11px] text-slate-400">
            {totalBotMonth + totalHumanMonth > 0
              ? `${Math.round((totalBotMonth / (totalBotMonth + totalHumanMonth)) * 100)}% automatizado`
              : "Sin respuestas este mes"}
          </p>
        </div>

        <div className="rounded-xl border border-line bg-panel/70 p-4 space-y-1">
          <div className="flex items-center justify-between text-violet-400">
            <span className="text-xs font-semibold">Tokens IA (Mes)</span>
            <Cpu className="size-4 text-violet-400" />
          </div>
          <p className="text-2xl font-bold text-violet-300 font-mono">
            {formatCompactTokens(totalMonthlyTokens)}
          </p>
          <p className="text-[11px] text-slate-400 font-mono">
            Est. ~${totalMonthlyCostUsd.toFixed(3)} USD
          </p>
        </div>
      </div>

      {/* Calculadora de Planes y Costos IA */}
      <AdminPlanCalculator defaultClientCount={Math.max(1, activeCount || totalTenants || 10)} />

      {/* Barra de Filtros y Búsqueda */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, slug o dueño..."
            className="w-full rounded-xl border border-line bg-panel/80 pl-9 pr-3.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-primary transition"
          />
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setFilterStatus("all")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              filterStatus === "all"
                ? "bg-primary/20 text-primary border border-primary/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            Todos ({totalTenants})
          </button>
          <button
            type="button"
            onClick={() => setFilterStatus("active")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              filterStatus === "active"
                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            Activos ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterStatus("suspended")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              filterStatus === "suspended"
                ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            Suspendidos ({suspendedCount})
          </button>
        </div>
      </div>

      {/* Tabla Principal de Tenants */}
      <div className="rounded-xl border border-line bg-panel/70 backdrop-blur-xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-container-high/40 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-line">
              <tr>
                <th className="py-3 px-4">Empresa / Tenant</th>
                <th className="py-3 px-4">Dueño (Owner)</th>
                <th className="py-3 px-4">Canal WhatsApp</th>
                <th className="py-3 px-4">Plan y Cuota IA</th>
                <th className="py-3 px-4">Bot / Humano</th>
                <th className="py-3 px-4">Tokens IA</th>
                <th className="py-3 px-4 text-center">Equipo</th>
                <th className="py-3 px-4 text-center">Chats</th>
                <th className="py-3 px-4">Estado</th>
                <th className="py-3 px-4 text-right">Acceso Soporte</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <RefreshCw className="size-6 animate-spin mx-auto mb-2 text-primary" />
                    <span>Cargando organizaciones de la plataforma...</span>
                  </td>
                </tr>
              ) : filteredTenants.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <Building2 className="size-8 mx-auto mb-2 text-slate-600" />
                    <p className="font-semibold text-white">No se encontraron organizaciones</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Usa el botón &quot;Registrar Empresa&quot; para crear el primer cliente.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredTenants.map((t) => {
                  return (
                    <tr key={t.id} className="hover:bg-white/[0.02] transition">
                      {/* Empresa / Tenant */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="size-8 rounded-lg bg-primary/10 border border-primary/20 text-primary font-bold flex items-center justify-center shrink-0">
                            {t.name.slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <span className="font-semibold text-white block truncate max-w-[180px]">
                              {t.name}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              slug: {t.slug}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Dueño */}
                      <td className="py-3.5 px-4">
                        <div className="text-xs">
                          <p className="font-medium text-slate-200">{t.owner.name}</p>
                          <p className="text-[11px] text-slate-400 font-mono truncate max-w-[180px]">
                            {t.owner.email}
                          </p>
                        </div>
                      </td>

                      {/* Canal WhatsApp */}
                      <td className="py-3.5 px-4">
                        {t.whatsapp ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span className="size-2 rounded-full bg-emerald-400 animate-pulse"></span>
                              <span className="text-xs text-slate-200 font-mono truncate max-w-[140px]" title={t.whatsapp.phoneNumberId}>
                                {t.whatsapp.phoneNumberId}
                              </span>
                            </div>
                            <WhatsAppHealthBadge tenantId={t.id} compact />
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500 italic">Sin canal configurado</span>
                        )}
                      </td>

                      {/* Plan, Cuota IA y Vencimiento */}
                      <td className="py-3.5 px-4">
                        {(() => {
                          const sub = getSubscriptionBadge(t.subscriptionEndsAt);
                          const pct =
                            t.monthlyAiLimit > 0
                              ? Math.min(100, Math.round((t.monthlyAiUsed / t.monthlyAiLimit) * 100))
                              : 100;
                          return (
                            <button
                              type="button"
                              onClick={() => openPlanModal(t)}
                              className="text-left group space-y-1 min-w-[140px]"
                              title="Editar plan, cuota IA y fecha de vencimiento"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-semibold uppercase tracking-wide text-on-surface group-hover:text-primary transition-colors">
                                  {PLAN_DEFAULTS[t.planTier]?.label || "Starter"}
                                </span>
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
                                    sub.status === "expired"
                                      ? "bg-error/15 text-error"
                                      : sub.status === "expiring"
                                      ? "bg-amber-500/15 text-amber-500"
                                      : "bg-surface-container text-on-surface-variant"
                                  }`}
                                >
                                  {sub.label}
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-surface-container overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    pct >= 90 ? "bg-error" : "bg-primary"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <p className="text-[10px] text-outline font-mono">
                                {t.monthlyAiUsed} / {t.monthlyAiLimit} IA mes
                              </p>
                            </button>
                          );
                        })()}
                      </td>

                      {/* Mensajes Bot vs Humano */}
                      <td className="py-3.5 px-4">
                        {(() => {
                          const botM = t.messageStats?.botMonth || 0;
                          const humM = t.messageStats?.humanMonth || 0;
                          const botT = t.messageStats?.botTotal || 0;
                          const humT = t.messageStats?.humanTotal || 0;
                          return (
                            <div className="space-y-0.5 min-w-[110px]">
                              <div className="flex items-center gap-2 text-[11px] font-semibold">
                                <span className="inline-flex items-center gap-1 text-emerald-400" title="Respuestas del Bot este mes">
                                  <Bot className="size-3" />
                                  {botM}
                                </span>
                                <span className="text-slate-600">/</span>
                                <span className="inline-flex items-center gap-1 text-sky-400" title="Respuestas humanas este mes">
                                  <UserRound className="size-3" />
                                  {humM}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-400 font-mono">
                                Total: {botT} IA · {humT} hum
                              </p>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Tokens IA */}
                      <td className="py-3.5 px-4">
                        {(() => {
                          const mTok = t.tokenUsage?.monthlyTotalTokens || 0;
                          const tTok = t.tokenUsage?.totalTokens || 0;
                          const mCost = t.tokenUsage?.estimatedMonthlyCostUsd || 0;
                          return (
                            <div className="space-y-0.5 min-w-[105px]">
                              <p className="text-xs font-bold font-mono text-violet-300">
                                {formatCompactTokens(mTok)} <span className="text-[10px] font-normal text-slate-400">mes</span>
                              </p>
                              <p className="text-[10px] text-slate-400 font-mono">
                                Total: {formatCompactTokens(tTok)} · ~${mCost.toFixed(3)}
                              </p>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Miembros */}
                      <td className="py-3.5 px-4 text-center font-semibold text-slate-200">
                        {t.memberCount}
                      </td>

                      {/* Conversaciones */}
                      <td className="py-3.5 px-4 text-center font-semibold text-amber-300">
                        {t.conversationCount}
                      </td>

                      {/* Estado */}
                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(t)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                            t.isActive
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20"
                              : "bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20"
                          }`}
                          title={t.isActive ? "Clic para suspender cliente" : "Clic para activar cliente"}
                        >
                          {t.isActive ? (
                            <>
                              <PlayCircle className="size-3" />
                              <span>Activo</span>
                            </>
                          ) : (
                            <>
                              <PauseCircle className="size-3" />
                              <span>Suspendido</span>
                            </>
                          )}
                        </button>
                      </td>

                      {/* Acceso Soporte */}
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenClientCRM(t)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 px-3 py-1.5 text-xs font-bold text-primary transition active:scale-95 cursor-pointer shadow-sm"
                          title="Entrar a este tenant para ver sus chats y configuración"
                        >
                          <span>Abrir CRM</span>
                          <ExternalLink className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL PARA REGISTRAR NUEVA EMPRESA */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setShowCreateModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-line bg-panel p-6 shadow-2xl relative space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2.5">
                <div className="grid size-9 place-items-center rounded-lg bg-primary/15 text-primary border border-primary/30">
                  <Building2 className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Registrar Nueva Empresa / Tenant</h3>
                  <p className="text-xs text-slate-400">
                    Crea la organización y asigna las credenciales del cliente
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Cerrar modal"
                className="size-8 rounded-lg border border-line bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTenant} className="space-y-4">
              {/* Información de la Organización */}
              <div className="space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-signal">
                  1. Datos de la Organización
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Nombre de la Empresa *
                    </label>
                    <input
                      type="text"
                      required
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="Ej: Distribuidora Los Andes, C.A."
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Identificador Slug (Opcional)
                    </label>
                    <input
                      type="text"
                      value={formSlug}
                      onChange={(e) => setFormSlug(e.target.value)}
                      placeholder="los-andes"
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Dueño / Cliente */}
              <div className="space-y-3 pt-2 border-t border-line">
                <p className="text-xs font-bold uppercase tracking-wider text-signal">
                  2. Acceso del Propietario (Cliente)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Correo Electrónico *
                    </label>
                    <input
                      type="email"
                      value={formOwnerEmail}
                      onChange={(e) => setFormOwnerEmail(e.target.value)}
                      placeholder="dueño@empresa.com"
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Nombre del Dueño
                    </label>
                    <input
                      type="text"
                      value={formOwnerName}
                      onChange={(e) => setFormOwnerName(e.target.value)}
                      placeholder="Ej: Carlos Silva"
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Contraseña Inicial (Opcional)
                    </label>
                    <input
                      type="text"
                      value={formInitialPassword}
                      onChange={(e) => setFormInitialPassword(e.target.value)}
                      placeholder="Dejar en blanco para autogenerar contraseña segura"
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Canal de WhatsApp */}
              <div className="space-y-3 pt-2 border-t border-line">
                <p className="text-xs font-semibold uppercase tracking-wider text-signal">
                  3. Canal de WhatsApp Business (Opcional)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Meta Phone Number ID
                    </label>
                    <input
                      type="text"
                      value={formPhoneId}
                      onChange={(e) => setFormPhoneId(e.target.value)}
                      placeholder="Ej: 1304775179385550"
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      System User Access Token
                    </label>
                    <input
                      type="password"
                      value={formAccessToken}
                      onChange={(e) => setFormAccessToken(e.target.value)}
                      placeholder="EAAZ..."
                      className="w-full rounded-xl border border-line bg-ink px-3.5 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-primary transition font-mono"
                    />
                  </div>
                </div>
              </div>

              {createError && (
                <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl p-2.5">
                  {createError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-line">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating || !formName.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-signal text-ink hover:bg-emerald-300 transition disabled:opacity-40 cursor-pointer shadow-glow"
                >
                  {creating ? "Registrando..." : "Crear Organización"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Editar Plan y Cuota SaaS */}
      {planModalTenant && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="text-sm font-semibold text-on-surface">Plan y cuota mensual</h3>
                <p className="text-xs text-on-surface-variant">{planModalTenant.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setPlanModalTenant(null)}
                aria-label="Cerrar"
                className="size-8 rounded-lg border border-line bg-surface-container flex items-center justify-center text-on-surface-variant hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSavePlan} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-on-surface-variant block">Plan</label>
                <select
                  value={editPlanTier}
                  onChange={(e) => {
                    const tier = e.target.value as PlanTier;
                    setEditPlanTier(tier);
                    setEditAiLimit(String(PLAN_DEFAULTS[tier].defaultAiLimit));
                  }}
                  className="w-full h-9 rounded-[10px] border border-line bg-background px-3 text-xs text-on-surface outline-none focus:border-primary"
                >
                  <option value="starter">Starter (1,500 respuestas IA/mes)</option>
                  <option value="pro">Pro (5,000 respuestas IA/mes)</option>
                  <option value="enterprise">Enterprise (20,000 respuestas IA/mes)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-on-surface-variant block">
                  Límite mensual de respuestas IA
                </label>
                <input
                  type="number"
                  min={0}
                  value={editAiLimit}
                  onChange={(e) => setEditAiLimit(e.target.value)}
                  className="w-full h-9 rounded-[10px] border border-line bg-background px-3 text-xs text-on-surface outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-on-surface-variant block">
                  Fecha de vencimiento de suscripción (opcional)
                </label>
                <input
                  type="date"
                  value={editSubDate}
                  onChange={(e) => setEditSubDate(e.target.value)}
                  className="w-full h-9 rounded-[10px] border border-line bg-background px-3 text-xs text-on-surface outline-none focus:border-primary"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPlanModalTenant(null)}
                  className="h-9 px-3.5 rounded-[10px] border border-line text-xs text-on-surface-variant hover:text-on-surface"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="h-9 px-4 rounded-[10px] bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold disabled:opacity-50"
                >
                  {savingPlan ? "Guardando..." : "Guardar plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

