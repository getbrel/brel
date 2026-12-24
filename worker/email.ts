import type { BrelEnv } from './workspace-do.js';

const EMAIL_RE = /^[^\s@<>()\\,;:"[\]]+@[^\s@<>()\\,;:"[\]]+\.[^\s@<>()\\,;:"[\]]{2,}$/;
const SAFE_HEADER_RE = /^[^\r\n]+$/;
const DEFAULT_FROM = 'Brel <support@getbrel.com>';
const DEFAULT_SMTP_HOST = 'smtp.purelymail.com';
const DEFAULT_SMTP_PORT = 465;

export interface TransactionalEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  code: string;
}

export function isEmailTransportConfigured(env: BrelEnv): boolean {
  if (typeof env.__TEST_SEND_EMAIL === 'function') return true;
  if (typeof env.RESEND_API_KEY === 'string' && env.RESEND_API_KEY.trim().length > 0) return true;
  const user = typeof env.SMTP_USER === 'string' ? env.SMTP_USER.trim() : '';
  const pass = typeof env.SMTP_PASS === 'string' ? env.SMTP_PASS.trim() : '';
  return user.length > 0 && pass.length > 0;
}

function assertCleanEmail(value: string, label: string): string {
  const trimmed = value.trim();
  if (!EMAIL_RE.test(trimmed) || trimmed.length > 254 || !SAFE_HEADER_RE.test(trimmed)) {
    throw new Error(`Invalid ${label} address.`);
  }
  return trimmed;
}

function extractEnvelopeAddress(fromHeader: string, fallback: string): string {
  const cleanFrom = fromHeader.trim();
  const angleMatch = /<([^<>]+)>/.exec(cleanFrom);
  const candidate = (angleMatch?.[1] ?? cleanFrom).trim();
  if (EMAIL_RE.test(candidate)) return candidate;
  return assertCleanEmail(fallback, 'sender');
}

