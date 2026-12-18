import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-booking-worker-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function htmlEscape(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]!);
}

function formatDetails(payload: Record<string, unknown>): string {
  const fields: [string, unknown][] = [
    ["Client", payload.client_name],
    ["Email", payload.client_email],
    ["Phone", payload.client_phone],
    ["Country", payload.country],
    ["City", payload.city],
    ["Area", payload.area],
    ["Tattoo type", payload.tattoo_type],
    ["Size", payload.size],
    ["Placement", payload.placement],
    ["Town", payload.town],
    ["Preferred date", payload.booking_date],
    ["Preferred time", payload.booking_time],
    ["Additional notes", payload.notes],
  ];
  return fields.filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== "")
    .map(([label, value]) => `${label}: ${String(value)}`).join("\n");
}

async function smtpReadResponse(conn: Deno.Conn): Promise<string> {
  let response = "";
  while (true) {
    let line = "";
    while (true) {
      const one = new Uint8Array(1);
      const n = await conn.read(one);
      if (n === null) throw new Error("SMTP server closed the connection");
      if (one[0] === 10) break;
      if (one[0] !== 13) line += String.fromCharCode(one[0]);
      if (line.length > 10000) throw new Error("SMTP response line too long");
    }
    response += (response ? "\n" : "") + line;
    if (line.length >= 4 && line[3] === " ") return response;
    if (line.length < 4 || !/^\d{3}[- ]/.test(line)) throw new Error("Invalid SMTP response: " + line);
  }
}

async function smtpCommand(conn: Deno.Conn, command: string, expected: number[]): Promise<string> {
  await conn.write(encoder.encode(command + "\r\n"));
  const response = await smtpReadResponse(conn);
  const code = Number(response.slice(-response.split("\n").at(-1)!.length, -response.split("\n").at(-1)!.length + 3));
  const finalLine = response.split("\n").at(-1) ?? response;
  const finalCode = Number(finalLine.slice(0, 3));
  if (!expected.includes(finalCode)) throw new Error(`SMTP command failed (${finalCode}): ${response}`);
  return response;
}

function base64(value: string): string {
  return btoa(value);
}

async function sendResendEmail(to: string, subject: string, textBody: string, htmlBody: string, idempotencyKey: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("Resend email service is not configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: "Inket Tattoo Studio <info@inkettattoo.online>",
      to: [to], subject, text: textBody, html: htmlBody,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Resend booking email request failed", response.status, detail.slice(0, 500));
    throw new Error(`Resend rejected the booking email (HTTP ${response.status})`);
  }
}

