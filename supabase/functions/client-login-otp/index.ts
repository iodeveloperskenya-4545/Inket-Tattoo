import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const encoder = new TextEncoder();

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
async function smtpReadResponse(conn: Deno.Conn): Promise<string> {
  const lines: string[] = [];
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
    lines.push(line);
    if (line.length >= 4 && line[3] === " ") return lines.join("\n");
    if (line.length < 4 || !/^\d{3}[- ]/.test(line)) throw new Error("Invalid SMTP response");
  }
}
async function smtpCommand(conn: Deno.Conn, command: string, expected: number[]): Promise<string> {
  await conn.write(encoder.encode(command + "\r\n"));
  const response = await smtpReadResponse(conn);
  const code = Number(response.split("\n").at(-1)?.slice(0, 3));
  if (!expected.includes(code)) throw new Error("SMTP command failed (" + code + ")");
  return response;
}
function base64(value: string): string { return btoa(value); }

async function sendOtpEmail(to: string, code: string): Promise<void> {
  const host = Deno.env.get("SMTP_HOST") || "smtp.gmail.com";
  const port = Number(Deno.env.get("SMTP_PORT") || "465");
  const username = Deno.env.get("SMTP_USER");
  const password = Deno.env.get("SMTP_PASS");
  const from = Deno.env.get("SMTP_FROM") || username;
  if (!username || !password || !from) throw new Error("SMTP configuration is incomplete");

  const conn = await Deno.connectTls({ hostname: host, port });
  try {
    const greeting = await smtpReadResponse(conn);
    if (!greeting.startsWith("220")) throw new Error("SMTP greeting failed");
    await smtpCommand(conn, "EHLO inket-tattoo.local", [250]);
    await smtpCommand(conn, "AUTH LOGIN", [334]);
    await smtpCommand(conn, base64(username), [334]);
    await smtpCommand(conn, base64(password), [235]);
    await smtpCommand(conn, "MAIL FROM:<" + from + ">", [250]);
    await smtpCommand(conn, "RCPT TO:<" + to + ">", [250, 251]);
    await smtpCommand(conn, "DATA", [354]);

    const subject = "Your Inket Tattoo Studio sign-in code";
    const textBody = "Your Inket Tattoo Studio verification code is: " + code +
      "\r\n\r\nThis code expires in 5 minutes. If you did not try to sign in, you can ignore this email." +
      "\r\n\r\nInket Tattoo Studio";
    const htmlBody = '<div style="font-family:Arial,sans-serif;line-height:1.6;color:#242321;max-width:560px">' +
      '<h2 style="color:#A98A4D">Verify your sign-in</h2>' +
      '<p>Use this one-time code to finish signing in to your Inket Tattoo Studio client account:</p>' +
      '<p style="font-size:32px;letter-spacing:8px;font-weight:700;background:#F2EBDD;padding:18px 22px;border-radius:10px;display:inline-block">' +
      code + '</p><p>This code expires in <strong>5 minutes</strong>. Never share it with anyone.</p>' +
      '<p>If you did not try to sign in, you can safely ignore this email.</p>' +
      '<hr style="border:0;border-top:1px solid #D8CFBC;margin:24px 0 12px">' +
      '<p style="font-size:12px;color:#625C52">© ' + new Date().getFullYear() +
      ' Inket Tattoo Studio. All rights reserved.</p></div>';
    const safeText = textBody.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    const safeHtml = htmlBody.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    const message = [
      "From: Inket Tattoo Studio <" + from + ">",
      "To: <" + to + ">",
      "Subject: " + subject,
      "MIME-Version: 1.0",
      'Content-Type: multipart/alternative; boundary="inket-otp-boundary"',
      "",
      "--inket-otp-boundary",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      safeText,
      "--inket-otp-boundary",
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      safeHtml,
      "--inket-otp-boundary--",
      ".",
      "",
    ].join("\r\n");
    await conn.write(encoder.encode(message));
    const accepted = await smtpReadResponse(conn);
    if (!accepted.startsWith("250")) throw new Error("SMTP did not accept the message");
    try { await smtpCommand(conn, "QUIT", [221]); } catch { /* delivery was already accepted */ }
  } finally {
    conn.close();
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Authentication service is unavailable" }, 503);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }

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
    const ip = (req.headers.get("x-forwarded-for") || req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || ("email:" + email.toLowerCase())).split(",")[0].trim();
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
      await sendOtpEmail(data.email, otp);
    } catch (err) {
      await supabase.rpc("client_login_otp_cancel", { p_challenge_id: data.challenge_id });
      console.error("OTP email delivery failed", err instanceof Error ? err.message : "Unknown SMTP error");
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
