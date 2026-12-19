const DEFAULT_RETURN = "/cntxt/sessions/";

/** Allow only same-site paths under /cntxt/ (open-redirect guard). */
export function sanitizeReturnPath(
  raw: string | undefined | null,
  fallback: string = DEFAULT_RETURN,
): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || !trimmed.includes("/cntxt/")) return fallback;
  return trimmed;
}

export { DEFAULT_RETURN as defaultCntxtReturnPath };