/**
 * Transactional email over the Brevo HTTP API (https://developers.brevo.com).
 * HTTP is used instead of SMTP because Render's free plan blocks outbound SMTP ports.
 *
 * Env:
 *   BREVO_API_KEY  – API key from Brevo → SMTP & API → API keys
 *   MAIL_FROM      – verified sender address in Brevo (e.g. norma.app@gmail.com)
 *   MAIL_FROM_NAME – optional display name (defaults to "Norma")
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function isMailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY?.trim() && process.env.MAIL_FROM?.trim());
}

export async function sendMail(message: MailMessage): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim();
  if (!apiKey || !from) {
    throw new Error('Email is not configured (BREVO_API_KEY / MAIL_FROM)');
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { email: from, name: process.env.MAIL_FROM_NAME?.trim() || 'Norma' },
      to: [{ email: message.to }],
      subject: message.subject,
      textContent: message.text,
      htmlContent: message.html,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Brevo responded ${res.status}: ${body.slice(0, 300)}`);
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPasswordResetEmail(input: {
  name: string;
  link: string;
  ttlMinutes: number;
}): Omit<MailMessage, 'to'> {
  const name = escapeHtml(input.name);
  const link = escapeHtml(input.link);
  return {
    subject: 'Скидання пароля в Norma',
    text: [
      `Вітаємо, ${input.name}!`,
      '',
      'Ми отримали запит на скидання пароля до вашого акаунта Norma.',
      `Щоб встановити новий пароль, перейдіть за посиланням (діє ${input.ttlMinutes} хвилин):`,
      input.link,
      '',
      'Якщо ви не надсилали цей запит, просто проігноруйте лист — пароль залишиться без змін.',
      '',
      'Norma',
    ].join('\n'),
    html: `<!doctype html>
<html lang="uk">
  <body style="margin:0;padding:0;background:#F8F9FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#14151A;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F9FA;padding:32px 16px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:16px;border:1px solid rgba(17,24,39,0.07);">
          <tr><td style="padding:32px 32px 8px;">
            <div style="font-size:18px;font-weight:700;letter-spacing:-0.02em;">Norma</div>
          </td></tr>
          <tr><td style="padding:8px 32px 0;">
            <h1 style="margin:16px 0 8px;font-size:20px;line-height:1.3;">Скидання пароля</h1>
            <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#5E6472;">
              Вітаємо, ${name}! Ми отримали запит на скидання пароля до вашого акаунта.
              Натисніть кнопку нижче, щоб встановити новий пароль. Посилання діє ${input.ttlMinutes} хвилин і спрацює лише один раз.
            </p>
            <p style="margin:24px 0;">
              <a href="${link}" style="display:inline-block;background:#14151A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:9999px;">Встановити новий пароль</a>
            </p>
            <p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:#8E95A5;">
              Якщо кнопка не працює, скопіюйте це посилання у браузер:<br />
              <span style="word-break:break-all;color:#5E6472;">${link}</span>
            </p>
          </td></tr>
          <tr><td style="padding:16px 32px 32px;">
            <p style="margin:0;font-size:12px;line-height:1.6;color:#8E95A5;border-top:1px solid rgba(17,24,39,0.07);padding-top:16px;">
              Якщо ви не надсилали цей запит, просто проігноруйте лист — пароль залишиться без змін.
            </p>
          </td></tr>
        </table>
        <p style="margin:16px 0 0;font-size:11px;color:#8E95A5;">Norma © 2026</p>
      </td></tr>
    </table>
  </body>
</html>`,
  };
}
