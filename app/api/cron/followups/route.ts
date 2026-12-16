import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isWithin24Hours, sendWhatsAppMessage, sendWhatsAppTemplate } from "@/lib/whatsapp";
import {
  formatLocalDateTimeSpanish,
  formatTime12h,
  getNowInTimezone,
  zonedDateTimeToUtc,
} from "@/lib/appointments";

export const maxDuration = 60;

/**
 * Endpoint unificado de tareas programadas (Cron cada 15 min en cron-job.org):
 * 1. Seguimientos automáticos fuera de ventana de 24h (`scheduled_followups`)
 * 2. Recordatorios de citas próximas (24h antes, respetando ventana 24h / plantillas Meta)
 * 3. Reporte matutino diario de agenda (08:00 AM en zona horaria de cada tenant)
 */
export async function GET(request: NextRequest) {
  return handleCronTasks(request);
}

export async function POST(request: NextRequest) {
  return handleCronTasks(request);
}

async function handleCronTasks(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "No autorizado para ejecutar cron" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  const followupResults: any[] = [];
  const reminderResults: any[] = [];
  const dailyReportResults: any[] = [];

  // ── 1. SEGUIMIENTOS PROGRAMADOS (`scheduled_followups`) ───────────────────
  try {
    const { data: followups } = await supabase
      .from("scheduled_followups")
      .select(`
        id,
        tenant_id,
        conversation_id,
        contact_id,
        template_name,
        retry_count,
        contacts(phone, name)
      `)
      .eq("status", "pending")
      .lte("scheduled_at", nowIso)
      .limit(25);

    for (const item of followups || []) {
      const phone = (item.contacts as any)?.phone;
      if (!phone) {
        await supabase
          .from("scheduled_followups")
          .update({ status: "failed", last_error: "Contacto sin número de teléfono" })
          .eq("id", item.id);
        continue;
      }

      const sendResult = await sendWhatsAppTemplate(
        phone,
        item.template_name,
        "es",
        [],
        { tenantId: item.tenant_id }
      );

      if (sendResult.success) {
        await supabase
          .from("scheduled_followups")
          .update({ status: "sent", executed_at: new Date().toISOString(), last_error: null })
          .eq("id", item.id);

        const templateContent = `📋 [Seguimiento automático con Plantilla: ${item.template_name}]`;
        await supabase.from("messages").insert({
          tenant_id: item.tenant_id,
          conversation_id: item.conversation_id,
          sender: "bot",
          content: templateContent,
        });

        await supabase
          .from("conversations")
          .update({
            last_message_preview: templateContent,
            last_message_at: new Date().toISOString(),
          })
          .eq("tenant_id", item.tenant_id)
          .eq("id", item.conversation_id);

        followupResults.push({ id: item.id, phone, status: "sent" });
      } else {
        const nextRetry = (item.retry_count || 0) + 1;
        const willFail = nextRetry >= 3;
        await supabase
          .from("scheduled_followups")
          .update({
            status: willFail ? "failed" : "pending",
            retry_count: nextRetry,
            last_error: JSON.stringify(sendResult.error || "Fallo en envío de plantilla"),
          })
          .eq("id", item.id);

        followupResults.push({
          id: item.id,
          phone,
          status: willFail ? "failed_max_retries" : "retry_scheduled",
        });
      }
    }
  } catch (err) {
    console.warn("[Cron] Error en seguimientos:", err);
  }

  // ── 2. RECORDATORIOS DE CITAS (24h antes) Y REPORTE MATUTINO (08:00 AM) ──
  try {
    const { data: allSettings } = await supabase
      .from("tenant_calendar_settings")
      .select("*")
      .eq("is_enabled", true);

    for (const cal of allSettings || []) {
      const tz = cal.timezone || "America/Caracas";
      const reminderHours = cal.reminder_hours_before || 24;
      const windowEndIso = new Date(Date.now() + reminderHours * 60 * 60 * 1000).toISOString();

      // 2A. Recordatorios de citas próximas sin recordar aún
      const { data: upcomingAppts } = await supabase
        .from("tenant_appointments")
        .select("*")
        .eq("tenant_id", cal.tenant_id)
        .in("status", ["scheduled", "confirmed", "rescheduled"])
        .is("reminder_sent_at", null)
        .gt("start_at", nowIso)
        .lte("start_at", windowEndIso)
        .limit(20);

      for (const appt of upcomingAppts || []) {
        let within24h = false;
        if (appt.conversation_id) {
          const { data: conv } = await supabase
            .from("conversations")
            .select("last_customer_message_at, last_message_at")
            .eq("id", appt.conversation_id)
            .maybeSingle();
          within24h = isWithin24Hours(conv?.last_customer_message_at || conv?.last_message_at);
        }

        const humanDate = formatLocalDateTimeSpanish(appt.start_at, tz);
        let sendRes: { success: boolean; error?: any };
        let savedText = "";

        if (within24h) {
          savedText =
            `⏰ *Recordatorio de cita*\n` +
            `Hola ${appt.patient_name}, te recordamos tu cita con ${cal.specialist_name || "nuestro equipo"} para el *${humanDate}*.\n` +
            (appt.reason ? `Motivo: ${appt.reason}\n` : "") +
            (appt.meet_link ? `📹 Meet: ${appt.meet_link}\n` : "") +
            (cal.location_address ? `📍 ${cal.location_address}\n` : "") +
            `\nPor favor responde *Confirmo* para asegurar tu espacio, o indícanos si necesitas cambiar la hora.`;
          sendRes = await sendWhatsAppMessage(appt.patient_phone, savedText, {
            tenantId: cal.tenant_id,
          });
        } else {
          const tplName = cal.reminder_template_name || "recordatorio_cita";
          savedText = `📋 [Recordatorio de cita enviado con Plantilla: ${tplName}] (${humanDate})`;
          sendRes = await sendWhatsAppTemplate(appt.patient_phone, tplName, "es", [], {
            tenantId: cal.tenant_id,
          });
        }

        if (sendRes.success) {
          await supabase
            .from("tenant_appointments")
            .update({ reminder_sent_at: new Date().toISOString() })
            .eq("id", appt.id);

          if (appt.conversation_id) {
            await supabase.from("messages").insert({
              tenant_id: cal.tenant_id,
              conversation_id: appt.conversation_id,
              sender: "bot",
              content: savedText,
            });
          }
          reminderResults.push({ appointmentId: appt.id, phone: appt.patient_phone, status: "sent" });
        } else {
          reminderResults.push({
            appointmentId: appt.id,
            phone: appt.patient_phone,
            window: "24h",
            status: "failed",
            error: sendRes.error,
          });
        }
      }

      // 2A-bis. Recordatorio final 2 horas antes (evita ausencias de último minuto, sin duplicados)
      const twoHoursEndIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const fifteenMinIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      const { data: imminentAppts } = await supabase
        .from("tenant_appointments")
        .select("*")
        .eq("tenant_id", cal.tenant_id)
        .in("status", ["scheduled", "confirmed", "rescheduled"])
        .gt("start_at", fifteenMinIso)
        .lte("start_at", twoHoursEndIso)
        .limit(20);

      for (const appt of imminentAppts || []) {
        const existingNotes = String(appt.notes || "");
        if (existingNotes.includes("[REMINDER_2H_SENT]")) continue;

        let within24h = false;
        if (appt.conversation_id) {
          const { data: conv } = await supabase
            .from("conversations")
            .select("last_customer_message_at, last_message_at")
            .eq("id", appt.conversation_id)
            .maybeSingle();
          within24h = isWithin24Hours(conv?.last_customer_message_at || conv?.last_message_at);
        }

        const time12h = formatLocalDateTimeSpanish(appt.start_at, tz);
        let sendRes: { success: boolean; error?: any };
        let savedText = "";

        if (within24h) {
          savedText =
            `🔔 *Tu cita es en menos de 2 horas*\n` +
            `Hola ${appt.patient_name}, te esperamos hoy a las *${time12h}* con ${cal.specialist_name || "nuestro equipo"}.\n` +
            (appt.meet_link ? `📹 Enlace: ${appt.meet_link}\n` : "") +
            (cal.location_address ? `📍 Dirección: ${cal.location_address}\n` : "") +
            `\nSi tienes algún imprevisto, avísanos por aquí.`;
          sendRes = await sendWhatsAppMessage(appt.patient_phone, savedText, {
            tenantId: cal.tenant_id,
          });
        } else {
          const tplName = cal.reminder_template_name || "recordatorio_cita";
          savedText = `🔔 [Recordatorio 2h antes enviado con Plantilla: ${tplName}] (Hoy ${time12h})`;
          sendRes = await sendWhatsAppTemplate(appt.patient_phone, tplName, "es", [], {
            tenantId: cal.tenant_id,
          });
        }

        if (sendRes.success) {
          const updatedNotes = existingNotes
            ? `${existingNotes}\n[REMINDER_2H_SENT]`
            : "[REMINDER_2H_SENT]";
          await supabase
            .from("tenant_appointments")
            .update({ notes: updatedNotes })
            .eq("id", appt.id);

          if (appt.conversation_id) {
            await supabase.from("messages").insert({
              tenant_id: cal.tenant_id,
              conversation_id: appt.conversation_id,
              sender: "bot",
              content: savedText,
            });
          }
          reminderResults.push({
            appointmentId: appt.id,
            phone: appt.patient_phone,
            window: "2h",
            status: "sent",
          });
        }
      }

      // 2B. Reporte matutino diario (08:00 AM en zona horaria local del tenant)
      const reportPhone = cal.daily_report_phone?.replace(/\D/g, "").trim();
      if (reportPhone && reportPhone.length >= 8) {
        const localNow = getNowInTimezone(tz);
        const targetHour = typeof cal.daily_report_hour === "number" ? cal.daily_report_hour : 8;

        if (localNow.hour >= targetHour && cal.last_daily_report_date !== localNow.dateStr) {
          const dayStartUtc = zonedDateTimeToUtc(localNow.dateStr, "00:00", tz).toISOString();
          const dayEndUtc = zonedDateTimeToUtc(localNow.dateStr, "23:59", tz).toISOString();

          const { data: todaysAppts } = await supabase
            .from("tenant_appointments")
            .select("*")
            .eq("tenant_id", cal.tenant_id)
            .in("status", ["scheduled", "confirmed", "rescheduled"])
            .gte("start_at", dayStartUtc)
            .lte("start_at", dayEndUtc)
            .order("start_at", { ascending: true });

          const list = todaysAppts || [];
          let reportMsg = `☀️ *Resumen Matutino de Agenda (${localNow.dateStr})*\n`;
          reportMsg += `Hola ${cal.specialist_name || "Especialista"}, `;

          if (list.length === 0) {
            reportMsg += `hoy no tienes citas agendadas todavía.`;
          } else {
            reportMsg += `hoy tienes *${list.length} cita(s)* programada(s):\n\n`;
            list.forEach((a: any, idx: number) => {
              const p = new Intl.DateTimeFormat("en-CA", {
                timeZone: tz,
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
              }).format(new Date(a.start_at));
              const urgentTag = a.is_urgent ? " 🚨 URGENTE" : "";
              reportMsg += `${idx + 1}. *${formatTime12h(p)}* — ${a.patient_name} (${a.reason || a.title})${urgentTag}\n`;
            });
          }

          const repRes = await sendWhatsAppMessage(reportPhone, reportMsg, {
            tenantId: cal.tenant_id,
          });

          if (repRes.success) {
            await supabase
              .from("tenant_calendar_settings")
              .update({ last_daily_report_date: localNow.dateStr })
              .eq("tenant_id", cal.tenant_id);
            dailyReportResults.push({
              tenantId: cal.tenant_id,
              phone: reportPhone,
              appointmentsToday: list.length,
              status: "sent",
            });
          } else {
            dailyReportResults.push({
              tenantId: cal.tenant_id,
              phone: reportPhone,
              status: "failed",
              error: repRes.error,
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn("[Cron] Error procesando recordatorios/reportes de citas:", err);
  }

  return NextResponse.json({
    success: true,
    processed: followupResults.length + reminderResults.length + dailyReportResults.length,
    followups: followupResults,
    appointmentReminders: reminderResults,
    dailyReports: dailyReportResults,
  });
}
