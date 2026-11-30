/**
 * Mailer service adapter
 * - Active (Render Free): Brevo v3 HTTPS API (port 443) using EMAIL_USER + BREVO_API_KEY
 * - Standby (Oracle Cloud): Gmail SMTP via Nodemailer (commented out below)
 * - Dev/Test without credentials: mock transport (no external network calls)
 */

// --- Oracle Cloud / Gmail SMTP (uncomment when migrating off Render Free) ---
// import nodemailer from "nodemailer";

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
const REQUEST_TIMEOUT_MS = 10_000;

// Lazy-load env to avoid circular dependency during test setup
let _env = null;
function getEnv() {
  if (!_env) {
    _env = import("../config/env.js").then((m) => m.env);
  }
  return _env;
}

// --- Oracle Cloud / Gmail SMTP transporter (uncomment when switching back) ---
// let cachedTransporter = null;
// let cachedTransportKey = null;
//
// function getTransporter(env) {
//   const port = env.SMTP_PORT || 587;
//   const pass = env.EMAIL_APP_PASSWORD.replace(/\s+/g, "");
//   const key = `${env.EMAIL_USER}:${port}`;
//
//   if (cachedTransporter && cachedTransportKey === key) {
//     return cachedTransporter;
//   }
//
//   cachedTransporter = nodemailer.createTransport({
//     host: "smtp.gmail.com",
//     port,
//     secure: port === 465, // true for 465 (SSL/TLS), false for 587 (STARTTLS)
//     auth: {
//       user: env.EMAIL_USER,
//       pass
//     },
//     connectionTimeout: 10_000,
//     greetingTimeout: 10_000,
//     socketTimeout: 15_000
//   });
//   cachedTransportKey = key;
//
//   return cachedTransporter;
// }

// Mock transport for tests and dev without mail credentials
const mockTransport = {
  sentEmails: [],
  async send(to, subject, html) {
    const email = { to, subject, html, sentAt: new Date() };
    this.sentEmails.push(email);
    return email;
  },
  clear() {
    this.sentEmails = [];
  }
};

export { mockTransport };