function buildEmail(type: string, payload: Record<string, unknown>) {
  const details = formatDetails(payload);
  let subject = "";
  let heading = "";
  let intro = "";
  let extra = "";
  if (type === "admin_new_booking") {
    subject = "New tattoo booking request";
    heading = "New booking request";
    intro = "A new booking request has been submitted.";
    extra = details;
  } else if (type === "client_approved") {
    subject = "Your Inket Tattoo Studio booking is approved";
    heading = "Your booking has been approved";
    intro = "Good news! Your booking request has been approved. Our studio team will contact you for further communication and planning.";
    extra = `Booking details:\n${details}`;
  } else if (type === "client_declined") {
    subject = "Update on your Inket Tattoo Studio booking";
    heading = "An update on your booking request";
    intro = "Thank you for considering Inket Tattoo Studio. Unfortunately, we are unable to approve your booking request at this time.";
    extra = `Reason provided by the studio:\n${String(payload.decline_reason ?? "")}\n\nBooking details:\n${details}`;
  } else if (type === "client_change_requested") {
    const proposed = payload.proposed_changes && typeof payload.proposed_changes === "object"
      ? payload.proposed_changes as Record<string, unknown> : {};
    const labels: Record<string, string> = {
      tattoo_type: "Tattoo type", size: "Size", placement: "Placement",
      town: "Town", booking_date: "Proposed date", booking_time: "Proposed time", notes: "Additional notes",
    };
    const proposedDetails = Object.entries(proposed)
      .filter(([key, value]) => key in labels && value !== null && value !== undefined && String(value).trim() !== "")
      .map(([key, value]) => `${labels[key]}: ${String(value)}`).join("\\n");
    subject = "Action required: booking change requested by Inket Tattoo Studio";
    heading = "A change has been requested for your booking";
    intro = "Our studio has requested an adjustment to your confirmed booking. Your existing booking details remain unchanged unless you accept this request in your client portal.";
    extra = `Message from the studio:\\n${String(payload.admin_message ?? "")}\\n\\nProposed changes:\\n${proposedDetails}\\n\\nTo respond, log in to your Inket Tattoo Studio client portal, open this booking, review the proposed changes, and select “Accept Change Request”. Do not reply to this email to accept. Your booking will remain as it is until you accept in the portal.\\n\\nCurrent booking details:\\n${details}`;
  } else if (type === "client_change_request_declined") {
    subject = "Your Inket Tattoo Studio booking was removed";
    heading = "Your booking has been removed";
    intro = "You declined the studio's proposed changes, so your booking has been deleted from our booking system.";
    extra = `Please contact Inket Tattoo Studio at inkettattooo@gmail.com with your preferred date and time for when you would like your tattoo done. Our team will discuss the next steps with you.\\n\\nPrevious booking details:\\n${details}`;
  } else if (type === "client_cancelled") {
    subject = "Your Inket Tattoo Studio booking has been cancelled";
    heading = "Your booking has been removed";
    intro = "Your booking was cancelled and removed from the studio booking system.";
    extra = `Please contact Inket Tattoo Studio at inkettattooo@gmail.com with your preferred date and time or your tattoo plan. Our team will discuss the next steps with you.\\n\\nPrevious booking details:\\n${details}`;
  } else if (type === "admin_client_cancelled") {
    subject = "Client cancelled a tattoo booking";
    heading = "A client cancelled their booking";
    intro = "A client cancelled their booking. The booking has been deleted from the active booking list.";
    extra = `Client and deleted booking details:\\n${details}`;
  } else if (type === "admin_change_request_declined") {
    subject = "Client declined booking change request — booking deleted";
    heading = "A client declined a booking change request";
    intro = "The client declined the proposed changes. The entire booking has been permanently deleted from the bookings table.";
    extra = `Client and deleted booking details:\\n${details}\\n\\nStudio message:\\n${String(payload.admin_message ?? "")}\\n\\nProposed changes declined:\\n${JSON.stringify(payload.proposed_changes ?? {}, null, 2)}\\n\\nThe client has been instructed to email inkettattooo@gmail.com with their preferred date and time.`;
  } else {
    throw new Error("Unsupported notification type");
  }
  const clientEmail = type === "client_approved" || type === "client_declined" || type === "client_change_requested" || type === "client_change_request_declined" || type === "client_cancelled";
  const copyright = `© ${new Date().getFullYear()} Inket Tattoo Studio. All rights reserved.`;
  const textBody = `${heading}\n\n${intro}\n\n${extra}\n\nInket Tattoo Studio${clientEmail ? `\n\n${copyright}` : ""}`;
  const htmlBody = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#222;max-width:640px"><h2>${htmlEscape(heading)}</h2><p>${htmlEscape(intro)}</p>${type === "client_declined" ? `<p><strong>Reason provided by the studio:</strong><br>${htmlEscape(payload.decline_reason).replace(/\n/g, "<br>")}</p>` : ""}${type === "client_change_requested" ? (() => { const proposed = payload.proposed_changes && typeof payload.proposed_changes === "object" ? payload.proposed_changes as Record<string, unknown> : {}; const labels: Record<string,string> = {tattoo_type:"Tattoo type",size:"Size",placement:"Placement",town:"Town",booking_date:"Proposed date",booking_time:"Proposed time",notes:"Additional notes"}; const proposedText = Object.entries(proposed).filter(([key,value]) => key in labels && value !== null && value !== undefined && String(value).trim() !== "").map(([key,value]) => `${labels[key]}: ${String(value)}`).join("\\n"); return `<p><strong>Message from the studio:</strong><br>${htmlEscape(payload.admin_message).replace(/\\n/g, "<br>")}</p><h3>Proposed changes</h3><pre style="white-space:pre-wrap;font-family:Arial,sans-serif;background:#f6f6f6;padding:16px;border-radius:8px">${htmlEscape(proposedText)}</pre><p>To respond, log in to your Inket Tattoo Studio client portal, open this booking, review the proposed changes, and select <strong>Accept Change Request</strong>. Do not reply to this email to accept. Your current booking remains unchanged until you accept in the portal.</p>` })() : ""}${type === "client_change_request_declined" ? `<p>Please contact the studio at <a href="mailto:inkettattooo@gmail.com">inkettattooo@gmail.com</a> with your preferred date and time for when you would like your tattoo done.</p>` : ""}${type === "client_cancelled" ? `<p>Please contact the studio at <a href="mailto:inkettattooo@gmail.com">inkettattooo@gmail.com</a> with your preferred date and time or tattoo plan. Our team will discuss the next steps with you.</p>` : ""}${type === "admin_client_cancelled" ? `<p>The client cancelled the booking and it has been removed from the active booking list.</p>` : ""}${type === "admin_change_request_declined" ? `<p>The client declined the proposed changes and the entire booking has been permanently deleted.</p><p><strong>Studio message:</strong><br>${htmlEscape(payload.admin_message)}</p><h3>Proposed changes declined</h3><pre style="white-space:pre-wrap">${htmlEscape(JSON.stringify(payload.proposed_changes ?? {}, null, 2))}</pre><p>The client has been instructed to email inkettattooo@gmail.com with their preferred date and time.</p>` : ""}<h3>${type === "client_change_requested" ? "Current booking details" : "Booking details"}</h3><pre style="white-space:pre-wrap;font-family:Arial,sans-serif;background:#f6f6f6;padding:16px;border-radius:8px">${htmlEscape(details)}</pre><p>Inket Tattoo Studio</p>${clientEmail ? `<hr style="border:0;border-top:1px solid #e5e5e5;margin:24px 0 12px"><p style="font-size:12px;color:#777;margin:0">${htmlEscape(copyright)}</p>` : ""}</div>`;
  return { subject, textBody, htmlBody };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });

  const expectedSecret = Deno.env.get("BOOKING_EMAIL_WEBHOOK_SECRET");
  const suppliedSecret = req.headers.get("x-booking-worker-secret");
  if (!expectedSecret || !suppliedSecret || suppliedSecret !== expectedSecret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
  if (!supabaseUrl || !serviceKey) {
    return Response.json({ error: "Supabase service credentials are unavailable" }, { status: 500, headers: corsHeaders });
  }

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const results: { id: string; status: string; error?: string }[] = [];
  try {
    const { data: jobs, error: listError } = await supabase
      .from("booking_email_outbox")
      .select("id, notification_type, recipient, payload, status, attempts, updated_at")
      .or(`status.in.(pending,failed),and(status.eq.processing,updated_at.lt.${new Date(Date.now() - 5 * 60 * 1000).toISOString()})`)
      .lt("attempts", 5)
      .order("created_at", { ascending: true })
      .limit(10);
    if (listError) throw listError;

    for (const job of jobs ?? []) {
      const { data: claimed, error: claimError } = await supabase
        .from("booking_email_outbox")
        .update({ status: "processing", attempts: job.attempts + 1, last_error: null, updated_at: new Date().toISOString() })
        .eq("id", job.id)
        .eq("status", job.status)
        .select("id")
        .maybeSingle();
      if (claimError) {
        results.push({ id: job.id, status: "claim_failed", error: claimError.message });
        continue;
      }
      if (!claimed) continue;

      try {
        const { subject, textBody, htmlBody } = buildEmail(job.notification_type, job.payload ?? {});
        await sendResendEmail(job.recipient, subject, textBody, htmlBody, `booking-outbox/${job.id}`);
        const { error: sentError } = await supabase.from("booking_email_outbox")
          .update({ status: "sent", sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
          .eq("id", job.id);
        if (sentError) throw sentError;
        results.push({ id: job.id, status: "sent" });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await supabase.from("booking_email_outbox")
          .update({ status: "failed", last_error: message.slice(0, 1000), updated_at: new Date().toISOString() })
          .eq("id", job.id);
        results.push({ id: job.id, status: "failed", error: message });
      }
    }
    return Response.json({ processed: results.length, results }, { status: 200, headers: corsHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 500, headers: corsHeaders });
  }
});
