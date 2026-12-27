/** User-facing copy for account API failures (never raw "Failed to fetch"). */

export function friendlyApiError(cause, httpStatus) {
  const raw = cause instanceof Error ? cause.message : String(cause ?? "").trim();
  if (
    cause instanceof TypeError &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(raw)
  ) {
    return "Could not reach the account service. Check your connection and try again.";
  }
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    return "The account service is temporarily unavailable. Try again in a minute.";
  }
  if (httpStatus === 429) {
    return "Too many requests. Wait a moment and try again.";
  }
  if (raw && !/^failed to fetch$/i.test(raw)) {
    return raw;
  }
  return "Something went wrong. Try again.";
}