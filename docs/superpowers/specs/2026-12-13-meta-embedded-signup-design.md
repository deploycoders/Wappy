# Diseño: Conexión de WhatsApp con Facebook (Meta Embedded Signup)

**Fecha:** 2026-12-13  
**Estado:** Pendiente de aprobación  
**Alcance:** Cambio focalizado (frontend + 1 endpoint + helper puro con tests)

---

## 1. Intención y por qué
Cuando Wappy sea aprobado como Tech Provider / Partner de Meta, los clientes existentes (cuyos tenants ya crea el Superadmin en `/admin/tenants`) deben poder conectar su número de WhatsApp Business iniciando sesión con Facebook en 1 clic desde `/configuracion`, sin copiar manualmente `Phone Number ID`, tokens ni suscribir webhooks en Meta Developers.

## 2. Objetivos, no-objetivos y anti-objetivos
- **Objetivos:**
  - Mostrar una tarjeta principal **"Conectar WhatsApp con Facebook"** en la sección de Canal de WhatsApp de `app/configuracion/page.tsx`.
  - Soportar el flujo real oficial de **Meta Embedded Signup (v22.0)**: cargar el Facebook JS SDK, abrir `FB.login` con `config_id` y `featureType: "whatsapp_business_app_onboarding"` / `override_default_response_type: true`, escuchar el evento `WA_EMBEDDED_SIGNUP` por `window.postMessage` para capturar `waba_id` y `phone_number_id`, y enviar `{ code, wabaId, phoneNumberId }` al backend.
  - Procesar el registro en `POST /api/channels/whatsapp/embedded-signup`: validar sesión/rol (`isTenantAdmin`), intercambiar `code` por token con `META_APP_SECRET`, suscribir el webhook (`POST /{waba_id}/subscribed_apps`), obtener `display_phone_number` / `verified_name`, registrar el número si llega en `PENDING` y guardar el canal en `tenant_channels` (evitando duplicados entre tenants).
  - Funcionar en modo graceful degradation mientras aún no estén configuradas las 3 variables de entorno (`NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`): el botón se muestra limpio indicando que se activa al habilitar Partner de Meta, y el formulario manual actual queda disponible y colapsable debajo.
- **No-objetivos:**
  - No agregar registro/login con Facebook en `/login` (los tenants los crea únicamente el Superadmin).
  - No eliminar la configuración manual de `Phone Number ID` + token (se mantiene como respaldo para soporte y clientes actuales).
  - No cambiar el enrutamiento del webhook (`app/api/whatsapp/webhook/route.ts`), que ya enruta por `tenant_channels.external_id`.
- **Anti-objetivos:**
  - Nunca exponer `META_APP_SECRET` ni tokens completos al cliente.
  - No romper el modo claro/oscuro ni la estética minimalista actual de `/configuracion`.

## 3. Enfoques evaluados
1. **Enfoque 1 — Flujo real completo activable por variables de entorno *(Elegido)*:** implementa el componente del SDK + endpoint real + pruebas unitarias. Al recibir la aprobación de Meta Partner, basta configurar las 3 variables en Vercel sin tocar código.
2. **Enfoque 2 — Solo placeholder visual ("Próximamente") *(Descartado)*:** más rápido hoy, pero obliga a reabrir el desarrollo completo del SDK, intercambio de token y suscripción de webhook cuando Meta apruebe la cuenta.

## 4. Arquitectura y archivos
- **`lib/metaEmbeddedSignup.ts`** *(nuevo)*:
  - Sanitización de IDs y tokens (eliminando caracteres Unicode invisibles como `U+2069`).
  - Parser puro y seguro del evento `postMessage` de `facebook.com` (`WA_EMBEDDED_SIGNUP`: `FINISH`, `CANCEL`, `ERROR`).
  - Helpers de servidor para intercambiar `code` -> `access_token` (`GET /v22.0/oauth/access_token`), suscribir WABA (`POST /v22.0/{wabaId}/subscribed_apps`), consultar metadatos del número y registrar en Cloud API si `status === "PENDING"`.
- **`lib/__tests__/metaEmbeddedSignup.test.ts`** *(nuevo)*:
  - Tests unitarios (TDD) para sanitización, validación de origen/payload de `WA_EMBEDDED_SIGNUP`, manejo de cancelación/error y resolución de nombre visible.
- **`app/api/channels/whatsapp/embedded-signup/route.ts`** *(nuevo)*:
  - `POST`: autentica con `getTenantContext(request)` + `isTenantAdmin(tenant)`, verifica que el `phoneNumberId` no pertenezca a otro tenant (`409`), ejecuta el intercambio y suscripción en Meta, y hace upsert en `tenant_channels` guardando `waba_id` y `signup_method: "embedded_signup"` en `credentials`.
- **`components/MetaEmbeddedSignupCard.tsx`** *(nuevo)*:
  - Tarjeta reutilizable que lee `NEXT_PUBLIC_META_APP_ID` y `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`.
  - Si faltan las variables: muestra el diseño oficial del botón con badge *"Activación Partner Meta"* y explicación breve.
  - Si están presentes: carga `https://connect.facebook.net/es_LA/sdk.js`, lanza el popup de Embedded Signup, muestra progreso paso a paso (autorizando -> vinculando webhook -> listo) y notifica a `app/configuracion/page.tsx` para recargar el estado del canal.
- **`app/configuracion/page.tsx`** *(modificado)*:
  - Integra `MetaEmbeddedSignupCard` como método principal en la sección **Canal de WhatsApp** y coloca el formulario manual dentro de un bloque colapsable **"Configuración manual (avanzado)"** (abierto automáticamente si ya hay error o si el usuario lo despliega).

## 5. Variables de entorno necesarias al activar Meta Partner
- `NEXT_PUBLIC_META_APP_ID` — ID de tu App de Meta Tech Provider.
- `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID` — Configuration ID del flujo de Registro Insertado creado en Meta Developers (Facebook Login for Business).
- `META_APP_SECRET` — App Secret (solo servidor, nunca con prefijo `NEXT_PUBLIC_`).

## 6. Criterios de verificación
- `pnpm test` en verde (incluyendo `lib/__tests__/metaEmbeddedSignup.test.ts`).
- `npx tsc --noEmit` sin errores.
- `pnpm run build` exitoso.
- En `/configuracion`, la tarjeta se renderiza correctamente en modo oscuro y claro, y el formulario manual sigue funcionando igual.
