"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bot,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Contact,
  Database,
  MessageSquare,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
  X,
  Zap,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/context/AuthContext";
import { OnboardingChecklist } from "@/components/OnboardingChecklist";

interface ConversationRow {
  id: string;
  name: string;
  phone: string;
  initials: string;
  avatarColor: "primary" | "secondary" | "tertiary" | "outline";
  lastMessage: string;
  status: "ai_active" | "waiting_agent" | "human_takeover" | "resolved";
  date: string;
  time: string;
}

// Datos de demostración de alta fidelidad que coinciden con la captura de referencia
const INITIAL_DEMO_CONVERSATIONS: ConversationRow[] = [
  {
    id: "demo-1",
    name: "Ing Jesús Pichardo",
    phone: "+584124811691",
    initials: "IN",
    avatarColor: "primary",
    lastMessage: "Hola",
    status: "ai_active",
    date: "Hoy",
    time: "00:28",
  },
  {
    id: "demo-2",
    name: "Mario Gonzalez",
    phone: "+584145614391",
    initials: "MA",
    avatarColor: "secondary",
    lastMessage: "¡Saludos! Un gusto saludarte de nuevo.",
    status: "ai_active",
    date: "19 oct",
    time: "19 oct",
  },
  {
    id: "demo-3",
    name: "José Colmenarez",
    phone: "+555195098805",
    initials: "JO",
    avatarColor: "tertiary",
    lastMessage: "¡Hola! Muy buenos días. Bienvenido a Deplo...",
    status: "ai_active",
    date: "18 oct",
    time: "18 oct",
  },
  {
    id: "demo-4",
    name: "Jesús Rivero",
    phone: "+584145414202",
    initials: "JE",
    avatarColor: "primary",
    lastMessage: "¡Hola! Para crear una 'Card' en Kotlin...",
    status: "ai_active",
    date: "18 oct",
    time: "18 oct",
  },
  {
    id: "demo-5",
    name: "Caos Mel",
    phone: "+584125590265",
    initials: "CA",
    avatarColor: "tertiary",
    lastMessage: "Lamento el inconveniente con la activación...",
    status: "ai_active",
    date: "17 oct",
    time: "17 oct",
  },
  {
    id: "demo-6",
    name: "Cliente Demo",
    phone: "+584245883315",
    initials: "CD",
    avatarColor: "secondary",
    lastMessage: "El huesazo",
    status: "ai_active",
    date: "16 oct",
    time: "16 oct",
  },
  {
    id: "demo-7",
    name: "Carlos Mendoza",
    phone: "+1234567890",
    initials: "CM",
    avatarColor: "outline",
    lastMessage: "Hola, es una prueba",
    status: "ai_active",
    date: "13 oct",
    time: "13 oct",
  },
];

const isSupabaseMisconfigured =
  !process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
  !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.includes("placeholder");

