import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const recentDispatches = new Map<string, number>();

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const safeOrigin = /^https?:\/\/[^/\s]+$/i.test(origin)
    ? origin
    : "https://hjfuekljjgpzdpincioj.supabase.co";
  return {
    "Access-Control-Allow-Origin": safeOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function sanitizeHeader(str: unknown, maxLen = 180): string {
  return String(str ?? "")
    .replace(/[\r\n\0\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function escHtml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtDate(d: unknown): string {
  const parsed = new Date(`${String(d || "")}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return String(d || "");
  return parsed.toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function fmtList(val: unknown): string {
  if (Array.isArray(val)) {
    return val.map((v) => String(v ?? "").trim()).filter(Boolean).join(", ") || "None";
  }
  if (typeof val === "string") {
    const s = val.trim();
    if (!s) return "None";
    if (s.startsWith("[")) {
      try {
        const arr = JSON.parse(s);
        if (Array.isArray(arr)) {
          return arr.map((v) => String(v ?? "").trim()).filter(Boolean).join(", ") || "None";
        }
      } catch (_e) {
        // Fall back to plain string
      }
    }
    return s;
  }
  return "None";
}

function checkCooldown(key: string): boolean {
  const now = Date.now();
  for (const [k, ts] of recentDispatches.entries()) {
    if (now - ts > 60_000) recentDispatches.delete(k);
  }
  const prev = recentDispatches.get(key);
  if (prev && now - prev < 20_000) return false;
  recentDispatches.set(key, now);
  return true;
}

interface SmtpConfig {
  configured: boolean;
  fromAddress: string;
  fromHeader: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
}

function getSmtpConfig(): SmtpConfig {
  const smtpUser = (Deno.env.get("SMTP_USER") || "").trim();
  const smtpPass = (Deno.env.get("SMTP_PASS") || "").trim();
  const smtpHost = (Deno.env.get("SMTP_HOST") || "smtp.gmail.com").trim();
  const smtpPort = Number(Deno.env.get("SMTP_PORT") || 465);
  const emailFromEnv = (Deno.env.get("EMAIL_FROM") || "").trim();

  if (!smtpUser || !smtpPass) {
    return {
      configured: false,
      fromAddress: "",
      fromHeader: "",
      smtpHost,
      smtpPort,
      smtpUser: "",
      smtpPass: "",
    };
  }

  const fromAddr = EMAIL_RE.test(emailFromEnv) ? emailFromEnv : smtpUser;
  return {
    configured: true,
    fromAddress: fromAddr,
    fromHeader: `Inket Tattoo Studio <${sanitizeHeader(fromAddr)}>`,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
  };
}

async function sendGmailSmtp(
  cfg: SmtpConfig,
  opts: {
    to: string;
    replyTo: string;
    subject: string;
    text: string;
    html: string;
  }
) {
  if (!cfg.configured) {
    const err = new Error(
      "Supabase Edge Function Gmail SMTP secrets (SMTP_USER and SMTP_PASS) are not configured yet."
    ) as Error & { code?: string };
    err.code = "EMAIL_NOT_CONFIGURED";
    throw err;
  }

  const safeTo = sanitizeHeader(opts.to);
  if (!EMAIL_RE.test(safeTo)) {
    throw new Error("Invalid recipient email address.");
  }
  const safeReplyTo = EMAIL_RE.test(opts.replyTo.trim())
    ? sanitizeHeader(opts.replyTo)
    : cfg.fromAddress;
  const safeSubject = sanitizeHeader(opts.subject, 200);

  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpPort === 465,
    auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
    tls: { minVersion: "TLSv1.2" },
  });

  return await transporter.sendMail({
    from: cfg.fromHeader,
    sender: cfg.fromAddress,
    to: safeTo,
    replyTo: safeReplyTo,
    subject: safeSubject,
    text: opts.text,
    html: opts.html,
    headers: {
      "X-Auto-Response-Suppress": "OOF, AutoReply",
    },
  });
}

function renderEmailShell(opts: {
  kicker: string;
  title: string;
  introHtml: string;
  sections: Array<{ heading: string; rows: Array<[string, string]> }>;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote: string;
}): string {
  const secHtml = opts.sections
    .map(
      (sec) => `
      <tr>
        <td style="padding:18px 0 0 0;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #d9c3ae;border-radius:10px;background-color:#fdf8f2;">
            <tr>
              <td style="padding:14px 18px;border-bottom:1px solid #e6d5c5;">
                <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#a3142e;font-family:Arial,sans-serif;">${escHtml(sec.heading)}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:14px 18px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  ${sec.rows
                    .map(
                      ([k, v]) => `
                    <tr>
                      <td style="padding:4px 12px 4px 0;font-size:13px;color:#5b5463;vertical-align:top;width:165px;font-family:Arial,sans-serif;">${escHtml(k)}</td>
                      <td style="padding:4px 0;font-size:14px;color:#141a33;font-weight:600;vertical-align:top;font-family:Arial,sans-serif;">${v}</td>
                    </tr>`
                    )
                    .join("")}
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    )
    .join("");

  const ctaHtml =
    opts.ctaLabel && opts.ctaUrl && /^https?:\/\//i.test(opts.ctaUrl)
      ? `<tr><td style="padding:22px 0 4px 0;"><a href="${escHtml(opts.ctaUrl)}" style="display:inline-block;background-color:#a3142e;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 22px;border-radius:999px;font-family:Arial,sans-serif;">${escHtml(opts.ctaLabel)}</a></td></tr>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#efd9c4;color:#141a33;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#efd9c4;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#f8eee3;border:1px solid #cdb39b;border-radius:14px;">
          <tr>
            <td style="padding:26px 26px 22px 26px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#a3142e;font-family:Arial,sans-serif;">${escHtml(opts.kicker)}</td>
                </tr>
                <tr>
                  <td style="padding:6px 0 10px 0;font-size:24px;line-height:1.2;font-weight:700;color:#141a33;font-family:Georgia,serif;">${escHtml(opts.title)}</td>
                </tr>
                <tr>
                  <td style="font-size:15px;line-height:1.55;color:#35394d;font-family:Arial,sans-serif;">${opts.introHtml}</td>
                </tr>
                ${secHtml}
                ${ctaHtml}
                <tr>
                  <td style="padding:20px 0 0 0;border-top:1px solid #d9c3ae;font-size:12px;line-height:1.5;color:#5b5463;font-family:Arial,sans-serif;">
                    <div style="margin-top:12px;">${escHtml(opts.footerNote)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

Deno.serve(async (req: Request) => {
  const headers = corsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    if (!supabaseUrl || !supabaseAnonKey) {
      return new Response(JSON.stringify({ error: "Supabase environment is unavailable." }), {
        status: 500,
        headers,
      });
    }

    const authHeader = req.headers.get("authorization") || "";
    if (!authHeader.toLowerCase().startsWith("bearer ")) {
      return new Response(JSON.stringify({ error: "Authentication token is required." }), {
        status: 401,
        headers,
      });
    }

    const sbUser = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await sbUser.auth.getUser();
    const user = userData?.user;
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: "Invalid or expired Supabase session." }), {
        status: 401,
        headers,
      });
    }
    if (!user.email_confirmed_at) {
      return new Response(JSON.stringify({ error: "Verified email authentication is required." }), {
        status: 403,
        headers,
      });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "").trim();
    const bookingId = String(body?.bookingId || "").trim();
    if (!UUID_RE.test(bookingId)) {
      return new Response(JSON.stringify({ error: "Invalid booking identifier." }), {
        status: 400,
        headers,
      });
    }

    const siteOriginRaw = String(body?.siteUrl || req.headers.get("origin") || "").trim();
    const siteOrigin = /^https?:\/\/[^/\s]+$/i.test(siteOriginRaw)
      ? siteOriginRaw.replace(/\/+$/, "")
      : "";

    const { data: settingRow } = await sbUser
      .from("site_settings")
      .select("value")
      .eq("key", "email")
      .maybeSingle();
    const studioSettingEmail =
      settingRow?.value && EMAIL_RE.test(String(settingRow.value).trim())
        ? String(settingRow.value).trim()
        : "";

    const cfg = getSmtpConfig();

    if (action === "notify_admin") {
      const { data: booking, error: bErr } = await sbUser
        .from("bookings")
        .select("*, profiles(*)")
        .eq("id", bookingId)
        .maybeSingle();

      if (bErr || !booking || booking.client_id !== user.id) {
        return new Response(JSON.stringify({ error: "Booking not found for this account." }), {
          status: 404,
          headers,
        });
      }

      if (!cfg.configured) {
        return new Response(
          JSON.stringify({
            configured: false,
            sent: false,
            error: "Add SMTP_USER and SMTP_PASS in Supabase Edge Function Secrets to send booking emails.",
          }),
          { status: 503, headers }
        );
      }

      if (!checkCooldown(`notify:${user.id}:${bookingId}`)) {
        return new Response(JSON.stringify({ configured: true, sent: true, deduplicated: true }), {
          status: 200,
          headers,
        });
      }

      const prof = (booking.profiles || {}) as Record<string, unknown>;
      const clientEmail = EMAIL_RE.test(String(prof.email || "").trim())
        ? String(prof.email).trim()
        : String(user.email || "").trim();

      const envAdmin = (Deno.env.get("STUDIO_ADMIN_EMAIL") || "").trim();
      const adminInbox = EMAIL_RE.test(envAdmin)
        ? envAdmin
        : studioSettingEmail || (EMAIL_RE.test(cfg.fromAddress) ? cfg.fromAddress : "inkettattooo@gmail.com");

      const dateLabel = fmtDate(booking.booking_date);
      const fullName = String(prof.full_name || "New Client").trim();
      const hasPrev =
        prof.has_previous_tattoo === true
          ? "Yes"
          : prof.has_previous_tattoo === false
          ? "No (first tattoo)"
          : "Not provided";
      const prevCount =
        prof.has_previous_tattoo === true ? String(prof.previous_tattoo_count || 1) : "0";
      const prevTypes =
        prof.has_previous_tattoo === true ? fmtList(prof.previous_tattoo_types) : "None";
      const prefStyles = fmtList(prof.preferred_styles);
      const prefPlace = fmtList(prof.preferred_placement);
      const studioUrl = siteOrigin ? `${siteOrigin}/#studio` : "";

      const subject = `New booking request: ${fullName} — ${dateLabel} at ${booking.booking_time}`;
      const text = [
        "Inket Tattoo Studio — New Booking Request",
        "",
        "SESSION DETAILS",
        `Date: ${dateLabel}`,
        `Time slot: ${booking.booking_time}`,
        `Tattoo style / type: ${booking.tattoo_type}`,
        `Size: ${booking.size}`,
        `Body placement: ${booking.placement}`,
        `Booking town / area: ${booking.town}`,
        `Client notes: ${booking.notes || "None provided"}`,
        `Status: ${booking.status}`,
        "",
        "CLIENT DETAILS",
        `Full name: ${fullName}`,
        `Phone / WhatsApp: ${prof.phone || "Not provided"}`,
        `Email: ${clientEmail || "Not provided"}`,
        `Age verification: ${prof.is_adult ? "Confirmed 18+" : "Not confirmed"}`,
        `Country: ${prof.country || "Not provided"}`,
        `City / Town: ${prof.city || "Not provided"}`,
        `Area / Neighbourhood: ${prof.area || "Not provided"}`,
        "",
        "TATTOO HISTORY & PREFERENCES",
        `Had a tattoo before: ${hasPrev}`,
        `Total previous tattoos: ${prevCount}`,
        `Previous tattoo types: ${prevTypes}`,
        `Preferred styles: ${prefStyles}`,
        `Preferred body placements: ${prefPlace}`,
        studioUrl ? `\nReview and confirm in Studio Console: ${studioUrl}` : "",
      ]
        .filter((line) => line !== undefined)
        .join("\n");

      const html = renderEmailShell({
        kicker: "Inket Tattoo Studio · New Booking Request",
        title: `${fullName} requested a session`,
        introHtml: `A verified client submitted a new booking request for <strong>${escHtml(
          dateLabel
        )} at ${escHtml(
          booking.booking_time
        )}</strong>. Reply directly to this email or review and confirm inside your Studio Console.`,
        sections: [
          {
            heading: "Session details",
            rows: [
              ["Date & time", `${escHtml(dateLabel)} at ${escHtml(booking.booking_time)}`],
              ["Tattoo style", escHtml(booking.tattoo_type)],
              ["Size", escHtml(booking.size)],
              ["Placement", escHtml(booking.placement)],
              ["Town / area", escHtml(booking.town)],
              ["Client notes", escHtml(booking.notes || "None provided")],
            ],
          },
          {
            heading: "Client identity & residence",
            rows: [
              ["Full name", escHtml(fullName)],
              ["Phone / WhatsApp", escHtml(prof.phone || "Not provided")],
              ["Email", escHtml(clientEmail || "Not provided")],
              ["Age eligibility", prof.is_adult ? "Confirmed 18+" : "Not confirmed"],
              ["Country", escHtml(prof.country || "Not provided")],
              ["City / Town", escHtml(prof.city || "Not provided")],
              ["Area / Neighbourhood", escHtml(prof.area || "Not provided")],
            ],
          },
          {
            heading: "Tattoo history & preferences",
            rows: [
              ["Previous tattoos", `${escHtml(hasPrev)} (${escHtml(prevCount)})`],
              ["Previous types", escHtml(prevTypes)],
              ["Preferred styles", escHtml(prefStyles)],
              ["Preferred placements", escHtml(prefPlace)],
            ],
          },
        ],
        ctaLabel: studioUrl ? "Open Studio Console" : "",
        ctaUrl: studioUrl,
        footerNote:
          "Sent automatically via Supabase by Inket Tattoo Studio when a verified client submits a booking request.",
      });

      await sendGmailSmtp(cfg, {
        to: adminInbox,
        replyTo: clientEmail || cfg.fromAddress,
        subject,
        text,
        html,
      });

      return new Response(
        JSON.stringify({ configured: true, sent: true, recipient: adminInbox }),
        { status: 200, headers }
      );
    }

    if (action === "confirm_client") {
      const { data: isAdmin, error: admErr } = await sbUser.rpc("is_admin");
      if (admErr || isAdmin !== true) {
        return new Response(
          JSON.stringify({ error: "Only studio administrators can send booking confirmations." }),
          { status: 403, headers }
        );
      }

      const adminMessage = String(body?.adminMessage || "").trim();
      if (!adminMessage || adminMessage.length > 2000) {
        return new Response(
          JSON.stringify({ error: "Please write confirmation instructions for the client (1–2000 characters)." }),
          { status: 400, headers }
        );
      }

      const { data: booking, error: bErr } = await sbUser
        .from("bookings")
        .select("*, profiles(*)")
        .eq("id", bookingId)
        .maybeSingle();

      if (bErr || !booking) {
        return new Response(JSON.stringify({ error: "Booking not found." }), {
          status: 404,
          headers,
        });
      }
      if (booking.status !== "confirmed") {
        return new Response(
          JSON.stringify({ error: "Booking must be confirmed before sending a confirmation email." }),
          { status: 400, headers }
        );
      }

      const prof = (booking.profiles || {}) as Record<string, unknown>;
      const clientEmail = String(prof.email || "").trim();
      if (!EMAIL_RE.test(clientEmail)) {
        return new Response(
          JSON.stringify({ error: "This client profile does not have a valid email address." }),
          { status: 400, headers }
        );
      }

      if (!cfg.configured) {
        return new Response(
          JSON.stringify({
            configured: false,
            sent: false,
            error:
              "Booking status is confirmed in Supabase, but SMTP_USER and SMTP_PASS are not set in Supabase Edge Function Secrets yet.",
          }),
          { status: 503, headers }
        );
      }

      if (!checkCooldown(`confirm:${user.id}:${bookingId}`)) {
        return new Response(JSON.stringify({ configured: true, sent: true, deduplicated: true }), {
          status: 200,
          headers,
        });
      }

      const envAdmin = (Deno.env.get("STUDIO_ADMIN_EMAIL") || "").trim();
      const studioReplyEmail =
        studioSettingEmail ||
        (EMAIL_RE.test(envAdmin)
          ? envAdmin
          : EMAIL_RE.test(cfg.fromAddress)
          ? cfg.fromAddress
          : "inkettattooo@gmail.com");

      const dateLabel = fmtDate(booking.booking_date);
      const fullName = String(prof.full_name || "Client").trim();
      const firstName = fullName.split(/\s+/)[0] || "there";
      const bookingsUrl = siteOrigin ? `${siteOrigin}/#mine` : "";

      const subject = `Your Inket Tattoo Studio session is confirmed — ${dateLabel} at ${booking.booking_time}`;
      const text = [
        `Hello ${firstName},`,
        "",
        `Good news — your tattoo appointment at Inket Tattoo Studio has been confirmed for ${dateLabel} at ${booking.booking_time}.`,
        "",
        "MESSAGE FROM INKET TATTOO STUDIO",
        adminMessage,
        "",
        "CONFIRMED APPOINTMENT DETAILS",
        `Date: ${dateLabel}`,
        `Time slot: ${booking.booking_time}`,
        `Tattoo style: ${booking.tattoo_type}`,
        `Size: ${booking.size}`,
        `Body placement: ${booking.placement}`,
        `Location: ${booking.town}`,
        "",
        `Please bring valid photo ID (18+). Reply directly to this email (${studioReplyEmail}) if you need any changes.`,
        bookingsUrl ? `View your bookings: ${bookingsUrl}` : "",
      ]
        .filter((line) => line !== undefined)
        .join("\n");

      const formattedMsgHtml = escHtml(adminMessage).replace(/\r?\n/g, "<br>");
      const html = renderEmailShell({
        kicker: "Inket Tattoo Studio · Appointment Confirmed",
        title: `Your session on ${dateLabel} is confirmed`,
        introHtml: `Hello ${escHtml(
          firstName
        )},<br><br>Your tattoo appointment with Inket Tattoo Studio has been confirmed. Below are the studio instructions and your session summary.`,
        sections: [
          {
            heading: "Message from the studio",
            rows: [
              [
                "Instructions",
                `<span style="font-weight:400;line-height:1.55;display:block;">${formattedMsgHtml}</span>`,
              ],
            ],
          },
          {
            heading: "Confirmed session summary",
            rows: [
              ["Date & time", `${escHtml(dateLabel)} at ${escHtml(booking.booking_time)}`],
              ["Tattoo style", escHtml(booking.tattoo_type)],
              ["Size", escHtml(booking.size)],
              ["Placement", escHtml(booking.placement)],
              ["Location", escHtml(booking.town)],
            ],
          },
        ],
        ctaLabel: bookingsUrl ? "View my bookings" : "",
        ctaUrl: bookingsUrl,
        footerNote: `Please bring valid photo ID (18+ required). If you have any questions, reply directly to this email (${studioReplyEmail}).`,
      });

      await sendGmailSmtp(cfg, {
        to: clientEmail,
        replyTo: studioReplyEmail,
        subject,
        text,
        html,
      });

      return new Response(
        JSON.stringify({ configured: true, sent: true, recipient: clientEmail }),
        { status: 200, headers }
      );
    }

    return new Response(JSON.stringify({ error: "Unsupported email action." }), {
      status: 400,
      headers,
    });
  } catch (err) {
    const e = err as Error & { code?: string };
    console.error("Supabase booking-emails error:", e?.message || err);
    if (e?.code === "EMAIL_NOT_CONFIGURED") {
      return new Response(
        JSON.stringify({ configured: false, sent: false, error: e.message }),
        { status: 503, headers }
      );
    }
    return new Response(
      JSON.stringify({ sent: false, error: "Could not deliver the booking email right now." }),
      { status: 502, headers }
    );
  }
});
