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
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function hmac(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
function makeCode(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}
function makeId(): string {
  return crypto.randomUUID();
}
function htmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[ch] || ch;
  });
}
function maskEmail(email: string): string {
  const [name = "", domain = ""] = email.split("@");
  return name.slice(0, 1) + "•••@" + domain;
}
function getSupabase() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Authentication service is unavailable");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
async function encryptionKey(): Promise<CryptoKey> {
  const raw = Deno.env.get("REGISTRATION_ENCRYPTION_KEY");
  if (!raw) throw new Error("Registration encryption is not configured");
  const bytes = fromBase64(raw);
  if (bytes.length !== 32) throw new Error("Registration encryption key must be 32 bytes");
  return crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptPassword(password: string): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), encoder.encode(password));
  return { ciphertext: toBase64(new Uint8Array(encrypted)), iv: toBase64(iv) };
}
async function decryptPassword(ciphertext: string, iv: string): Promise<string> {
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, await encryptionKey(), fromBase64(ciphertext));
  return decoder.decode(clear);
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
      to: [to],
      subject,
      text: textBody,
      html: htmlBody,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Resend registration email failed", response.status, detail.slice(0, 500));
    throw new Error(`Email delivery failed (HTTP ${response.status})`);
  }
}
async function sendRegistrationCode(to: string, code: string, deliveryId: string): Promise<void> {
  const subject = "Verify your Inket Tattoo Studio account";
  const text = "Your Inket Tattoo Studio registration code is: " + code +
    "\n\nThis code expires in 5 minutes. Enter it on the registration page to verify your email." +
    "\n\nIf you did not request an account, you can ignore this email." +
    "\n\n© " + new Date().getFullYear() + " Inket Tattoo Studio. All rights reserved.";
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.6;color:#242321;max-width:560px">' +
    '<h2 style="color:#A98A4D">Verify your email</h2>' +
    '<p>Use this one-time code to verify your email address and create your Inket Tattoo Studio account:</p>' +
    '<p style="font-size:32px;letter-spacing:8px;font-weight:700;background:#F2EBDD;padding:18px 22px;border-radius:10px;display:inline-block">' +
    code + '</p><p>This code expires in <strong>5 minutes</strong>. Never share it with anyone.</p>' +
    '<p>If you did not request an account, you can safely ignore this email.</p>' +
    '<hr style="border:0;border-top:1px solid #D8CFBC;margin:24px 0 12px">' +
    '<p style="font-size:12px;color:#625C52">© ' + new Date().getFullYear() +
    ' Inket Tattoo Studio. All rights reserved.</p></div>';
  await sendResendEmail(to, subject, text, html, `client-registration/${deliveryId}`);
}
async function sendPasswordReset(to: string, handoffUrl: string, deliveryId: string): Promise<void> {
  const subject = "Reset your Inket Tattoo Studio password";
  const text = "We received a request to reset your Inket Tattoo Studio password. Use this secure link to choose a new password:\n\n" +
    handoffUrl + "\n\nIf you did not request this, ignore this email.\n\n© " +
    new Date().getFullYear() + " Inket Tattoo Studio. All rights reserved.";
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.6;color:#242321;max-width:560px">' +
    '<h2 style="color:#A98A4D">Reset your password</h2>' +
    '<p>We received a request to reset your Inket Tattoo Studio password.</p>' +
    '<p><a href="' + htmlEscape(handoffUrl) + '" style="display:inline-block;background:#A98A4D;color:#0B0B0B;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700">Choose a new password</a></p>' +
    '<p>If you did not request this, you can safely ignore this email.</p>' +
    '<hr style="border:0;border-top:1px solid #D8CFBC;margin:24px 0 12px">' +
    '<p style="font-size:12px;color:#625C52">© ' + new Date().getFullYear() +
    ' Inket Tattoo Studio. All rights reserved.</p></div>';
  await sendResendEmail(to, subject, text, html, `password-reset/${deliveryId}`);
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

  let body: Record<string, unknown>;
  try { body = await readJsonBody(req); } catch (err) {
    if (err instanceof Error && err.message === "BODY_TOO_LARGE") return json({ error: "Request body is too large" }, 413);
    if (err instanceof Error && err.message === "INVALID_CONTENT_TYPE") return json({ error: "Content-Type must be application/json" }, 415);
    return json({ error: "Invalid request" }, 400);
  }
  const supabase = getSupabase();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const action = typeof body.action === "string" ? body.action : "";

  try {
    if (action === "begin") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 80 || password.length < 8 || password.length > 72) {
        return json({ error: "Enter a valid email and a password between 8 and 72 characters.", code: "invalid_input" }, 400);
      }
      const encrypted = await encryptPassword(password);
      const otp = makeCode();
      const saltBytes = crypto.getRandomValues(new Uint8Array(16));
      const salt = hex(saltBytes.buffer);
      const otpHash = await sha256(salt + ":" + otp);
      const ip = getClientIp(req, "email:" + email);
      const ipHash = await hmac(ip, serviceKey);
      const emailHash = await hmac(email, serviceKey);
      const privacyPolicyVersion = typeof body.privacy_policy_version === "string" ? body.privacy_policy_version : "";
      const termsVersion = typeof body.terms_version === "string" ? body.terms_version : "";
      if (privacyPolicyVersion !== "2026-12-19" || termsVersion !== "2026-12-19") {
        return json({ error: "You must accept the current Privacy Policy and Terms & Conditions before registering.", code: "legal_acceptance_required" }, 400);
      }
      const { data, error } = await supabase.rpc("registration_begin", {
        p_email: email, p_password_ciphertext: encrypted.ciphertext, p_password_iv: encrypted.iv,
        p_otp_hash: otpHash, p_otp_salt: salt, p_ip_hash: ipHash, p_email_hash: emailHash,
        p_privacy_policy_version: privacyPolicyVersion, p_terms_version: termsVersion,
      });
      if (error) {
        console.error("Registration start failed", error.message);
        return json({ error: "Could not start registration. Please try again.", code: "service_error" }, 503);
      }
      if (data?.status === "invalid_input") return json({ error: "Registration details or legal acceptance are invalid. Please refresh and accept both current documents.", code: "invalid_input" }, 400);
      if (!data || data.status === "email_exists") return json({ error: "An account with this email already exists. Please sign in or reset your password.", code: "email_exists" }, 409);
      if (data.status === "rate_limited") return json({ error: "Too many requests. Please wait before requesting another code.", code: "rate_limited" }, 429);
      if (data.status !== "otp_required" || typeof data.challenge_id !== "string" || typeof data.delivery_id !== "string") {
        return json({ error: "Could not start registration. Please try again.", code: "service_error" }, 503);
      }
      try {
        await sendRegistrationCode(email, otp, data.delivery_id);
      } catch (error) {
        console.error("Registration code delivery failed", error instanceof Error ? error.message : "Unknown error");
        return json({ error: "We could not send your verification email. Please try again shortly.", code: "email_delivery_failed" }, 503);
      }
      return json({ status: "otp_required", challenge_id: data.challenge_id, masked_email: maskEmail(email), expires_in: 300 });
    }

    if (action === "resend") {
      const challengeId = typeof body.challenge_id === "string" ? body.challenge_id : "";
      if (!/^[0-9a-f-]{36}$/i.test(challengeId)) return json({ error: "Registration session is invalid. Start again.", code: "invalid_challenge" }, 400);
      const otp = makeCode();
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
      const otpHash = await sha256(salt + ":" + otp);
      const ip = getClientIp(req, "challenge:" + challengeId);
      const ipHash = await hmac(ip, serviceKey);
      const { data, error } = await supabase.rpc("registration_resend", {
        p_challenge_id: challengeId,
        p_otp_hash: otpHash,
        p_otp_salt: salt,
        p_ip_hash: ipHash,
      });
      if (error) {
        console.error("Registration resend failed", error.message);
        return json({ error: "Could not resend the code. Please try again.", code: "service_error" }, 503);
      }
      if (!data || data.status === "rate_limited") return json({ error: "Please wait before requesting another code.", code: "rate_limited" }, 429);
      if (data.status !== "otp_required" || typeof data.email !== "string" || typeof data.delivery_id !== "string") {
        return json({ error: "Registration session expired. Please start again.", code: "expired" }, 410);
      }
      try { await sendRegistrationCode(data.email, otp, data.delivery_id); }
      catch (error) {
        console.error("Registration resend delivery failed", error instanceof Error ? error.message : "Unknown error");
        return json({ error: "We could not send the new code. Please try again shortly.", code: "email_delivery_failed" }, 503);
      }
      return json({ status: "otp_required", challenge_id: challengeId, masked_email: maskEmail(data.email), expires_in: 300 });
    }

    if (action === "verify") {
      const challengeId = typeof body.challenge_id === "string" ? body.challenge_id : "";
      const code = typeof body.code === "string" ? body.code.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(challengeId) || !/^[0-9]{6}$/.test(code)) {
        return json({ error: "Enter the six-digit verification code.", code: "invalid_code" }, 400);
      }
      const { data, error } = await supabase.rpc("registration_verify", {
        p_challenge_id: challengeId,
        p_code: code,
      });
      if (error) {
        console.error("Registration verification failed", error.message);
        return json({ error: "Could not verify your code. Please try again.", code: "service_error" }, 503);
      }
      if (!data || data.status === "expired") return json({ error: "That code has expired. Please start registration again.", code: "expired" }, 410);
      if (data.status === "attempts_exceeded") return json({ error: "Too many incorrect codes. Please request a new code.", code: "attempts_exceeded" }, 429);
      if (data.status === "invalid_code") return json({ error: "That code is incorrect. Please check it and try again.", code: "invalid_code" }, 400);
      if (data.status !== "verified" || typeof data.email !== "string") return json({ error: "Registration session is invalid. Please start again.", code: "invalid_challenge" }, 400);

      const password = await decryptPassword(data.password_ciphertext, data.password_iv);
      const { data: created, error: createError } = await supabase.auth.admin.createUser({
        email: data.email,
        password,
        email_confirm: true,
      });
      if (createError) {
        const { data: existing, error: existingError } = await supabase.rpc("registration_auth_user_confirmed", { p_email: data.email });
        if (existingError || existing !== true) {
          console.error("Verified registration could not create Auth user", createError.message);
          return json({ error: "Email verification succeeded, but account creation could not be completed. Please try again.", code: "account_creation_failed" }, 503);
        }
      }
      const { data: finished, error: finishError } = await supabase.rpc("registration_finish", { p_challenge_id: challengeId });
      if (finishError || finished !== true) {
        console.error("Registration consent could not be committed", finishError?.message || "No verified consent record was returned");
        return json({ error: "Your email is verified, but account finalization is still pending. Please submit the same verification code again.", code: "account_finalization_pending" }, 503);
      }
      return json({ status: "verified", email: data.email, user_created: Boolean(created?.user) });
    }

    if (action === "password_reset") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 80) {
        return json({ error: "Enter a valid email address.", code: "invalid_input" }, 400);
      }
      const siteUrl = Deno.env.get("APP_SITE_URL") || "https://inkettattoostudio.vercel.app/";
      const ip = getClientIp(req, "email:" + email);
      const emailHash = await hmac(email, serviceKey);
      const ipHash = await hmac(ip, serviceKey);
      const { data: allowed, error: rateError } = await supabase.rpc("registration_allow_password_reset", {
        p_email_hash: emailHash,
        p_ip_hash: ipHash,
      });
      if (rateError || allowed !== true) return json({ status: "accepted" });
      const resetRedirect = new URL(siteUrl);
      resetRedirect.searchParams.set("flow", "reset-password");
      const { data, error } = await supabase.auth.admin.generateLink({
        type: "recovery",
        email,
        options: { redirectTo: resetRedirect.toString() },
      });
      if (error) {
        // Do not disclose whether an email address belongs to an account.
        console.error("Password reset link generation failed", error.message);
        return json({ status: "accepted" });
      }
      if (!data?.properties?.hashed_token) {
        console.error("Password reset link generation returned no token hash");
        return json({ error: "Password reset is temporarily unavailable. Please try again shortly.", code: "reset_generation_failed" }, 503);
      }
      try {
          const handoffUrl = new URL(siteUrl);
          handoffUrl.searchParams.set("flow", "reset-password");
          handoffUrl.hash = new URLSearchParams({ token_hash: data.properties.hashed_token, type: "recovery" }).toString();
          await sendPasswordReset(email, handoffUrl.toString(), makeId());
        } catch (sendError) {
          console.error("Password reset email delivery failed", sendError instanceof Error ? sendError.message : "Unknown error");
          return json({ error: "We could not send the password reset email. Please try again shortly.", code: "email_delivery_failed" }, 503);
        }
      return json({ status: "accepted" });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("Client registration service error", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "The registration service is temporarily unavailable. Please try again.", code: "service_error" }, 503);
  }
});
