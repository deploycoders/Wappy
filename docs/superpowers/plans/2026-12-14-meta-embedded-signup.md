# Meta Embedded Signup (WhatsApp Tech Provider) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Habilitar en `/configuracion` la conexión de WhatsApp Business mediante Facebook Login (Meta Embedded Signup) activable por variables de entorno, preservando la configuración manual como respaldo colapsable.

**Architecture:** Una librería pura `lib/metaEmbeddedSignup.ts` maneja la sanitización de credenciales, el parsing seguro de eventos `postMessage` de `facebook.com` y las llamadas a Meta Graph API v22.0. Un endpoint `POST /api/channels/whatsapp/embedded-signup` ejecuta el intercambio `code -> access_token`, suscribe el webhook a la WABA, registra el número si llega `PENDING` y guarda el canal en `tenant_channels`. El componente `components/MetaEmbeddedSignupCard.tsx` encapsula el SDK de Facebook y se integra en `app/configuracion/page.tsx` encima de un formulario manual colapsable.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, Lucide Icons, Supabase (`getSupabaseAdmin`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-meta-embedded-signup-design.md`

## Global Constraints
- Nunca exponer `META_APP_SECRET` ni tokens completos al cliente (solo `NEXT_PUBLIC_META_APP_ID` y `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID` en el navegador).
- No modificar `/login` ni permitir auto-registro de tenants (los tenants los crea únicamente el Superadmin).
- Preservar el modo claro/oscuro y el estilo minimalista de `/configuracion`.
- Limpiar caracteres Unicode invisibles (`U+200B..U+200F`, `U+202A..U+202E`, `U+2066..U+2069`, `U+FEFF`) y espacios en `phoneNumberId`, `wabaId` y `accessToken`.
- No cambiar el enrutamiento del webhook (`app/api/whatsapp/webhook/route.ts`).

## Review Focus
- Evento `postMessage` de un origen ajeno a `facebook.com` (ej. `https://evil-facebook.com`) -> debe ignorarse por completo (`null`).
- `phoneNumberId` o `wabaId` con caracteres bidi invisibles (`\u2069`) -> debe limpiarse antes de consultar Meta o guardar en `tenant_channels`.
- Cliente intenta vincular un `phoneNumberId` que ya pertenece a otro tenant -> el endpoint debe devolver `409 Conflict` antes de sobrescribir.
- Variables de entorno `META_APP_SECRET` o `NEXT_PUBLIC_META_APP_ID` ausentes -> UI muestra estado "Activación Partner Meta" sin errores en consola, y el endpoint responde `503` claro.
- Número recién creado por Embedded Signup llega con `status: "PENDING"` -> el backend lo registra en Cloud API (`POST /{phoneId}/register`) sin fallar el flujo completo si ya estaba registrado.

---

### Task 1: Librería pura `lib/metaEmbeddedSignup.ts` + tests TDD

**Files:**
- Create: `lib/metaEmbeddedSignup.ts`
- Test: `lib/__tests__/metaEmbeddedSignup.test.ts`

**Interfaces:**
- Produces:
  - `sanitizeMetaCredential(value: unknown): string`
  - `isAllowedMetaOrigin(origin: string): boolean`
  - `parseEmbeddedSignupMessage(origin: string, rawData: unknown): EmbeddedSignupEvent | null`
  - `EmbeddedSignupEvent = { type: "FINISH"; phoneNumberId: string; wabaId: string } | { type: "CANCEL"; currentStep?: string } | { type: "ERROR"; errorMessage: string }`
  - `resolveChannelDisplayName(metaPhone: { verified_name?: string; display_phone_number?: string } | null, fallbackName?: string): string`
  - `completeEmbeddedSignupOnMeta(params: { code: string; wabaId: string; phoneNumberId: string; appId: string; appSecret: string; fetchFn?: typeof fetch }): Promise<{ accessToken: string; displayName: string; displayPhoneNumber: string | null; verifiedName: string | null; registeredNow: boolean; webhookSubscribed: boolean }>`

- [ ] **Step 1: Write the failing tests in `lib/__tests__/metaEmbeddedSignup.test.ts`**
  - `sanitizeMetaCredential`: limpia `\u2069`, `\u200B`, espacios y retorna `""` para `null`/`undefined`.
  - `isAllowedMetaOrigin`: acepta `https://www.facebook.com`, `https://web.facebook.com`, `https://business.facebook.com` y rechaza `https://evil-facebook.com`, `http://facebook.com`, `""`.
  - `parseEmbeddedSignupMessage`: parsea `FINISH` (JSON string u objeto) limpiando `\u2069`, parsea `CANCEL` con `current_step`, parsea `ERROR`, e ignora orígenes no permitidos o `type !== "WA_EMBEDDED_SIGNUP"`.
  - `resolveChannelDisplayName`: combina `verified_name` + `display_phone_number` o usa fallback `"WhatsApp Business"`.
  - `completeEmbeddedSignupOnMeta` (con `fetchFn` mockeado): intercambia `code -> access_token`, suscribe `/{wabaId}/subscribed_apps`, consulta `/{phoneNumberId}`, y llama `/{phoneNumberId}/register` cuando `status === "PENDING"`.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `pnpm test lib/__tests__/metaEmbeddedSignup.test.ts`
  - Expected: FAIL (`Cannot find module '@/lib/metaEmbeddedSignup'`).

- [ ] **Step 3: Implement `lib/metaEmbeddedSignup.ts`**
  - Implementar exactamente las funciones y tipos declarados en `Interfaces`, usando Graph API `v22.0`.

- [ ] **Step 4: Run test to verify it passes**
  - Run: `pnpm test lib/__tests__/metaEmbeddedSignup.test.ts`
  - Expected: PASS (todos los tests en verde).

---

### Task 2: Endpoint `POST /api/channels/whatsapp/embedded-signup`

**Files:**
- Create: `app/api/channels/whatsapp/embedded-signup/route.ts`

**Interfaces:**
- Consumes: `getTenantContext`, `isTenantAdmin` de `@/lib/tenant`; `getSupabaseAdmin` de `@/lib/supabase`; `sanitizeMetaCredential`, `completeEmbeddedSignupOnMeta` de `@/lib/metaEmbeddedSignup`.
- Produces:
  - `POST /api/channels/whatsapp/embedded-signup`
  - Request JSON: `{ code: string; wabaId: string; phoneNumberId: string }`
  - Response `200`: `{ success: true, message: string, channel: { phoneNumberId, displayName, wabaId, webhookSubscribed, registeredNow } }`
  - Errors: `401` (sin sesión), `403` (no admin/owner), `400` (campos faltantes), `409` (`phoneNumberId` ya registrado en otro tenant), `503` (faltan `NEXT_PUBLIC_META_APP_ID` o `META_APP_SECRET`), `502` (error de Meta Graph API).

- [ ] **Step 1: Create `app/api/channels/whatsapp/embedded-signup/route.ts`**
  - Validar sesión, rol admin/owner, variables de entorno (`NEXT_PUBLIC_META_APP_ID`, `META_APP_SECRET`), sanitizar inputs, verificar unicidad de `external_id` en `tenant_channels`, invocar `completeEmbeddedSignupOnMeta`, y hacer upsert en `tenant_channels` guardando `{ waba_id, display_phone_number, verified_name, signup_method: "embedded_signup", connected_at }` en `credentials`.

- [ ] **Step 2: Verify TypeScript compilation**
  - Run: `npx tsc --noEmit`
  - Expected: 0 errores.

---

### Task 3: Componente `MetaEmbeddedSignupCard` e integración en `/configuracion`

**Files:**
- Create: `components/MetaEmbeddedSignupCard.tsx`
- Modify: `app/configuracion/page.tsx:523-622`

**Interfaces:**
- Consumes: `parseEmbeddedSignupMessage` de `@/lib/metaEmbeddedSignup`, `tenantRequestHeaders` de `@/lib/tenantClient`, `POST /api/channels/whatsapp/embedded-signup`.
- Produces: `<MetaEmbeddedSignupCard tenantId={string | undefined} isConnected={boolean} connectedLabel={string} onConnected={() => void} />`

- [ ] **Step 1: Create `components/MetaEmbeddedSignupCard.tsx`**
  - Lee `process.env.NEXT_PUBLIC_META_APP_ID` y `process.env.NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`.
  - Si faltan: renderiza tarjeta limpia con botón **"Conectar WhatsApp con Facebook"** deshabilitado, badge *"Activación Partner Meta"* y nota breve de qué variables activar en Vercel.
  - Si existen: carga `https://connect.facebook.net/es_LA/sdk.js` bajo demanda, escucha `window.addEventListener("message", ...)` usando `parseEmbeddedSignupMessage`, abre `FB.login` con `config_id`, `response_type: "code"`, `override_default_response_type: true` y `extras: { setup: {}, featureType: "", sessionInfoVersion: "3" }`, envía `{ code, wabaId, phoneNumberId }` al endpoint y muestra estados de progreso/error/éxito.

- [ ] **Step 2: Integrate into `app/configuracion/page.tsx`**
  - Colocar `<MetaEmbeddedSignupCard />` al inicio de la sección **Canal de WhatsApp**.
  - Envolver el formulario manual existente dentro de un bloque colapsable **"Configuración manual (avanzado)"** (cerrado por defecto si ya hay canal conectado, abierto con un clic o si ocurre un error manual).

- [ ] **Step 3: Full verification**
  - Run: `pnpm test; if ($LASTEXITCODE -eq 0) { npx tsc --noEmit }; if ($LASTEXITCODE -eq 0) { pnpm run build }`
  - Expected: todos los tests en verde, 0 errores TS, build de Next.js exitoso.