export default function DashboardPage() {
  const { activeTenant } = useAuth();
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [totalContacts, setTotalContacts] = useState<number>(0);
  const [conversionStats, setConversionStats] = useState({
    wonLeads: 0,
    hotLeads: 0,
    apptConfirmed: 0,
    apptCancelled: 0,
    apptTotal: 0,
    botRepliesMonth: 0,
    humanRepliesMonth: 0,
  });
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<"all" | "ai" | "waiting">("all");
  const [autoSync, setAutoSync] = useState(true);
  const [lastSyncSeconds, setLastSyncSeconds] = useState(14);

  const colors: ("primary" | "secondary" | "tertiary" | "outline")[] = [
    "primary",
    "secondary",
    "tertiary",
    "outline",
  ];

  // Contador de segundos para el badge "hace Xs"
  useEffect(() => {
    const timer = setInterval(() => {
      setLastSyncSeconds((prev) => (prev >= 60 ? 1 : prev + 1));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const loadData = useCallback(async () => {
    if (isSupabaseMisconfigured || !activeTenant?.id) {
      setConversations([]);
      setTotalContacts(0);
      return;
    }
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from("conversations")
        .select("*, contacts(*)")
        .eq("tenant_id", activeTenant.id)
        .order("last_message_at", { ascending: false })
        .limit(50);

      if (!error && Array.isArray(data)) {
        const mapped: ConversationRow[] = data.map((c: any, index: number) => {
          const name = c.contacts?.name || c.contacts?.phone || "Cliente WhatsApp";
          const phone = c.contacts?.phone || "";
          const dateObj = new Date(c.last_message_at || Date.now());

          return {
            id: c.id,
            name,
            phone,
            initials: name.slice(0, 2).toUpperCase(),
            avatarColor: colors[index % colors.length],
            lastMessage: c.last_message_preview || "Sin mensajes recientes",
            status: c.status || "ai_active",
            date: dateObj.toLocaleDateString("es-ES", {
              day: "2-digit",
              month: "short",
            }),
            time: dateObj.toLocaleTimeString("es-ES", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            }),
          };
        });
        setConversations(mapped);
        setLastSyncSeconds(0);
      }

      const startOfMonthIso = new Date(
        Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1, 0, 0, 0)
      ).toISOString();

      const [
        { count: contactsCount },
        { count: wonCount },
        { count: hotCount },
        { count: apptConfirmedCount },
        { count: apptCancelledCount },
        { count: apptTotalCount },
        { count: botMonthCount },
        { count: humanMonthCount },
      ] = await Promise.all([
        supabase
          .from("contacts")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id),
        supabase
          .from("contact_tags")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id)
          .eq("tag_id", "won"),
        supabase
          .from("contact_tags")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id)
          .eq("tag_id", "hot"),
        supabase
          .from("tenant_appointments")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id)
          .in("status", ["confirmed", "completed"]),
        supabase
          .from("tenant_appointments")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id)
          .eq("status", "cancelled"),
        supabase
          .from("tenant_appointments")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id),
        supabase
          .from("messages")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id)
          .eq("sender", "bot")
          .gte("created_at", startOfMonthIso),
        supabase
          .from("messages")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", activeTenant.id)
          .eq("sender", "agent")
          .gte("created_at", startOfMonthIso),
      ]);

      setTotalContacts(contactsCount ?? 0);
      setConversionStats({
        wonLeads: wonCount ?? 0,
        hotLeads: hotCount ?? 0,
        apptConfirmed: apptConfirmedCount ?? 0,
        apptCancelled: apptCancelledCount ?? 0,
        apptTotal: apptTotalCount ?? 0,
        botRepliesMonth: botMonthCount ?? 0,
        humanRepliesMonth: humanMonthCount ?? 0,
      });
    } catch (err) {
      console.warn("Error cargando métricas del tenant:", err);
    } finally {
      setLoading(false);
    }
  }, [activeTenant?.id]);

  useEffect(() => {
    if (!isSupabaseMisconfigured && activeTenant?.id) {
      loadData();
    }
  }, [loadData, activeTenant?.id]);

  // Suscripción Realtime aislada estrictamente por tenant
  useEffect(() => {
    if (isSupabaseMisconfigured || !autoSync || !activeTenant?.id) return;

    const channelName = `dashboard-realtime-${activeTenant.id}`;
    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversations",
          filter: `tenant_id=eq.${activeTenant.id}`,
        },
        () => loadData()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadData, autoSync, activeTenant?.id]);

  // Filtrado reactivo de conversaciones
  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q);

      let matchesFilter = true;
      if (activeFilter === "ai") matchesFilter = c.status === "ai_active";
      if (activeFilter === "waiting") matchesFilter = c.status === "waiting_agent";

      return matchesSearch && matchesFilter;
    });
  }, [conversations, searchQuery, activeFilter]);

  // Métricas calculadas
  const totalConvs = conversations.length;
  const aiCount = conversations.filter((c) => c.status === "ai_active").length;
  const waitingCount = conversations.filter((c) => c.status === "waiting_agent").length;
  const aiPercentage = totalConvs > 0 ? Math.round((aiCount / totalConvs) * 100) : 100;

  return (
    <div className="flex flex-col w-full p-4 sm:p-6 lg:px-8 space-y-5">
      {/* 1. Sub-header / Pill Badge Row */}
      <div className="flex items-center justify-between text-xs">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-panel border border-line">
          <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
          <span className="text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
            Datos en vivo
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-xs text-on-surface-variant">
          <RefreshCw className="w-3.5 h-3.5 text-outline" />
          <span>hace {lastSyncSeconds}s</span>
        </div>
      </div>

      {/* 2. Título & Subtítulo */}
      <div className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-semibold text-on-surface tracking-tight">
          Dashboard de Operaciones
        </h1>
        <p className="text-sm text-on-surface-variant">
          Supervisión en tiempo real de conversaciones, atención automática y equipo.
        </p>
      </div>

      {/* 3. Botones de Acción Primarios */}
      <div className="flex items-center gap-3 pt-0.5">
        <Link
          href="/chat"
          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] bg-primary text-on-primary hover:bg-primary-container font-semibold text-xs sm:text-sm transition-colors"
        >
          <MessageSquare className="w-4 h-4" />
          <span>Bandeja en Vivo</span>
          <ArrowRight className="w-4 h-4" />
        </Link>

        {/* Auto-sync Toggle Switch */}
        <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-[10px] bg-panel border border-line text-xs font-medium text-on-surface-variant">
          <span>Auto-sync</span>
          <button
            type="button"
            onClick={() => setAutoSync(!autoSync)}
            aria-label="Toggle Auto-sync"
            className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer ${autoSync ? "bg-primary justify-end" : "bg-surface-container-highest justify-start"
              }`}
          >
            <span
              className={`w-4 h-4 rounded-full shadow-sm transform transition-transform ${autoSync ? "bg-on-primary" : "bg-panel"
                }`}
            />
          </button>
        </div>
      </div>

      {/* Checklist de Onboarding (solo visible mientras falten pasos iniciales) */}
      <OnboardingChecklist />

      {/* 4. Grid de 4 Métricas (2x2 en mobile, 4 columnas en desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Card 1: ACTIVAS */}
        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between group hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              Activas
            </span>
            <MessageSquare className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">{totalConvs}</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/25">
              En curso
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">Conversaciones abiertas</div>
        </div>

        {/* Card 2: POR IA */}
        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between group hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              Atendidas por IA
            </span>
            <Bot className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">{aiCount}</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/25">
              {aiPercentage}% IA
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">Respuestas automáticas</div>
        </div>

        {/* Card 3: ESPERA */}
        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between group hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              En espera
            </span>
            <Clock className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">{waitingCount}</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/25">
              {waitingCount === 0 ? "Óptimo" : "Atender"}
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">Solicitudes de asesor</div>
        </div>

        {/* Card 4: CONTACTOS */}
        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between group hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              Contactos
            </span>
            <Contact className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">{totalContacts}</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/25">
              Activos
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">Base de clientes</div>
        </div>
      </div>

      {/* 4.5 Métricas de Conversión y Efectividad */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              Conversión de Leads
            </span>
            <TrendingUp className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">
              {totalContacts > 0
                ? `${Math.round((conversionStats.wonLeads / totalContacts) * 100)}%`
                : "0%"}
            </span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
              {conversionStats.wonLeads} ganados
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">
            {conversionStats.hotLeads} leads calientes en seguimiento
          </div>
        </div>

        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              Efectividad de Agenda
            </span>
            <CalendarCheck2 className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">
              {conversionStats.apptTotal > 0
                ? `${Math.round((conversionStats.apptConfirmed / conversionStats.apptTotal) * 100)}%`
                : "—"}
            </span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/25">
              {conversionStats.apptConfirmed} confirmadas
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">
            {conversionStats.apptCancelled} canceladas de {conversionStats.apptTotal} citas totales
          </div>
        </div>

        <div className="bg-panel rounded-xl p-4 border border-line flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-on-surface-variant">
              Automatización IA (Mes)
            </span>
            <Bot className="w-4 h-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-on-surface tracking-tight">
              {conversionStats.botRepliesMonth + conversionStats.humanRepliesMonth > 0
                ? `${Math.round(
                    (conversionStats.botRepliesMonth /
                      (conversionStats.botRepliesMonth + conversionStats.humanRepliesMonth)) *
                      100
                  )}%`
                : "—"}
            </span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/25">
              {conversionStats.botRepliesMonth} bot
            </span>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">
            {conversionStats.humanRepliesMonth} respuestas manuales de asesores este mes
          </div>
        </div>
      </div>

      {/* 5. Live Status Strip */}
      <div className="bg-panel border border-line rounded-xl px-4 py-2.5 flex items-center justify-between text-xs text-on-surface-variant">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
          <span>
            Cola de espera: <span className="font-medium text-on-surface">{waitingCount} pendiente{waitingCount === 1 ? "" : "s"}</span>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
          <span>
            Disponibilidad: <span className="font-medium text-on-surface">Operativo</span>
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Zap className="w-3.5 h-3.5 text-primary" />
          <span className="font-medium text-primary">Tiempo real</span>
        </div>
      </div>

      {/* 6. Card de Conversaciones */}
      <div className="bg-panel rounded-xl border border-line p-4 sm:p-5 space-y-4">
        {/* Header de Conversaciones */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-on-surface tracking-tight">Conversaciones</h2>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/20">
              Sincronizado
            </span>
          </div>

          <button
            onClick={() => loadData()}
            className="w-8 h-8 rounded-[10px] bg-surface-container border border-line flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:border-primary/40 transition-colors"
            title="Refrescar datos"
            type="button"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {/* Buscador */}
        <div className="relative w-full">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-outline pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por contacto o mensaje..."
            className="w-full pl-9 pr-8 py-2 bg-surface-container rounded-[10px] text-on-surface placeholder:text-outline text-xs border border-line focus:outline-none focus:border-primary/50 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Limpiar búsqueda"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-outline hover:text-on-surface transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Chips de Filtros (Todos, IA Activa, Pendientes) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => setActiveFilter("all")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${activeFilter === "all"
              ? "bg-primary text-on-primary shadow-sm"
              : "bg-surface-container text-slate-300 border border-line hover:border-primary/30"
              }`}
          >
            Todos ({totalConvs})
          </button>

          <button
            onClick={() => setActiveFilter("ai")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${activeFilter === "ai"
              ? "bg-primary text-on-primary shadow-sm"
              : "bg-surface-container text-slate-300 border border-line hover:border-primary/30"
              }`}
          >
            IA Activa ({aiCount})
          </button>

          <button
            onClick={() => setActiveFilter("waiting")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${activeFilter === "waiting"
              ? "bg-primary text-on-primary shadow-sm"
              : "bg-surface-container text-slate-300 border border-line hover:border-primary/30"
              }`}
          >
            Pendientes ({waitingCount})
          </button>
        </div>

        {/* Lista de Conversaciones (Adaptable para Mobile y Desktop) */}
        <div className="divide-y divide-line/60">
          {filteredConversations.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs">
              No se encontraron conversaciones con ese filtro
            </div>
          ) : (
            filteredConversations.map((c) => (
              <Link
                key={c.id}
                href={`/chat?id=${c.id}`}
                className="flex items-center gap-3 py-3 px-1 rounded-xl hover:bg-surface-container/60 transition group"
              >
                {/* Cuadrado Avatar con Iniciales */}
                <div
                  className={`size-10 rounded-xl bg-surface-container border border-line flex items-center justify-center text-xs font-black shrink-0 ${c.avatarColor === "primary"
                    ? "text-primary border-primary/25"
                    : c.avatarColor === "secondary"
                      ? "text-emerald-400 border-emerald-400/25"
                      : c.avatarColor === "tertiary"
                        ? "text-amber-400 border-amber-400/25"
                        : "text-slate-300"
                    }`}
                >
                  {c.initials}
                </div>

                {/* Contenido del Chat */}
                <div className="flex-1 min-w-0">
                  {/* Fila 1: Nombre y Fecha/Hora */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-bold text-white truncate group-hover:text-primary transition">
                      {c.name}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0 font-medium">
                      {c.time || c.date}
                    </span>
                  </div>

                  {/* Fila 2: Vista previa del mensaje */}
                  <p className="text-xs text-slate-400 truncate mt-0.5">
                    {c.lastMessage}
                  </p>

                  {/* Fila 3: Estado Atendido por IA y Teléfono */}
                  <div className="flex items-center justify-between mt-1 text-[11px]">
                    <div className="flex items-center gap-1.5 text-primary font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary"></span>
                      <span>Atendido por IA</span>
                    </div>
                    <span className="text-slate-500 font-mono text-[10px]">
                      {c.phone}
                    </span>
                  </div>
                </div>
              </Link>
            ))
          )}
        </div>

        {/* Footer de Conversaciones */}
        <div className="pt-2 flex items-center justify-center gap-1.5 text-xs text-on-surface-variant border-t border-line/60">
          <span>{filteredConversations.length} de {totalConvs} conversaciones activas sincronizadas</span>
          <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
        </div>
      </div>

      {/* 7. Grid inferior de 2 columnas en desktop: Distribución + Estado del Sistema */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card: Distribución de Carga */}
        <div className="bg-panel rounded-xl border border-line p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-semibold text-on-surface">Distribución de atención</h3>
            </div>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/20">
              {aiPercentage}% IA
            </span>
          </div>

          {/* Barra de progreso */}
          <div className="h-2 w-full bg-surface-container rounded-full overflow-hidden border border-line/60">
            <div
              className="h-full bg-primary transition-all duration-500 rounded-full"
              style={{ width: `${aiPercentage}%` }}
            />
          </div>

          {/* Métricas secundarias */}
          <div className="flex items-center justify-between text-xs text-on-surface-variant pt-0.5">
            <span>Atención automática: <strong className="text-on-surface">{aiCount}</strong></span>
            <span>Atención humana: <strong className="text-on-surface">{waitingCount}</strong></span>
          </div>

          {/* Grid de 2 Métricas */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="bg-surface-container rounded-xl p-3 border border-line/60">
              <span className="text-xs text-on-surface-variant block">Automatización</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-lg font-semibold text-primary">{aiPercentage}%</span>
                <span className="text-[11px] text-outline">del flujo</span>
              </div>
            </div>

            <div className="bg-surface-container rounded-xl p-3 border border-line/60">
              <span className="text-xs text-on-surface-variant block">Estado de atención</span>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-lg font-semibold text-primary">Activo</span>
                <CheckCircle2 className="w-4 h-4 text-primary" />
              </div>
            </div>
          </div>
        </div>

        {/* Card: Estado del Sistema */}
        <div className="bg-panel rounded-xl border border-line p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-semibold text-on-surface">Estado del sistema</h3>
            </div>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/20 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
              Todo operativo
            </span>
          </div>

          {/* Servicios */}
          <div className="space-y-2 pt-1">
            <div className="bg-surface-container rounded-xl p-3 border border-line/60 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="size-8 rounded-lg bg-panel border border-line flex items-center justify-center text-primary">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-on-surface">Canal de WhatsApp</h4>
                  <p className="text-[11px] text-on-surface-variant">Mensajería bidireccional</p>
                </div>
              </div>
              <span className="text-xs font-medium text-primary">Conectado</span>
            </div>

            <div className="bg-surface-container rounded-xl p-3 border border-line/60 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="size-8 rounded-lg bg-panel border border-line flex items-center justify-center text-primary">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-on-surface">Sincronización de datos</h4>
                  <p className="text-[11px] text-on-surface-variant">Actualizaciones en tiempo real</p>
                </div>
              </div>
              <span className="text-xs font-medium text-primary">Activa</span>
            </div>

            <div className="bg-surface-container rounded-xl p-3 border border-line/60 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="size-8 rounded-lg bg-panel border border-line flex items-center justify-center text-primary">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-on-surface">Asistente inteligente</h4>
                  <p className="text-[11px] text-on-surface-variant">Respuestas automáticas y agenda</p>
                </div>
              </div>
              <span className="text-xs font-medium text-primary">Operativo</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
