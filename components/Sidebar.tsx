"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  BellOff,
  Building2,
  Calendar,
  ChevronsUpDown,
  FileCheck2,
  Kanban,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessageSquare,
  Package,
  PanelLeftClose,
  Settings,
  Shield,
  Users,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/context/AuthContext";
import { WappyLogo } from "@/components/WappyLogo";
import { playMessageChime, initAudio } from "@/lib/sound";
import {
  getNotificationPermission,
  isPushEnabled,
  requestNotificationPermission,
  setPushEnabled,
  supportsNotifications,
} from "@/lib/notifications";

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  activeMatch: (path: string) => boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const pathname = usePathname();
  const { user, logout, tenants, activeTenant, setActiveTenant } = useAuth();
  const [handoffCount, setHandoffCount] = useState<number>(0);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [pushNotifEnabled, setPushNotifEnabled] = useState<boolean>(false);
  const [pushPermission, setPushPermission] =
    useState<ReturnType<typeof getNotificationPermission>>("unavailable");

  // Selector de Organización
  const [isOrgDropdownOpen, setIsOrgDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  useEffect(() => {
    onCloseMobile?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOrgDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const fetchHandoffCount = async () => {
    if (!activeTenant?.id) return;
    try {
      const { count, error } = await supabase
        .from("conversations")
        .select("*", { count: "exact", head: true })
        .eq("status", "waiting_agent")
        .eq("tenant_id", activeTenant.id);
      if (!error && count !== null) setHandoffCount(count);
    } catch {
      // ignore
    }
  };

  const fetchUnreadCount = async () => {
    if (!activeTenant?.id) return;
    try {
      const { data, error } = await supabase
        .from("conversations")
        .select("unread_count")
        .eq("tenant_id", activeTenant.id)
        .gt("unread_count", 0);
      if (!error && data) {
        const total = data.reduce((acc, c) => acc + (c.unread_count || 0), 0);
        setUnreadCount(total);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchHandoffCount();
    fetchUnreadCount();
    setPushPermission(getNotificationPermission());
    setPushNotifEnabled(isPushEnabled());

    if (!activeTenant?.id) return;

    const channel = supabase
      .channel(`sidebar-realtime-${activeTenant.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversations",
          filter: `tenant_id=eq.${activeTenant.id}`,
        },
        () => {
          fetchHandoffCount();
          fetchUnreadCount();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeTenant?.id]);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      initAudio().then(() => playMessageChime());
    }
  };

  const togglePush = async () => {
    if (!supportsNotifications()) return;
    if (!pushNotifEnabled) {
      const granted = await requestNotificationPermission();
      if (granted) {
        setPushEnabled(true);
        setPushNotifEnabled(true);
        setPushPermission("granted");
      } else {
        setPushPermission(getNotificationPermission());
      }
    } else {
      setPushEnabled(false);
      setPushNotifEnabled(false);
    }
  };

  const userName = user?.name || user?.email?.split("@")[0] || "Admin";
  const userInitials = userName.slice(0, 2).toUpperCase();
  const isSuperAdmin =
    user?.role === "superadmin" ||
    user?.email?.toLowerCase() === "admin@salesbot.crm";

  const navGroups: NavGroup[] = [
    {
      title: "Principal",
      items: [
        {
          href: "/",
          label: "Dashboard",
          icon: LayoutDashboard,
          activeMatch: (p) => p === "/",
        },
        {
          href: "/chat",
          label: "Conversaciones",
          icon: MessageSquare,
          badge: unreadCount > 0 ? (unreadCount > 99 ? "99+" : String(unreadCount)) : undefined,
          activeMatch: (p) => p.startsWith("/chat"),
        },
        {
          href: "/contactos",
          label: "Contactos",
          icon: UserRound,
          activeMatch: (p) => p.startsWith("/contactos"),
        },
      ],
    },
    {
      title: "Operación",
      items: [
        {
          href: "/pipeline",
          label: "Pipeline",
          icon: Kanban,
          activeMatch: (p) => p.startsWith("/pipeline"),
        },
        {
          href: "/citas",
          label: "Agenda",
          icon: Calendar,
          activeMatch: (p) => p.startsWith("/citas"),
        },
        {
          href: "/catalogo",
          label: "Catálogo",
          icon: Package,
          activeMatch: (p) => p.startsWith("/catalogo"),
        },
        {
          href: "/campanas",
          label: "Campañas",
          icon: Megaphone,
          activeMatch: (p) => p.startsWith("/campanas"),
        },
      ],
    },
    {
      title: "Administración",
      items: [
        {
          href: "/equipo",
          label: "Equipo",
          icon: Users,
          activeMatch: (p) => p.startsWith("/equipo"),
        },
        ...(isSuperAdmin
          ? [
            {
              href: "/admin/tenants",
              label: "Tenants",
              icon: Shield,
              badge: "SaaS",
              activeMatch: (p: string) => p.startsWith("/admin/tenants"),
            },
          ]
          : []),
        {
          href: "/configuracion",
          label: "Configuración",
          icon: Settings,
          activeMatch: (p) => p.startsWith("/configuracion"),
        },
        {
          href: "/admin/audit",
          label: "Auditoría",
          icon: FileCheck2,
          activeMatch: (p) => p.startsWith("/admin/audit"),
        },
      ],
    },
  ];

  return (
    <>
      <aside
        className={`hidden md:flex fixed left-0 top-0 h-full bg-surface-container-lowest border-r border-line z-50 flex-col justify-between transition-[width] duration-200 ${collapsed ? "w-[68px]" : "w-[240px]"
          }`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          {/* Header de Marca + Botón Colapsar */}
          <div
            className={`h-14 flex items-center border-b border-line shrink-0 ${collapsed ? "justify-center px-2" : "justify-between px-4"
              }`}
          >
            {!collapsed ? (
              <Link href="/" className="flex items-center gap-2.5 min-w-0 group">
                <WappyLogo variant="wordmark" className="h-5 w-auto shrink-0" />
              </Link>
            ) : (
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Expandir barra lateral"
                className="size-8 rounded-lg flex items-center justify-center hover:bg-surface-container transition-colors"
              >
                <WappyLogo variant="icon" className="h-4 w-auto" />
              </button>
            )}

            {!collapsed && (
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Colapsar barra lateral"
                className="size-7 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Selector Compacto de Organización (Solo SuperAdmin) */}
          {isSuperAdmin && (
            <div className={`px-3 pt-3 pb-2 shrink-0 ${collapsed ? "px-2" : ""}`} ref={dropdownRef}>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsOrgDropdownOpen(!isOrgDropdownOpen)}
                  title={activeTenant?.name || "Seleccionar organización"}
                  className={`w-full flex items-center rounded-[10px] bg-panel hover:bg-surface-container border border-line transition-colors text-left ${collapsed ? "justify-center p-2" : "justify-between px-2.5 py-1.5"
                    }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Building2 className="w-3.5 h-3.5 text-on-surface-variant shrink-0" />
                    {!collapsed && (
                      <span className="text-xs font-medium text-on-surface truncate">
                        {activeTenant?.name || "Sin organización"}
                      </span>
                    )}
                  </div>
                  {!collapsed && (
                    <ChevronsUpDown className="w-3.5 h-3.5 text-outline shrink-0" />
                  )}
                </button>

                {isOrgDropdownOpen && (
                  <div
                    className={`absolute top-full mt-1.5 bg-panel border border-line rounded-xl shadow-lg p-1.5 z-50 ${collapsed ? "left-0 w-56" : "left-0 right-0"
                      }`}
                  >
                    <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-outline mb-1">
                      Organizaciones
                    </div>
                    <div className="max-h-44 overflow-y-auto space-y-0.5">
                      {tenants.map((t) => {
                        const isSelected = t.id === activeTenant?.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setActiveTenant(t);
                              setIsOrgDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition text-left ${isSelected
                              ? "bg-surface-container-high text-on-surface font-medium"
                              : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
                              }`}
                          >
                            <span className="truncate">{t.name}</span>
                            <span className="text-[10px] capitalize text-outline ml-2 shrink-0">
                              {t.role}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-1.5 pt-1.5 border-t border-line">
                      <Link
                        href="/admin/tenants"
                        onClick={() => setIsOrgDropdownOpen(false)}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition"
                      >
                        <span className="flex items-center gap-2">
                          <Shield className="w-3.5 h-3.5 text-primary" />
                          <span>Portal Master</span>
                        </span>
                        <span className="text-[10px] font-mono text-outline">SaaS</span>
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Navegación Agrupada */}
          <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
            {navGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                {!collapsed ? (
                  <p className="px-2.5 text-[11px] font-medium text-outline tracking-wide">
                    {group.title}
                  </p>
                ) : (
                  <div className="mx-2 my-1 h-px bg-line" />
                )}

                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = item.activeMatch(pathname);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        title={collapsed ? item.label : undefined}
                        className={`flex items-center rounded-[10px] text-[13px] transition-colors ${collapsed
                          ? "justify-center p-2"
                          : "justify-between px-2.5 py-1.5"
                          } ${active
                            ? "bg-active-nav text-active-nav-fg font-medium"
                            : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
                          }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${active ? "text-active-nav-fg" : "text-outline"
                              }`}
                          />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </div>

                        {!collapsed && item.badge && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-medium rounded-md shrink-0 ${active
                              ? "bg-active-nav-fg/15 text-active-nav-fg"
                              : "bg-surface-container text-on-surface-variant"
                              }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Pie del Sidebar: Handoff discreto + Perfil + Controles */}
        <div className="p-3 border-t border-line space-y-2.5 shrink-0">
          {handoffCount > 0 && !collapsed && (
            <Link
              href="/chat"
              className="flex items-center justify-between px-2.5 py-2 rounded-[10px] bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-300 hover:bg-amber-500/15 transition-colors text-xs"
            >
              <span className="truncate font-medium">
                {handoffCount} esperando asesor
              </span>
              <span className="size-1.5 rounded-full bg-amber-500 shrink-0" />
            </Link>
          )}

          {/* Perfil compacto */}
          <div
            className={`flex items-center ${collapsed ? "justify-center" : "justify-between gap-2 px-1"
              }`}
          >
            <Link
              href="/perfil"
              title="Mi perfil y contraseña"
              className="flex items-center gap-2.5 min-w-0 group"
            >
              <div className="size-8 rounded-full bg-surface-container border border-line group-hover:border-primary/50 flex items-center justify-center text-xs font-semibold text-on-surface shrink-0 transition-colors">
                {userInitials}
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <p className="text-xs font-medium text-on-surface group-hover:text-primary truncate leading-tight transition-colors">
                    {userName}
                  </p>
                  <p className="text-[11px] text-outline truncate leading-tight mt-0.5">
                    {user?.email || "Usuario"}
                  </p>
                </div>
              )}
            </Link>

            {!collapsed && (
              <button
                onClick={logout}
                type="button"
                title="Cerrar sesión"
                className="size-7 rounded-lg flex items-center justify-center text-outline hover:text-error hover:bg-surface-container transition-colors shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Controles secundarios de sonido / push */}
          {!collapsed && (
            <div className="flex items-center justify-between pt-2 border-t border-line px-1 text-[11px] text-outline">
              <button
                onClick={toggleSound}
                type="button"
                className="flex items-center gap-1.5 hover:text-on-surface transition-colors"
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-primary" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>Sonido</span>
              </button>

              <button
                onClick={togglePush}
                type="button"
                disabled={pushPermission === "denied"}
                className={`flex items-center gap-1.5 transition-colors ${pushNotifEnabled
                  ? "text-primary"
                  : pushPermission === "denied"
                    ? "opacity-40 cursor-not-allowed"
                    : "hover:text-on-surface"
                  }`}
              >
                {pushNotifEnabled ? (
                  <Bell className="w-3.5 h-3.5" />
                ) : (
                  <BellOff className="w-3.5 h-3.5" />
                )}
                <span>Avisos</span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Menú Lateral Deslizable Móvil (todas las secciones) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[70] flex md:hidden">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <aside
            aria-label="Menú principal móvil"
            className="relative z-10 flex h-[100dvh] w-[280px] max-w-[85vw] flex-col justify-between bg-surface-container-lowest border-r border-line shadow-2xl pb-[env(safe-area-inset-bottom)]"
          >
            <div className="flex flex-col min-h-0 flex-1">
              {/* Header móvil con Logo + Cerrar */}
              <div className="h-14 flex items-center justify-between px-4 border-b border-line shrink-0">
                <Link
                  href="/"
                  onClick={onCloseMobile}
                  className="flex items-center gap-2.5 min-w-0"
                >
                  <WappyLogo variant="wordmark" className="h-5 w-auto shrink-0" />
                </Link>
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label="Cerrar menú"
                  className="size-8 rounded-lg border border-line bg-panel flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Selector de Organización en móvil (Solo SuperAdmin) */}
              {isSuperAdmin && tenants.length > 0 && (
                <div className="px-3 pt-3 pb-1 shrink-0">
                  <label className="px-1 text-[10px] font-medium uppercase tracking-wider text-outline block mb-1.5">
                    Organización activa
                  </label>
                  <select
                    value={activeTenant?.id || ""}
                    onChange={(e) => {
                      const next = tenants.find((t) => t.id === e.target.value);
                      if (next) setActiveTenant(next);
                    }}
                    className="w-full rounded-[10px] border border-line bg-panel px-2.5 py-2 text-xs text-on-surface outline-none focus:border-primary"
                  >
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Todas las opciones agrupadas */}
              <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
                {navGroups.map((group) => (
                  <div key={group.title} className="space-y-1">
                    <p className="px-2.5 text-[11px] font-medium text-outline tracking-wide">
                      {group.title}
                    </p>
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const active = item.activeMatch(pathname);
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={onCloseMobile}
                            className={`flex items-center justify-between px-2.5 py-2 rounded-[10px] text-sm transition-colors ${active
                              ? "bg-active-nav text-active-nav-fg font-medium"
                              : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
                              }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Icon
                                className={`w-4 h-4 shrink-0 ${active ? "text-active-nav-fg" : "text-outline"
                                  }`}
                              />
                              <span className="truncate">{item.label}</span>
                            </div>
                            {item.badge && (
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-medium rounded-md shrink-0 ${active
                                  ? "bg-active-nav-fg/15 text-active-nav-fg"
                                  : "bg-surface-container text-on-surface-variant"
                                  }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </div>

            {/* Pie del menú móvil */}
            <div className="p-3 border-t border-line space-y-2.5 shrink-0">
              {handoffCount > 0 && (
                <Link
                  href="/chat"
                  onClick={onCloseMobile}
                  className="flex items-center justify-between px-2.5 py-2 rounded-[10px] bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-300 text-xs"
                >
                  <span className="truncate font-medium">
                    {handoffCount} esperando asesor
                  </span>
                  <span className="size-1.5 rounded-full bg-amber-500 shrink-0" />
                </Link>
              )}

              <div className="flex items-center justify-between gap-2 px-1">
                <Link
                  href="/perfil"
                  onClick={onCloseMobile}
                  className="flex items-center gap-2.5 min-w-0 group"
                >
                  <div className="size-8 rounded-full bg-surface-container border border-line group-hover:border-primary/50 flex items-center justify-center text-xs font-semibold text-on-surface shrink-0 transition-colors">
                    {userInitials}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-on-surface group-hover:text-primary truncate leading-tight transition-colors">
                      {userName}
                    </p>
                    <p className="text-[11px] text-outline truncate leading-tight mt-0.5">
                      {user?.email || "Usuario"}
                    </p>
                  </div>
                </Link>
                <button
                  onClick={() => {
                    onCloseMobile?.();
                    logout();
                  }}
                  type="button"
                  title="Cerrar sesión"
                  aria-label="Cerrar sesión"
                  className="size-8 rounded-lg flex items-center justify-center text-outline hover:text-error hover:bg-surface-container transition-colors shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-line px-1 text-xs text-outline">
                <button
                  onClick={toggleSound}
                  type="button"
                  className="flex items-center gap-1.5 hover:text-on-surface transition-colors"
                >
                  {soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5 text-primary" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span>Sonido</span>
                </button>

                <button
                  onClick={togglePush}
                  type="button"
                  disabled={pushPermission === "denied"}
                  className={`flex items-center gap-1.5 transition-colors ${pushNotifEnabled
                    ? "text-primary"
                    : pushPermission === "denied"
                      ? "opacity-40 cursor-not-allowed"
                      : "hover:text-on-surface"
                    }`}
                >
                  {pushNotifEnabled ? (
                    <Bell className="w-3.5 h-3.5" />
                  ) : (
                    <BellOff className="w-3.5 h-3.5" />
                  )}
                  <span>Avisos</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
