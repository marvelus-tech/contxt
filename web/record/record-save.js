import { apiFetch, loadApiConfig } from "./api-client.js";

export async function saveSnapshotToAccount(snapshot, title) {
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
      meta: {
        pagesCreated: snapshot.pagesCreated,
        pagesUpdated: snapshot.pagesUpdated,
        researchRequests: snapshot.researchRequests,
      },
    },
  };
  return apiFetch(apiBase, "/api/sessions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}