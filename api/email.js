// Emails go out through Brevo's web address: free servers on Render can't use the
// ordinary mail ports. Nothing is sent until BREVO_API_KEY and EMAIL_FROM are set.
export const emailReady = () => Boolean(process.env.BREVO_API_KEY && process.env.EMAIL_FROM);
export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, letter => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[letter]);

export async function sendEmail({ to, subject, html, text }) {
  if (!emailReady()) throw Object.assign(new Error("Email is not connected yet."), { status: 503, expose: true });
  let response;
  try {
    response = await fetch(process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ sender: { name: "Ray's Enterprise", email: process.env.EMAIL_FROM }, to: to.map(email => ({ email })), subject, htmlContent: html, textContent: text })
    });
  } catch {
    throw Object.assign(new Error("The email service can't be reached right now."), { status: 502, expose: true });
  }
  if (response.ok) return;
  console.error("Email service answered", response.status, (await response.text()).slice(0, 300));
  throw Object.assign(new Error(response.status === 401 ? "The email service did not accept the key. Check BREVO_API_KEY." : "The email service did not accept the email. Check the sender address."), { status: 502, expose: true });
}

export const emailPage = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f6f1e6;font-family:Arial,Helvetica,sans-serif;color:#16302f;font-size:16px;line-height:1.5">
<div style="max-width:560px;margin:0 auto;padding:28px;border-radius:18px;background:#ffffff">
<p style="margin:0;color:#0f766e;font-weight:bold">Ray's Enterprise</p><h1 style="margin:4px 0 18px;font-size:26px;line-height:1.2">${escapeHtml(title)}</h1>${body}</div></body></html>`;
