import { createHash, randomBytes } from "node:crypto";

export function createMagicRawToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashMagicToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function magicVerifyUrl(
  apiBase: string,
  token: string,
  returnPath?: string,
): string {
  const base = apiBase.replace(/\/$/, "");
  let url = `${base}/auth/magic/verify?token=${encodeURIComponent(token)}`;
  if (returnPath) {
    url += `&return=${encodeURIComponent(returnPath)}`;
  }
  return url;
}

export interface MagicEmailPayload {
  to: string;
  verifyUrl: string;
  fromEmail: string;
}

export function magicEmailHtml(payload: MagicEmailPayload): string {
  return `<!DOCTYPE html>
<html lang="en">
<body>
  <p>Sign in to CNTXT</p>
  <p><a href="${payload.verifyUrl}">Continue to your sessions</a></p>
  <p>This link expires in 30 minutes. If you did not request it, you can ignore this email.</p>
</body>
</html>`;
}

export function magicEmailText(payload: MagicEmailPayload): string {
  return `Sign in to CNTXT\n\n${payload.verifyUrl}\n\nThis link expires in 30 minutes.`;
}

export async function sendMagicEmail(
  resendKey: string,
  payload: MagicEmailPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${resendKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: payload.fromEmail,
      to: [payload.to],
      subject: "Your CNTXT sign-in link",
      html: magicEmailHtml(payload),
      text: magicEmailText(payload),
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Resend failed (${res.status}): ${detail.slice(0, 200)}`);
  }
}

/** Generic success copy (no account enumeration). */
export const MAGIC_REQUEST_OK = {
  ok: true,
  message:
    "If that address can receive mail, we sent a sign-in link. Check your inbox and spam folder.",
};