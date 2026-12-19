import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function json(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmac(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
function makeCode(): string {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return String(n[0] % 1_000_000).padStart(6, "0");
}
function maskEmail(email: string): string {
  const parts = email.split("@");
  const name = parts[0] || "";
  const domain = parts[1] || "";
  return (name.slice(0, 1) + "•••@" + domain);
}
async function sendOtpEmail(to: string, code: string, challengeId: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("Resend email service is not configured");
  const subject = "Your Inket Tattoo Studio sign-in code";
  const text = "Your Inket Tattoo Studio verification code is: " + code +
    "\n\nThis code expires in 5 minutes. If you did not try to sign in, you can ignore this email." +
    "\n\nInket Tattoo Studio\n\n© " + new Date().getFullYear() + " Inket Tattoo Studio. All rights reserved.";
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.6;color:#242321;max-width:560px">' +
    '<h2 style="color:#A98A4D">Verify your sign-in</h2>' +
    '<p>Use this one-time code to finish signing in to your Inket Tattoo Studio client account:</p>' +
    '<p style="font-size:32px;letter-spacing:8px;font-weight:700;background:#F2EBDD;padding:18px 22px;border-radius:10px;display:inline-block">' +
    code + '</p><p>This code expires in <strong>5 minutes</strong>. Never share it with anyone.</p>' +
    '<p>If you did not try to sign in, you can safely ignore this email.</p>' +
    '<hr style="border:0;border-top:1px solid #D8CFBC;margin:24px 0 12px">' +
    '<p style="font-size:12px;color:#625C52">© ' + new Date().getFullYear() +
    ' Inket Tattoo Studio. All rights reserved.</p></div>';
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `client-login-otp/${challengeId}`,
    },
    body: JSON.stringify({
      from: "Inket Tattoo Studio <info@inkettattoo.online>",
      to: [to], subject, text, html,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Resend login OTP request failed", response.status, detail.slice(0, 500));
    throw new Error(`Resend rejected the sign-in email (HTTP ${response.status})`);
  }
}

function getClientIp(req: Request, fallback: string): string {
  // Supabase Edge Functions run behind Cloudflare. Prefer the edge-provided
  // client address; use the final proxy-added X-Forwarded-For hop only as fallback.
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  const forwarded = (req.headers.get("x-forwarded-for") || "")
    .split(",").map((part) => part.trim()).filter(Boolean).at(-1);
  const candidate = cfIp || realIp || forwarded || "";
  return candidate && candidate.length <= 64 ? candidate : fallback;
}

async function readJsonBody(req: Request, maxBytes = 16 * 1024): Promise<Record<string, unknown>> {
  const contentType = req.headers.get("content-type") || "";
  if (!/^application\\/json(?:\\s*;|$)/i.test(contentType)) throw new Error("INVALID_CONTENT_TYPE");
  const reader = req.body?.getReader();
  if (!reader) throw new Error("INVALID_BODY");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("BODY_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("INVALID_BODY");
  return parsed as Record<string, unknown>;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Authentication service is unavailable" }, 503);

  let body: Record<string, unknown>;
  try { body = await readJsonBody(req); } catch (err) {
    if (err instanceof Error && err.message === "BODY_TOO_LARGE") return json({ error: "Request body is too large" }, 413);
    if (err instanceof Error && err.message === "INVALID_CONTENT_TYPE") return json({ error: "Content-Type must be application/json" }, 415);
    return json({ error: "Invalid request" }, 400);
  }

  const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  if (body.action === "begin") {
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 80 || password.length < 8 || password.length > 72) {
      return json({ error: "Email or password is incorrect", code: "invalid_credentials" }, 401);
    }

    const otp = makeCode();
    const saltBytes = new Uint8Array(16);
    crypto.getRandomValues(saltBytes);
    const salt = hex(saltBytes.buffer);
    const otpHash = await sha256(salt + ":" + otp);
    const ip = getClientIp(req, "email:" + email.toLowerCase());
    const ipHash = await hmac(ip, serviceKey);
    const emailHash = await hmac(email.toLowerCase(), serviceKey);

    const { data, error } = await supabase.rpc("client_login_otp_begin", {
      p_email: email,
      p_password: password,
      p_otp_hash: otpHash,
      p_otp_salt: salt,
      p_ip_hash: ipHash,
      p_email_hash: emailHash,
    });
    if (error || !data || typeof data.status !== "string") {
      console.error("OTP start failed", error?.message || "Invalid RPC response");
      return json({ error: "Could not start sign-in. Please try again.", code: "service_error" }, 503);
    }
    if (data.status === "admin") return json({ status: "admin" });
    if (data.status === "email_not_confirmed") {
      return json({ error: "Please verify your email address before signing in.", code: "email_not_confirmed" }, 403);
    }
    if (data.status === "rate_limited") {
      return json({ error: "Too many attempts. Please wait a little before trying again.", code: "rate_limited" }, 429);
    }
    if (data.status !== "otp_required" || typeof data.challenge_id !== "string" || typeof data.email !== "string") {
      return json({ error: "Email or password is incorrect.", code: "invalid_credentials" }, 401);
    }

    try {
      await sendOtpEmail(data.email, otp, data.challenge_id);
    } catch (err) {
      await supabase.rpc("client_login_otp_cancel", { p_challenge_id: data.challenge_id });
      console.error("OTP email delivery failed", err instanceof Error ? err.message : "Unknown email delivery error");
      return json({ error: "We could not send the verification email. Please try again shortly.", code: "email_delivery_failed" }, 503);
    }
    return json({
      status: "otp_required",
      challenge_id: data.challenge_id,
      masked_email: maskEmail(data.email),
      expires_in: 300,
    });
  }

  if (body.action === "verify") {
    const challengeId = typeof body.challenge_id === "string" ? body.challenge_id : "";
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(challengeId) || !/^[0-9]{6}$/.test(code)) {
      return json({ error: "Enter the six-digit code from your email.", code: "invalid_code" }, 400);
    }
    const { data, error } = await supabase.rpc("client_login_otp_verify", {
      p_challenge_id: challengeId,
      p_code: code,
    });
    if (error || !data || typeof data.status !== "string") {
      console.error("OTP verification failed", error?.message || "Invalid RPC response");
      return json({ error: "Could not verify the code. Please try again.", code: "service_error" }, 503);
    }
    if (data.status === "verified") return json({ status: "verified" });
    if (data.status === "expired") {
      return json({ error: "That code has expired. Please sign in again to request a new one.", code: "expired" }, 410);
    }
    if (data.status === "attempts_exceeded") {
      return json({ error: "Too many incorrect codes. Please sign in again to request a new code.", code: "attempts_exceeded" }, 429);
    }
    return json({ error: "That code is incorrect. Please check it and try again.", code: "invalid_code" }, 400);
  }

  return json({ error: "Unknown action" }, 400);
});
