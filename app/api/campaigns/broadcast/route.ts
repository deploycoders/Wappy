import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantContext, isTenantAdmin } from "@/lib/tenant";
import { sendWhatsAppTemplate } from "@/lib/whatsapp";

export const maxDuration = 60;
const MAX_BATCH_RECIPIENTS = 50;

async function resolveTargetContacts(tenantId: string, tagId: string, limit: number) {
  const supabase = getSupabaseAdmin();

  if (tagId && tagId !== "all") {
    const { data: tagRows, error: tagErr } = await supabase
      .from("contact_tags")
      .select("contact_id")
      .eq("tenant_id", tenantId)
      .eq("tag_id", tagId)
      .limit(limit * 2);

    if (tagErr) throw new Error(tagErr.message);
    const contactIds = Array.from(new Set((tagRows || []).map((r) => r.contact_id).filter(Boolean)));
    if (contactIds.length === 0) return [];

    const { data: contacts, error: cErr } = await supabase
      .from("contacts")
      .select("id, name, phone")
      .eq("tenant_id", tenantId)
      .in("id", contactIds)
      .limit(limit);

    if (cErr) throw new Error(cErr.message);
    return (contacts || []).filter((c) => Boolean(c.phone));
  }

  const { data: contacts, error } = await supabase
    .from("contacts")
    .select("id, name, phone")
    .eq("tenant_id", tenantId)
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return (contacts || []).filter((c) => Boolean(c.phone));
}

/**
 * GET /api/campaigns/broadcast?tagId=hot
 * Devuelve el tamaño y muestra de la audiencia para la etiqueta Kanban seleccionada.
 */
export async function GET(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const tagId = (searchParams.get("tagId") || "all").trim();
    const contacts = await resolveTargetContacts(tenant.tenantId, tagId, MAX_BATCH_RECIPIENTS);

    return NextResponse.json({
      success: true,
      tagId,
      count: contacts.length,
      maxBatch: MAX_BATCH_RECIPIENTS,
      sample: contacts.slice(0, 12),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Error consultando audiencia." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/campaigns/broadcast
 * Envía una plantilla aprobada de Meta a los contactos segmentados por etiqueta Kanban.
 */
export async function POST(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }
    if (!isTenantAdmin(tenant)) {
      return NextResponse.json(
        { success: false, error: "Solo administradores pueden lanzar campañas masivas." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const tagId = typeof body?.tagId === "string" ? body.tagId.trim() : "all";
    const templateName = typeof body?.templateName === "string" ? body.templateName.trim() : "";
    const languageCode = typeof body?.languageCode === "string" && body.languageCode.trim()
      ? body.languageCode.trim()
      : "es";
    const bodyParam1 = typeof body?.bodyParam1 === "string" ? body.bodyParam1.trim() : "";
    const maxRecipients = Math.min(
      MAX_BATCH_RECIPIENTS,
      Math.max(1, Number(body?.maxRecipients) || MAX_BATCH_RECIPIENTS)
    );

    if (!templateName) {
      return NextResponse.json(
        { success: false, error: "Debes indicar el nombre de la plantilla aprobada en Meta." },
        { status: 400 }
      );
    }

    const contacts = await resolveTargetContacts(tenant.tenantId, tagId, maxRecipients);
    if (contacts.length === 0) {
      return NextResponse.json(
        { success: false, error: "No hay contactos con teléfono en el segmento seleccionado." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const details: Array<{ name: string; phone: string; status: "sent" | "failed"; error?: string }> = [];
    let sentCount = 0;
    let failedCount = 0;

    for (const contact of contacts) {
      const contactName = contact.name || "Cliente";
      const resolvedParam = bodyParam1
        ? bodyParam1.replace(/\{nombre\}/gi, contactName)
        : "";
      const components = resolvedParam
        ? [{ type: "body" as const, parameters: [{ type: "text" as const, text: resolvedParam }] }]
        : [];

      const res = await sendWhatsAppTemplate(
        contact.phone,
        templateName,
        languageCode,
        components,
        { tenantId: tenant.tenantId }
      );

      if (res.success) {
        sentCount++;
        details.push({ name: contactName, phone: contact.phone, status: "sent" });

        // Registrar en la conversación si existe para trazabilidad en el CRM
        const { data: conv } = await supabase
          .from("conversations")
          .select("id")
          .eq("tenant_id", tenant.tenantId)
          .eq("contact_id", contact.id)
          .order("last_message_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (conv?.id) {
          await supabase.from("messages").insert({
            tenant_id: tenant.tenantId,
            conversation_id: conv.id,
            sender: "agent",
            content: `📢 [Campaña: ${templateName}]${resolvedParam ? ` — ${resolvedParam}` : ""}`,
          });
        }
      } else {
        failedCount++;
        details.push({
          name: contactName,
          phone: contact.phone,
          status: "failed",
          error: typeof res.error === "string" ? res.error : JSON.stringify(res.error || "Error Meta"),
        });
      }

      // Pacing ligero para cuidar límites de Meta Cloud API
      await new Promise((r) => setTimeout(r, 150));
    }

    return NextResponse.json({
      success: true,
      totalTargeted: contacts.length,
      sentCount,
      failedCount,
      details,
    });
  } catch (error: any) {
    console.error("[campaigns:broadcast] Error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Error interno enviando campaña." },
      { status: 500 }
    );
  }
}
