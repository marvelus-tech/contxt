import { apiFetch, loadApiConfig } from "./api-client.js";

export async function saveSnapshotToAccount(snapshot, title, transcript = []) {
  const config = await loadApiConfig();
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) {
    throw new Error("Save to account is not enabled on this site.");
  }
  const me = await apiFetch(apiBase, "/api/me");
  if (!me.authenticated) {
    const returnPath = `${location.pathname}${location.search}`;
    const signIn = new URL("../../app/index.html", location.href);
    signIn.searchParams.set("return", returnPath);
    location.assign(signIn.toString());
    return null;
  }
  const payload = {
    title,
    snapshot: {
      exportedAt: new Date().toISOString(),
      title,
      pages: snapshot.pages,
      timeline: snapshot.timeline,
      ...(transcript.length ? { transcript } : {}),
      meta: {
        pagesCreated: snapshot.pagesCreated,
        pagesUpdated: snapshot.pagesUpdated,
        researchRequests: snapshot.researchRequests,
      },
    },
  };
  const res = await apiFetch(apiBase, "/api/sessions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res;
}

/** Mint or reuse a read-only share token; returns absolute share URL on this site. */
export async function createShareLink(sessionId) {
  const config = await loadApiConfig();
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) {
    throw new Error("Share links require the account API on this site.");
  }
  const data = await apiFetch(apiBase, `/api/sessions/${encodeURIComponent(sessionId)}/share-link`, {
    method: "POST",
  });
  const token = String(data.shareToken ?? "").trim();
  if (!token) throw new Error("Share token missing from API response.");
  const shareUrl = new URL("../../app/share.html", location.href);
  shareUrl.searchParams.set("t", token);
  return shareUrl.toString();
}