function normalizeFromHeader(rawFrom: string | undefined, fallbackUser: string): string {
  const candidate = (rawFrom || '').trim() || DEFAULT_FROM;
  if (!SAFE_HEADER_RE.test(candidate)) {
    return DEFAULT_FROM;
  }
  const email = extractEnvelopeAddress(candidate, fallbackUser || 'support@getbrel.com');
  if (candidate.includes('<') && candidate.includes('>')) {
    const display = candidate.slice(0, candidate.indexOf('<')).trim().replace(/["<>\\]/g, '');
    return display ? `${display} <${email}>` : email;
  }
  return email;
}

function utf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function dotStuff(data: string): string {
  return data.replace(/\r?\n/g, '\r\n').replace(/(^|\r\n)\./g, '$1..');
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`SMTP timeout during ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

type CfSocket = {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close: () => Promise<void>;
};

type CfConnect = (
  address: { hostname: string; port: number },
  options: { secureTransport: 'on' | 'off' | 'starttls' },
) => CfSocket;

class SmtpLineReader {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private decoder = new TextDecoder();
  private buffer = '';

  constructor(readable: ReadableStream<Uint8Array>) {
    this.reader = readable.getReader();
  }

  private async readLine(): Promise<string> {
    while (true) {
      const nl = this.buffer.indexOf('\n');
      if (nl !== -1) {
        const line = this.buffer.slice(0, nl).replace(/\r$/, '');
        this.buffer = this.buffer.slice(nl + 1);
        return line;
      }
      const { value, done } = await withTimeout(this.reader.read(), 10_000, 'read');
      if (done) {
        throw new Error('SMTP connection closed unexpectedly.');
      }
      this.buffer += this.decoder.decode(value, { stream: true });
      if (this.buffer.length > 65_536) {
        throw new Error('SMTP response exceeded maximum buffer size.');
      }
    }
  }

  async readResponse(): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    while (true) {
      const line = await this.readLine();
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const code = Number.parseInt(line.slice(0, 3), 10);
        return { code, lines };
      }
      if (!/^\d{3}-/.test(line) && lines.length > 32) {
        throw new Error('Unexpected SMTP multi-line response.');
      }
    }
  }

  release(): void {
    try {
      this.reader.releaseLock();
    } catch {
      // Ignore already released readers.
    }
  }
}

async function sendViaSmtpTls(
  env: BrelEnv,
  params: { to: string; fromHeader: string; envelopeFrom: string; subject: string; text: string; html: string; appHost: string },
): Promise<void> {
  const host = (env.SMTP_HOST?.trim() || DEFAULT_SMTP_HOST).replace(/[\r\n\s]/g, '');
  const portRaw = Number(env.SMTP_PORT);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : DEFAULT_SMTP_PORT;
  const user = env.SMTP_USER?.trim() || '';
  const pass = env.SMTP_PASS?.trim() || '';
  if (!user || !pass) {
    throw new Error('EMAIL_NOT_CONFIGURED');
  }
  const ehloHost = /^[a-z0-9.-]+$/i.test(params.appHost) ? params.appHost : 'getbrel.com';

  const socketsModule = 'cloudflare:sockets';
  const mod = (await import(/* @vite-ignore */ socketsModule)) as { connect: CfConnect };
  const socket = mod.connect({ hostname: host, port }, { secureTransport: 'on' });
  const reader = new SmtpLineReader(socket.readable);
  const writer = socket.writable.getWriter();
  const encoder = new TextEncoder();

  const writeRaw = async (data: string, label: string): Promise<void> => {
    await withTimeout(writer.write(encoder.encode(data)), 10_000, label);
  };

  const expectCode = async (expected: number[], label: string): Promise<void> => {
    const res = await reader.readResponse();
    if (!expected.includes(res.code)) {
      throw new Error(`SMTP ${label} rejected (status ${res.code}).`);
    }
  };

  try {
    await expectCode([220], 'greeting');
    await writeRaw(`EHLO ${ehloHost}\r\n`, 'EHLO');
    await expectCode([250], 'EHLO');

    const authPayload = utf8ToBase64(`\u0000${user}\u0000${pass}`);
    await writeRaw(`AUTH PLAIN ${authPayload}\r\n`, 'AUTH');
    await expectCode([235], 'AUTH');

    await writeRaw(`MAIL FROM:<${params.envelopeFrom}>\r\n`, 'MAIL FROM');
    await expectCode([250], 'MAIL FROM');

    await writeRaw(`RCPT TO:<${params.to}>\r\n`, 'RCPT TO');
    await expectCode([250, 251], 'RCPT TO');

    await writeRaw('DATA\r\n', 'DATA');
    await expectCode([354], 'DATA');

    const boundary = `brel_${crypto.randomUUID().replace(/-/g, '')}`;
    const msgId = `<${crypto.randomUUID()}@${ehloHost}>`;
    const dateHeader = new Date().toUTCString();
    const cleanSubject = params.subject.replace(/[\r\n]+/g, ' ').trim();
    const mimeMessage = [
      `From: ${params.fromHeader}`,
      `To: <${params.to}>`,
      `Subject: ${cleanSubject}`,
      `Date: ${dateHeader}`,
      `Message-ID: ${msgId}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      params.text,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      params.html,
      '',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    await writeRaw(`${dotStuff(mimeMessage)}\r\n.\r\n`, 'message body');
    await expectCode([250], 'message body');

    await writeRaw('QUIT\r\n', 'QUIT').catch(() => {});
  } finally {
    reader.release();
    try {
      writer.releaseLock();
    } catch {
      // Ignore already released writers.
    }
    try {
      await socket.close();
    } catch {
      // Ignore socket close errors.
    }
  }
}

function buildSignInCodeMessage(code: string, appHost: string): { subject: string; text: string; html: string } {
  const safeHost = /^[a-z0-9.-]+$/i.test(appHost) ? appHost : 'getbrel.com';
  const subject = `Your Brel sign-in code: ${code}`;
  const text = [
    `Your Brel sign-in code is: ${code}`,
    '',
    'Enter this 6-digit code in your browser to finish signing in. It expires in 10 minutes and can only be used once.',
    '',
    `If you did not request this email, you can safely ignore it. Questions? Reply to support@getbrel.com.`,
    '',
    `— Brel (${safeHost})`,
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:32px 16px;background:#F8F6F1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#171614;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:480px;margin:0 auto;background:#FFFFFF;border:1px solid #E5DFD3;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:28px 28px 8px;">
          <div style="font-size:22px;font-weight:800;letter-spacing:-0.04em;color:#171614;">brel</div>
        </td>
      </tr>
      <tr>
        <td style="padding:8px 28px 28px;">
          <h1 style="margin:0 0 10px;font-size:20px;line-height:1.3;color:#171614;">Your sign-in code</h1>
          <p style="margin:0 0 20px;font-size:14.5px;line-height:1.55;color:#4B463F;">
            Enter this 6-digit code to finish signing in to Brel. It expires in 10 minutes and can only be used once.
          </p>
          <div style="margin:0 0 20px;padding:16px 20px;background:#E5EFE9;border:1px solid #A7F3D0;border-radius:12px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:0.24em;color:#0F5132;">
            ${code}
          </div>
          <p style="margin:0;font-size:12.5px;line-height:1.5;color:#70695F;">
            If you did not request this code, you can ignore this email. Need help? Contact
            <a href="mailto:support@getbrel.com" style="color:#0F5132;">support@getbrel.com</a>.
          </p>
        </td>
      </tr>
    </table>
    <p style="max-width:480px;margin:14px auto 0;text-align:center;font-size:12px;color:#70695F;">
      Brel · ${safeHost}
    </p>
  </body>
</html>`;

  return { subject, text, html };
}

async function deliverEmail(
  env: BrelEnv,
  params: { to: string; subject: string; text: string; html: string; appHost: string; code: string },
): Promise<void> {
  const to = assertCleanEmail(params.to, 'recipient');
  if (typeof env.__TEST_SEND_EMAIL === 'function') {
    await env.__TEST_SEND_EMAIL({ to, subject: params.subject, text: params.text, html: params.html, code: params.code });
    return;
  }

  const fromHeader = normalizeFromHeader(env.SMTP_FROM, env.SMTP_USER?.trim() || 'support@getbrel.com');
  const resendKey = env.RESEND_API_KEY?.trim() || '';
  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromHeader,
        to: [to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
    });
    if (!res.ok) {
      throw new Error(`Resend API error (status ${res.status}).`);
    }
    return;
  }

  const envelopeFrom = extractEnvelopeAddress(fromHeader, env.SMTP_USER?.trim() || 'support@getbrel.com');
  await sendViaSmtpTls(env, {
    to,
    fromHeader,
    envelopeFrom,
    subject: params.subject,
    text: params.text,
    html: params.html,
    appHost: params.appHost,
  });
}

export async function sendSignInCodeEmail(
  env: BrelEnv,
  params: { to: string; code: string; appHost: string },
): Promise<void> {
  if (!/^\d{6}$/.test(params.code)) {
    throw new Error('Invalid sign-in code.');
  }
  const { subject, text, html } = buildSignInCodeMessage(params.code, params.appHost);
  await deliverEmail(env, { to: params.to, subject, text, html, appHost: params.appHost, code: params.code });
}

export async function sendDigestEmail(
  env: BrelEnv,
  params: { to: string; subject: string; text: string; html: string; appHost: string },
): Promise<void> {
  await deliverEmail(env, { ...params, code: 'digest' });
}
