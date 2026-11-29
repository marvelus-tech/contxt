/**
 * CORS for GitHub Pages with credentials (contxt-api).
 */

export const DEFAULT_PAGES_ORIGIN = "https://marvelus-tech.github.io";

export function allowedOrigins(extra: string | undefined): string[] {
  const fromEnv = (extra ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set([DEFAULT_PAGES_ORIGIN, ...fromEnv])];
}

export function pickAllowedOrigin(
  request: Request,
  allowed: string[],
): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  if (allowed.includes(origin)) return origin;
  try {
    const url = new URL(origin);
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function corsHeaders(
  origin: string | null,
  credentials = true,
): HeadersInit {
  if (!origin) return { vary: "Origin" };
  const headers: Record<string, string> = {
    "access-control-allow-origin": origin,
    vary: "Origin",
  };
  if (credentials) {
    headers["access-control-allow-credentials"] = "true";
  }
  return headers;
}

export function withCors(
  response: Response,
  origin: string | null,
): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(origin))) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(
  body: unknown,
  status: number,
  origin: string | null,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...corsHeaders(origin),
  });
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers.set(key, String(value));
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}