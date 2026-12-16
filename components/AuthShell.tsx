"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, Building2, ChevronRight, Lock, LogOut, Menu, Moon, Sun } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import { Sidebar } from "@/components/Sidebar";
import { BottomNav } from "@/components/BottomNav";
import { GlobalNotifications } from "@/components/GlobalNotifications";
import { NotificationHistoryDrawer } from "@/components/NotificationHistoryDrawer";
import { WappyLogo } from "@/components/WappyLogo";
import { TenantAlertBanner } from "@/components/TenantAlertBanner";
import {
  getUnreadNotificationCount,
  NOTIFICATIONS_UPDATED_EVENT,
} from "@/lib/notificationHistory";

const SIDEBAR_STORAGE_KEY = "crm_sidebar_collapsed";

export function AuthShell({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, loading, activeTenant, tenants, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const isLoginPage = pathname === "/login";
  const isResetPasswordPage = pathname === "/reset-password";
  const isPublicAuthPage = isLoginPage || isResetPasswordPage;

  useEffect(() => {
    const syncUnread = () => setUnreadNotifications(getUnreadNotificationCount());
    syncUnread();
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, syncUnread);
    return () => window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, syncUnread);
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === "true") setSidebarCollapsed(true);
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    if (!loading) {
      if (!isAuthenticated && !isPublicAuthPage) {
        router.replace("/login");
      } else if (isAuthenticated && isLoginPage) {
        router.replace("/");
      }
    }
  }, [isAuthenticated, loading, isLoginPage, isPublicAuthPage, router]);

  if (isPublicAuthPage) {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4 text-center">
        <div className="size-12 rounded-xl border border-line bg-panel grid place-items-center p-2.5">
          <WappyLogo variant="icon" className="h-5 w-auto animate-pulse" />
        </div>
        <div className="mt-4">
          <WappyLogo variant="wordmark" className="h-5 w-auto mx-auto" />
        </div>
        <p className="mt-2 text-xs text-on-surface-variant">Cargando espacio de trabajo...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  const isSuperAdmin =
    user?.role === "superadmin" || user?.email?.toLowerCase() === "admin@salesbot.crm";

  // Bloqueo para usuarios sin organización asignada
  if (!isSuperAdmin && tenants.length === 0) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-6 space-y-4">
          <div className="mx-auto size-11 rounded-xl border border-line bg-surface-container flex items-center justify-center text-on-surface-variant">
            <Building2 className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-on-surface">Sin espacio asignado</h1>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Tu cuenta aún no está vinculada a ninguna empresa activa. Solicita acceso al administrador.
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full h-9 rounded-[10px] border border-line bg-surface-container hover:bg-surface-container-high text-xs font-medium text-on-surface inline-flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </div>
    );
  }

  // Bloqueo de cuenta suspendida (para clientes cuyo tenant tiene is_active = false)
  if (!isSuperAdmin && activeTenant && activeTenant.isActive === false) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <div className="w-full max-w-sm rounded-xl border border-error/30 bg-panel p-6 space-y-4">
          <div className="mx-auto size-11 rounded-xl border border-error/30 bg-error/10 flex items-center justify-center text-error">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-on-surface">Espacio de trabajo suspendido</h1>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              El acceso a <strong className="text-on-surface">{activeTenant.name}</strong> se encuentra temporalmente pausado. Contacta a soporte para reactivar tu servicio.
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full h-9 rounded-[10px] border border-line bg-surface-container hover:bg-surface-container-high text-xs font-medium text-on-surface inline-flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </div>
    );
  }

  const userInitial = user?.name ? user.name.slice(0, 2).toUpperCase() : "US";

  const getSectionTitle = () => {
    if (pathname === "/") return "Dashboard";
    if (pathname.startsWith("/chat")) return "Conversaciones";
    if (pathname.startsWith("/contactos")) return "Contactos";
    if (pathname.startsWith("/pipeline")) return "Pipeline";
    if (pathname.startsWith("/catalogo")) return "Catálogo";
    if (pathname.startsWith("/citas")) return "Agenda";
    if (pathname.startsWith("/equipo")) return "Equipo";
    if (pathname.startsWith("/configuracion")) return "Configuración";
    if (pathname.startsWith("/perfil")) return "Mi perfil";
    if (pathname.startsWith("/admin/tenants")) return "Tenants";
    if (pathname.startsWith("/admin/audit")) return "Auditoría";
    return "Panel";
  };

  const orgName = activeTenant?.name || user?.activeTenant?.name || "Mi empresa";
  const sectionTitle = getSectionTitle();
  const isChatPage = pathname.startsWith("/chat");

  return (
    <>
      <GlobalNotifications />
      <NotificationHistoryDrawer
        open={notifDrawerOpen}
        onClose={() => setNotifDrawerOpen(false)}
      />
      <div className="min-h-screen bg-background text-on-surface">
        {/* Sidebar colapsable + Drawer móvil */}
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Contenido principal adaptativo al ancho del sidebar */}
        <div
          className={`pl-0 transition-[padding] duration-200 ${
            sidebarCollapsed ? "md:pl-[68px]" : "md:pl-[240px]"
          }`}
        >
          {/* Header móvil compacto */}
          <header
            data-mobile-header
            className={`md:hidden sticky top-0 z-40 h-14 bg-background/95 backdrop-blur-md border-b border-line px-4 items-center justify-between [.chat-active-mobile_&]:hidden ${
              isChatPage ? "hidden" : "flex"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menú de navegación"
                className="size-8 rounded-lg bg-panel border border-line flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="size-8 rounded-lg bg-panel border border-line flex items-center justify-center p-1.5 shrink-0">
                <WappyLogo variant="icon" className="h-4 w-auto" />
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-sm text-on-surface truncate leading-tight">
                  {sectionTitle}
                </p>
                <p className="text-[11px] text-on-surface-variant truncate leading-tight mt-0.5">
                  {orgName}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                className="size-8 rounded-lg bg-panel border border-line flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors"
              >
                {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setNotifDrawerOpen(true)}
                aria-label="Histórico de notificaciones"
                className="relative size-8 rounded-lg bg-panel border border-line flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-primary text-on-primary text-[10px] font-bold flex items-center justify-center">
                    {unreadNotifications > 9 ? "9+" : unreadNotifications}
                  </span>
                )}
              </button>
              <Link
                href="/perfil"
                className="size-8 rounded-full bg-surface-container border border-line flex items-center justify-center text-on-surface font-semibold text-xs hover:border-primary/50 transition-colors"
                title={`${user?.name || "Usuario"} — Mi perfil`}
              >
                {userInitial}
              </Link>
            </div>
          </header>

          {/* Barra superior fija minimalista para escritorio */}
          <header
            className={`hidden md:flex fixed top-0 right-0 h-14 bg-background/90 backdrop-blur-md border-b border-line z-40 items-center justify-between px-6 transition-[left] duration-200 ${
              sidebarCollapsed ? "left-[68px]" : "left-[240px]"
            }`}
          >
            {/* Breadcrumb compacto */}
            <nav aria-label="Ruta actual" className="flex items-center gap-1.5 text-xs min-w-0">
              <span className="text-on-surface-variant truncate max-w-[220px]">{orgName}</span>
              <ChevronRight className="w-3.5 h-3.5 text-outline shrink-0" />
              <span className="text-on-surface font-medium truncate">{sectionTitle}</span>
            </nav>

            {/* Controles derechos compactos */}
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-panel border border-line text-xs text-on-surface-variant">
                <span className="size-1.5 rounded-full bg-primary" />
                <span>WhatsApp conectado</span>
              </div>

              {/* Botón de Modo Claro / Oscuro */}
              <button
                type="button"
                onClick={toggleTheme}
                title={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                aria-label={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                className="size-8 rounded-[10px] bg-panel border border-line flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
              >
                {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => setNotifDrawerOpen(true)}
                title="Histórico de notificaciones"
                aria-label="Histórico de notificaciones"
                className="relative size-8 rounded-[10px] bg-panel border border-line flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-primary text-on-primary text-[10px] font-bold flex items-center justify-center">
                    {unreadNotifications > 9 ? "9+" : unreadNotifications}
                  </span>
                )}
              </button>

              <Link
                href="/perfil"
                className="size-8 rounded-full bg-surface-container border border-line flex items-center justify-center text-on-surface font-semibold text-xs hover:border-primary/50 transition-colors"
                title={`${user?.name || "Usuario"} — Mi perfil`}
              >
                {userInitial}
              </Link>
            </div>
          </header>

          {/* Área de contenido aislada por tenant (remonta limpio al cambiar de organización) */}
          <main
            key={activeTenant?.id || "no-tenant"}
            className={`bg-background ${
              isChatPage
                ? "fixed inset-0 z-30 md:static md:inset-auto md:z-auto pt-0 md:pt-14 pb-0 h-[100dvh] md:h-screen overflow-hidden overscroll-none"
                : "relative pt-0 md:pt-14 pb-20 md:pb-8 min-h-screen"
            }`}
          >
            {!isChatPage && <TenantAlertBanner tenantId={activeTenant?.id} />}
            {children}
          </main>
        </div>

        {/* Navegación inferior móvil */}
        <BottomNav
          onOpenMenu={() => setMobileMenuOpen(true)}
          menuOpen={mobileMenuOpen}
        />
      </div>
    </>
  );
}