function renderEmailTemplate({ title, heading, intro, expiryNote, ctaLabel, ctaUrl, footer }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#0b0f14;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e5e7eb;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#111827;border:1px solid #1f2937;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:22px 28px;border-bottom:1px solid #1f2937;">
              <strong style="font-size:18px;letter-spacing:0.3px;color:#10b981;">CashDash</strong>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h2 style="margin:0 0 14px;font-size:20px;color:#f9fafb;">${heading}</h2>
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#d1d5db;">${intro}</p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#9ca3af;">${expiryNote}</p>
              <div style="margin:0 0 24px;">
                <a href="${ctaUrl}" style="display:inline-block;padding:12px 22px;background-color:#10b981;color:#052e16;font-weight:600;font-size:14px;text-decoration:none;border-radius:8px;">
                  ${ctaLabel}
                </a>
              </div>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#9ca3af;word-break:break-all;">
                Or copy and paste this link into your browser:<br />
                <a href="${ctaUrl}" style="color:#34d399;">${ctaUrl}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#0d131d;border-top:1px solid #1f2937;font-size:12px;color:#6b7280;">
              ${footer}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Send email via Brevo HTTPS API or mock transport
 * @param {string} to - Recipient email
 * @param {string} subject - Email subject
 * @param {string} html - HTML body
 * @param {string} [text] - Plain-text fallback
 * @returns {Promise<{ id?: string, mock?: boolean }>}
 */
async function sendEmail(to, subject, html, text) {
  const env = await getEnv();

  if (env.NODE_ENV === "test") {
    await mockTransport.send(to, subject, html);
    return { mock: true };
  }

  // --- Active: Brevo v3 HTTPS API ---
  const apiKey = env.BREVO_API_KEY?.trim();
  const senderEmail = env.EMAIL_USER?.trim();

  if (!apiKey || !senderEmail) {
    if (env.NODE_ENV === "production") {
      throw new Error("Email delivery is not configured");
    }

    await mockTransport.send(to, subject, html);
    return { mock: true };
  }

  let response;
  try {
    response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "accept": "application/json",
        "api-key": apiKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        sender: { name: "CashDash", email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        ...(text ? { textContent: text } : {})
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (err) {
    console.error(`[MAILER] Brevo network error: ${err.name || "UNKNOWN"}`);
    throw new Error(`Email send failed: ${err.name || "NETWORK_ERROR"}`);
  }

  if (!response.ok) {
    console.error(`[MAILER] Brevo error: ${response.status}`);
    throw new Error(`Email send failed: ${response.status}`);
  }

  const data = await response.json().catch(() => ({}));
  return { id: data.messageId };

  // --- Standby (Oracle Cloud): Gmail SMTP via Nodemailer ---
  // const hasSmtpConfig = Boolean(env.EMAIL_USER && env.EMAIL_APP_PASSWORD);
  //
  // if (!hasSmtpConfig) {
  //   if (env.NODE_ENV === "production") {
  //     throw new Error("Email delivery is not configured");
  //   }
  //
  //   await mockTransport.send(to, subject, html);
  //   return { mock: true };
  // }
  //
  // const from = env.MAIL_FROM || `CashDash <${env.EMAIL_USER}>`;
  // const transporter = getTransporter(env);
  //
  // try {
  //   const info = await transporter.sendMail({
  //     from,
  //     to,
  //     subject,
  //     html,
  //     text
  //   });
  //   return { id: info.messageId };
  // } catch (err) {
  //   console.error(`[MAILER] Gmail SMTP error: ${err.code || err.responseCode || "UNKNOWN"}`);
  //   throw new Error(`Email send failed: ${err.code || err.responseCode || "SMTP_ERROR"}`);
  // }
}

/**
 * Send password reset email
 * @param {string} email - Recipient email
 * @param {string} token - Raw reset token (not hashed)
 * @returns {Promise<boolean>}
 */
export async function sendPasswordResetEmail(email, token) {
  const env = await getEnv();
  const resetUrl = `${env.primaryClientUrl}/reset-password?token=${encodeURIComponent(token)}`;

  const subject = "CashDash - Password Reset Request";
  const html = renderEmailTemplate({
    title: subject,
    heading: "Password Reset Request",
    intro: "You requested a password reset for your CashDash account.",
    expiryNote: "Click the button below to choose a new password. This link expires in 15 minutes.",
    ctaLabel: "Reset Password",
    ctaUrl: resetUrl,
    footer: "If you did not request this, you can safely ignore this email."
  });
  const text = `Password Reset Request\n\nReset your CashDash password (expires in 15 minutes):\n${resetUrl}\n\nIf you did not request this, ignore this email.`;

  await sendEmail(email, subject, html, text);
  return true;
}

/**
 * Send email verification email
 * @param {string} email - Recipient email
 * @param {string} token - Raw verification token (not hashed)
 * @returns {Promise<boolean>}
 */
export async function sendVerificationEmail(email, token) {
  const env = await getEnv();
  const verifyUrl = `${env.primaryClientUrl}/verify-email?token=${encodeURIComponent(token)}`;

  const subject = "CashDash - Verify Your Email";
  const html = renderEmailTemplate({
    title: subject,
    heading: "Welcome to CashDash!",
    intro: "Please verify your email address to complete your registration.",
    expiryNote: "Click the button below to confirm your account. This link expires in 24 hours.",
    ctaLabel: "Verify Email Address",
    ctaUrl: verifyUrl,
    footer: "If you did not create an account, you can safely ignore this email."
  });
  const text = `Welcome to CashDash!\n\nVerify your email (expires in 24 hours):\n${verifyUrl}\n\nIf you did not create an account, ignore this email.`;

  await sendEmail(email, subject, html, text);
  return true;
}