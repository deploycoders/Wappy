"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CalendarDays,
  Download,
  List,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { tenantRequestHeaders } from "@/lib/tenantClient";
import { exportRowsToXlsx } from "@/lib/exportExcel";
import {
  AppointmentItem,
  AppointmentSegment,
  AvailableSlot,
  CalendarSettingsForm,
  DEFAULT_HOURS,
  DateFilterValue,
  ViewMode,
  getLocalDateKey,
} from "@/components/citas/types";
import { AppointmentMetrics } from "@/components/citas/AppointmentMetrics";
import { AppointmentListRow } from "@/components/citas/AppointmentListRow";
import { AppointmentCalendarView } from "@/components/citas/AppointmentCalendarView";
import { NewAppointmentModal } from "@/components/citas/NewAppointmentModal";
import { ConfirmCancelModal } from "@/components/citas/ConfirmCancelModal";
import { CalendarSettingsDrawer } from "@/components/citas/CalendarSettingsDrawer";

export default function CitasPage() {
  const { activeTenant } = useAuth();

  // Datos principales
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [googleSynced, setGoogleSynced] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filtros y vista
  const [segment, setSegment] = useState<AppointmentSegment>("upcoming");
  const [dateFilter, setDateFilter] = useState<DateFilterValue>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("list");

  // Estados de interacción
  const [busyAppointmentId, setBusyAppointmentId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AppointmentItem | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [showNewModal, setShowNewModal] = useState(false);
  const [modalInitialDate, setModalInitialDate] = useState("");
  const [modalInitialTime, setModalInitialTime] = useState("");
  const [creatingAppt, setCreatingAppt] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Configuración Google Calendar & Horarios (Drawer)
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [settings, setSettings] = useState<CalendarSettingsForm>({
    is_enabled: true,
    google_calendar_id: "",
    service_account_json: "",
    hasServiceAccount: false,
    serviceAccountEmail: null,
    timezone: "America/Caracas",
    slot_duration_minutes: 45,
    buffer_minutes: 0,
    business_hours: DEFAULT_HOURS,
    specialist_name: "Especialista",
    location_address: "",
    location_maps_url: "",
    create_meet_link: false,
    daily_report_phone: "",
    daily_report_hour: 8,
    reminder_hours_before: 24,
    reminder_template_name: "recordatorio_cita",
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Refresco silencioso (solo citas y huecos libres)
  const refreshAppointmentsSilently = useCallback(async () => {
    if (!activeTenant?.id) return;
    try {
      const headers = await tenantRequestHeaders(activeTenant.id);
      const res = await fetch("/api/appointments?days=7", { headers, cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setAppointments(data.appointments || []);
        setSlots(data.availableSlots || []);
        setGoogleSynced(Boolean(data.googleSynced));
        setLoadError(null);
      }
    } catch {
      // Ignorar fallos transitorios en refresco de fondo
    }
  }, [activeTenant?.id]);

  // Carga completa inicial
  const loadAll = useCallback(
    async (isManualRefresh = false) => {
      if (!activeTenant?.id) return;
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const headers = await tenantRequestHeaders(activeTenant.id);
        const [apptRes, setRes] = await Promise.all([
          fetch("/api/appointments?days=7", { headers, cache: "no-store" }),
          fetch("/api/appointments/settings", { headers, cache: "no-store" }),
        ]);

        const apptData = await apptRes.json().catch(() => ({}));
        if (!apptRes.ok) {
          setLoadError(apptData.error || "No se pudieron cargar las citas.");
        } else if (apptData.success) {
          setAppointments(apptData.appointments || []);
          setSlots(apptData.availableSlots || []);
          setGoogleSynced(Boolean(apptData.googleSynced));
        }

        const setData = await setRes.json().catch(() => ({}));
        if (setRes.ok && setData.success && setData.settings) {
          const s = setData.settings;
          setSettings({
            is_enabled: s.is_enabled ?? true,
            google_calendar_id: s.google_calendar_id || "",
            service_account_json: "",
            hasServiceAccount: Boolean(s.hasServiceAccount),
            serviceAccountEmail: s.serviceAccountEmail || null,
            timezone: s.timezone || "America/Caracas",
            slot_duration_minutes: s.slot_duration_minutes || 45,
            buffer_minutes: s.buffer_minutes || 0,
            business_hours: { ...DEFAULT_HOURS, ...(s.business_hours || {}) },
            specialist_name: s.specialist_name || "Especialista",
            location_address: s.location_address || "",
            location_maps_url: s.location_maps_url || "",
            create_meet_link: Boolean(s.create_meet_link),
            daily_report_phone: s.daily_report_phone || "",
            daily_report_hour: s.daily_report_hour ?? 8,
            reminder_hours_before: s.reminder_hours_before ?? 24,
            reminder_template_name: s.reminder_template_name || "recordatorio_cita",
          });
        }
      } catch (err: any) {
        setLoadError(err?.message || "Error de conexión al consultar la agenda.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeTenant?.id]
  );

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  // Suscripción en tiempo real + refresco silencioso cada 8s + foco de pestaña
  useEffect(() => {
    if (!activeTenant?.id) return;

    const channel = supabase
      .channel(`citas-realtime-${activeTenant.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tenant_appointments",
          filter: `tenant_id=eq.${activeTenant.id}`,
        },
        () => {
          refreshAppointmentsSilently();
        }
      )
      .subscribe();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshAppointmentsSilently();
      }
    }, 8000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        refreshAppointmentsSilently();
      }
    };
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      supabase.removeChannel(channel);
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [activeTenant?.id, refreshAppointmentsSilently]);

  // Métricas compactas (Fila 1)
  const metrics = useMemo(() => {
    const nowMs = Date.now();
    const activeUpcoming = appointments.filter(
      (a) =>
        ["scheduled", "confirmed", "rescheduled"].includes(a.status) &&
        new Date(a.end_at).getTime() >= nowMs
    );
    const pendingConfirm = activeUpcoming.filter(
      (a) => a.status === "scheduled" || a.status === "rescheduled"
    );
    return {
      upcomingCount: activeUpcoming.length,
      pendingCount: pendingConfirm.length,
      weeklySlotsCount: slots.length,
    };
  }, [appointments, slots]);

  // Contadores por segmento
  const segmentCounts = useMemo(() => {
    const nowMs = Date.now();
    return {
      upcoming: appointments.filter(
        (a) =>
          ["scheduled", "confirmed", "rescheduled"].includes(a.status) &&
          new Date(a.end_at).getTime() >= nowMs
      ).length,
      pending: appointments.filter(
        (a) =>
          (a.status === "scheduled" || a.status === "rescheduled") &&
          new Date(a.end_at).getTime() >= nowMs
      ).length,
      completed: appointments.filter((a) => a.status === "completed").length,
      cancelled: appointments.filter((a) => a.status === "cancelled").length,
    };
  }, [appointments]);

  // Lista filtrada por segmento + rango de fecha + búsqueda
  const filteredAppointments = useMemo(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const todayKey = getLocalDateKey(now, settings.timezone);
    const weekLimitMs = nowMs + 7 * 24 * 60 * 60 * 1000;
    const monthLimitMs = nowMs + 31 * 24 * 60 * 60 * 1000;
    const q = searchQuery.trim().toLowerCase();

    return appointments.filter((appt) => {
      const startMs = new Date(appt.start_at).getTime();
      const endMs = new Date(appt.end_at).getTime();

      // 1. Segmento
      if (segment === "upcoming") {
        if (!["scheduled", "confirmed", "rescheduled"].includes(appt.status) || endMs < nowMs) {
          return false;
        }
      } else if (segment === "pending") {
        if (!["scheduled", "rescheduled"].includes(appt.status) || endMs < nowMs) {
          return false;
        }
      } else if (segment === "completed") {
        if (appt.status !== "completed") return false;
      } else if (segment === "cancelled") {
        if (appt.status !== "cancelled") return false;
      }

      // 2. Filtro de fecha
      if (dateFilter === "today") {
        const apptKey = getLocalDateKey(appt.start_at, appt.timezone || settings.timezone);
        if (apptKey !== todayKey) return false;
      } else if (dateFilter === "week") {
        if (startMs < nowMs - 24 * 60 * 60 * 1000 || startMs > weekLimitMs) return false;
      } else if (dateFilter === "month") {
        if (startMs < nowMs - 24 * 60 * 60 * 1000 || startMs > monthLimitMs) return false;
      }

      // 3. Búsqueda por nombre, teléfono o motivo
      if (q) {
        const matchName = appt.patient_name.toLowerCase().includes(q);
        const matchPhone = appt.patient_phone.toLowerCase().includes(q);
        const matchReason = (appt.reason || appt.title || "").toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchReason) return false;
      }

      return true;
    });
  }, [appointments, segment, dateFilter, searchQuery, settings.timezone]);

  // Acciones sobre citas
  const handleStatusChange = async (id: string, status: "confirmed" | "completed" | "cancelled") => {
    setBusyAppointmentId(id);
    try {
      const headers = await tenantRequestHeaders(activeTenant?.id);
      const res = await fetch("/api/appointments", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ id, status }),
      });
      if (res.ok) {
        await refreshAppointmentsSilently();
      }
    } catch (err) {
      console.error("Error actualizando estado de cita:", err);
    } finally {
      setBusyAppointmentId(null);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    await handleStatusChange(cancelTarget.id, "cancelled");
    setCancelling(false);
    setCancelTarget(null);
  };

  const handleCreateAppointment = async (payload: {
    patientName: string;
    patientPhone: string;
    reason: string;
    date: string;
    time: string;
    isUrgent: boolean;
  }) => {
    setCreatingAppt(true);
    setCreateError(null);
    try {
      const headers = await tenantRequestHeaders(activeTenant?.id);
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error || "El horario seleccionado no está disponible.");
        throw new Error(data.error || "Error al agendar");
      } else {
        setShowNewModal(false);
        await refreshAppointmentsSilently();
      }
    } finally {
      setCreatingAppt(false);
    }
  };

  const openNewAppointmentModal = (slot?: AvailableSlot) => {
    setModalInitialDate(slot?.date || slots[0]?.date || "");
    setModalInitialTime(slot?.time || slots[0]?.time || "");
    setCreateError(null);
    setShowNewModal(true);
  };

  // Guardar y probar Google Calendar
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsError(null);
    setSettingsSaved(false);
    try {
      const headers = await tenantRequestHeaders(activeTenant?.id);
      const res = await fetch("/api/appointments/settings", {
        method: "PUT",
        headers,
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok) {
        setSettingsError(data.error || "No se pudo guardar la configuración.");
      } else {
        setSettingsSaved(true);
        setSettings((prev) => ({
          ...prev,
          service_account_json: "",
          hasServiceAccount: Boolean(data.settings?.hasServiceAccount),
          serviceAccountEmail: data.settings?.serviceAccountEmail || null,
        }));
        setTimeout(() => setSettingsSaved(false), 2500);
        await refreshAppointmentsSilently();
      }
    } catch (err: any) {
      setSettingsError(err?.message || "Error de conexión.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestGoogle = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const headers = await tenantRequestHeaders(activeTenant?.id);
      const res = await fetch("/api/appointments/settings", {
        method: "POST",
        headers,
        body: JSON.stringify({
          google_calendar_id: settings.google_calendar_id,
          service_account_json: settings.service_account_json || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setTestResult({
          ok: true,
          msg: `Conectado a "${data.summary}" (${data.timeZone || settings.timezone})`,
        });
      } else {
        setTestResult({ ok: false, msg: data.error || "No se pudo conectar con Google Calendar." });
      }
    } catch (err: any) {
      setTestResult({ ok: false, msg: err?.message || "Error de red probando conexión." });
    } finally {
      setTestingConn(false);
    }
  };

  const segments: Array<{ id: AppointmentSegment; label: string; count: number }> = [
    { id: "upcoming", label: "Próximas", count: segmentCounts.upcoming },
    { id: "pending", label: "Pendientes", count: segmentCounts.pending },
    { id: "completed", label: "Completadas", count: segmentCounts.completed },
    { id: "cancelled", label: "Canceladas", count: segmentCounts.cancelled },
  ];

  const hasActiveFilters = searchQuery.trim().length > 0 || dateFilter !== "all";

  return (
    <div className="min-h-screen bg-background text-on-surface px-4 py-6 sm:px-6 lg:px-8">
      <div className="w-full space-y-6">
        {/* Encabezado de página */}
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-on-surface">
                Agenda y citas
              </h1>

              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                  googleSynced
                    ? "bg-primary/10 text-primary border-primary/25 hover:bg-primary/15"
                    : "bg-surface-container text-on-surface-variant border-surface-container-highest hover:text-on-surface"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    googleSynced ? "bg-primary" : "bg-[#71717A]"
                  }`}
                />
                <span>
                  {googleSynced ? "Google Calendar conectado" : "Google Calendar sin conectar"}
                </span>
              </button>
            </div>

            <p className="text-xs sm:text-sm text-on-surface-variant">
              Gestiona disponibilidad, confirmaciones y sincronización con Google Calendar.
            </p>
          </div>

          {/* Acciones del encabezado */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                await exportRowsToXlsx({
                  fileName: `Citas_Wappy_${new Date().toISOString().slice(0, 10)}.xlsx`,
                  sheetName: "Citas",
                  headers: ["Cliente", "Teléfono", "Inicio", "Fin", "Motivo", "Estado", "Notas"],
                  rows: filteredAppointments.map((a) => [
                    a.patient_name,
                    a.patient_phone,
                    new Date(a.start_at).toLocaleString("es-ES"),
                    new Date(a.end_at).toLocaleString("es-ES"),
                    a.reason || "",
                    a.status,
                    a.notes || "",
                  ]),
                });
              }}
              disabled={filteredAppointments.length === 0}
              title="Exportar citas visibles a Excel (.xlsx)"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-surface-container-highest bg-panel hover:bg-surface-container text-on-surface text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-primary" />
              <span className="hidden sm:inline">Excel</span>
            </button>

            <button
              type="button"
              onClick={() => loadAll(true)}
              disabled={refreshing}
              title="Actualizar agenda"
              aria-label="Actualizar agenda"
              className="size-9 rounded-[10px] border border-surface-container-highest bg-panel hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center transition-colors disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => setShowSettingsDrawer(true)}
              title="Configurar Google Calendar y horarios"
              aria-label="Configurar Google Calendar y horarios"
              className="size-9 rounded-[10px] border border-surface-container-highest bg-panel hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center transition-colors"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => openNewAppointmentModal()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[10px] bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Nueva cita</span>
            </button>
          </div>
        </header>

        {/* Primera fila: 3 métricas compactas */}
        <AppointmentMetrics
          upcomingCount={metrics.upcomingCount}
          pendingCount={metrics.pendingCount}
          weeklySlotsCount={metrics.weeklySlotsCount}
          googleSynced={googleSynced}
          loading={loading}
        />

        {/* Estado discreto si falta conectar Google Calendar */}
        {!loading && !googleSynced && !loadError && (
          <div className="rounded-xl border border-line bg-panel px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-on-surface-variant">
              <Calendar className="w-4 h-4 text-outline shrink-0" />
              <span>
                Google Calendar aún no está conectado. Las citas funcionan en la agenda interna del CRM.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowSettingsDrawer(true)}
              className="text-xs font-medium text-primary hover:text-primary-container transition-colors self-start sm:self-auto shrink-0"
            >
              Conectar calendario
            </button>
          </div>
        )}

        {/* Banner de error */}
        {loadError && (
          <div className="rounded-xl border border-error/25 bg-error/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-error">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => loadAll(true)}
              className="font-medium underline hover:text-white shrink-0"
            >
              Reintentar
            </button>
          </div>
        )}

        {/* Barra de controles limpia */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
          {/* Segmentos */}
          <div className="inline-flex items-center rounded-[11px] border border-line bg-panel p-1 overflow-x-auto max-w-full">
            {segments.map((item) => {
              const active = segment === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSegment(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-surface-container-high text-on-surface"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      active ? "text-primary" : "text-outline"
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Filtro fecha + Buscador + Selector Lista/Calendario */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            {/* Buscador */}
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-outline absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar nombre o teléfono..."
                className="w-full h-9 rounded-[10px] border border-line bg-panel pl-8 pr-3 text-xs text-on-surface placeholder:text-outline outline-none focus:border-primary transition-colors"
              />
            </div>

            {/* Filtro de fecha */}
            <select
              aria-label="Filtrar por fecha"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as DateFilterValue)}
              className="h-9 rounded-[10px] border border-line bg-panel px-3 text-xs text-on-surface outline-none focus:border-primary transition-colors"
            >
              <option value="all">Todas las fechas</option>
              <option value="today">Hoy</option>
              <option value="week">Esta semana</option>
              <option value="month">Este mes</option>
            </select>

            {/* Selector de vista Lista / Calendario */}
            <div className="inline-flex items-center rounded-[10px] border border-line bg-panel p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium transition-colors ${
                  viewMode === "list"
                    ? "bg-surface-container-high text-on-surface"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Lista</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("calendar")}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium transition-colors ${
                  viewMode === "calendar"
                    ? "bg-surface-container-high text-on-surface"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Calendario</span>
              </button>
            </div>
          </div>
        </div>

        {/* Contenido principal */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-[74px] rounded-xl border border-line bg-panel animate-pulse"
              />
            ))}
          </div>
        ) : viewMode === "list" ? (
          filteredAppointments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-surface-container-highest bg-panel/60 py-16 px-4 text-center space-y-3">
              <div className="size-10 rounded-xl bg-surface-container border border-surface-container-highest flex items-center justify-center mx-auto text-outline">
                <Calendar className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-on-surface">
                  {hasActiveFilters
                    ? "No encontramos citas con esos filtros"
                    : "No hay citas en esta vista"}
                </p>
                <p className="text-xs text-on-surface-variant max-w-md mx-auto">
                  {hasActiveFilters
                    ? "Prueba ajustando el término de búsqueda o ampliando el rango de fechas."
                    : "Las citas agendadas por el bot en WhatsApp o creadas manualmente aparecerán aquí en tiempo real."}
                </p>
              </div>
              <div className="pt-1 flex items-center justify-center gap-2">
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setDateFilter("all");
                    }}
                    className="px-3.5 py-2 rounded-[10px] border border-surface-container-highest bg-surface-container hover:bg-surface-container-high text-xs font-medium text-on-surface transition-colors"
                  >
                    Limpiar filtros
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openNewAppointmentModal()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-primary hover:bg-primary-container text-on-primary text-xs font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nueva cita</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredAppointments.map((appt) => (
                <AppointmentListRow
                  key={appt.id}
                  appointment={appt}
                  busy={busyAppointmentId === appt.id}
                  onConfirm={(id) => handleStatusChange(id, "confirmed")}
                  onComplete={(id) => handleStatusChange(id, "completed")}
                  onRequestCancel={(target) => setCancelTarget(target)}
                />
              ))}
            </div>
          )
        ) : (
          <AppointmentCalendarView
            appointments={appointments}
            availableSlots={slots}
            timezone={settings.timezone}
            onSelectSlotToBook={(slot) => openNewAppointmentModal(slot)}
            onConfirm={(id) => handleStatusChange(id, "confirmed")}
            onRequestCancel={(target) => setCancelTarget(target)}
          />
        )}
      </div>

      {/* Modales y Drawer */}
      <NewAppointmentModal
        open={showNewModal}
        initialDate={modalInitialDate}
        initialTime={modalInitialTime}
        availableSlots={slots}
        submitting={creatingAppt}
        error={createError}
        onClose={() => setShowNewModal(false)}
        onSubmit={handleCreateAppointment}
      />

      <ConfirmCancelModal
        appointment={cancelTarget}
        cancelling={cancelling}
        onClose={() => setCancelTarget(null)}
        onConfirmCancel={handleConfirmCancel}
      />

      <CalendarSettingsDrawer
        open={showSettingsDrawer}
        settings={settings}
        onChange={setSettings}
        saving={savingSettings}
        saved={settingsSaved}
        error={settingsError}
        testingConn={testingConn}
        testResult={testResult}
        onTestGoogle={handleTestGoogle}
        onSave={handleSaveSettings}
        onClose={() => setShowSettingsDrawer(false)}
      />
    </div>
  );
}
