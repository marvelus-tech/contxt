import { apiFetch, loadApiConfig } from "./api-client.js";

const statusEl = document.getElementById("status");
const listEl = document.getElementById("session-list");
const userLine = document.getElementById("user-line");

function showStatus(message, bad = false) {
  statusEl.hidden = false;
  statusEl.textContent = message;
  statusEl.classList.toggle("is-bad", bad);
}

function visibilityNote(v) {
  if (v === "pending") return "Listing request under review";
  if (v === "published") return "On the public hub";
  return "Private";
}

const config = await loadApiConfig();
const apiBase = config.apiBaseUrl?.trim() ?? "";

if (!apiBase) {
  userLine.textContent = "Sign-in is not configured on this site.";
  showStatus("Open Sign in after the API URL is set in api-config.json.", true);
} else {
  const me = await apiFetch(apiBase, "/api/me").catch(() => null);
  if (!me?.authenticated) {
    location.replace("index.html");
  } else {
    userLine.textContent = me.user?.email
      ? `Signed in as ${me.user.email}`
      : "Signed in to your account";

    const data = await apiFetch(apiBase, "/api/sessions");
    const sessions = data.sessions ?? [];
    if (!sessions.length) {
      const li = document.createElement("li");
      li.textContent = "No saved sessions yet. Record one and choose Save to my account.";
      listEl.appendChild(li);
    }
    for (const s of sessions) {
      const li = document.createElement("li");
      const open = document.createElement("a");
      open.href = `session.html?id=${encodeURIComponent(s.id)}`;
      open.textContent = s.title;
      const meta = document.createElement("p");
      meta.className = "meta";
      meta.textContent = `${visibilityNote(s.visibility)} · Updated ${s.updatedAt}`;
      const actions = document.createElement("div");
      actions.className = "app-actions";
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "btn-secondary";
      rename.textContent = "Rename";
      rename.addEventListener("click", async () => {
        const next = prompt("New title", s.title);
        if (!next?.trim()) return;
        await apiFetch(apiBase, `/api/sessions/${s.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title: next.trim() }),
        });
        location.reload();
      });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-secondary";
      del.textContent = "Delete";
      del.addEventListener("click", async () => {
        if (!confirm("Delete this session from your account?")) return;
        await apiFetch(apiBase, `/api/sessions/${s.id}`, { method: "DELETE" });
        location.reload();
      });
      const share = document.createElement("button");
      share.type = "button";
      share.className = "btn-secondary";
      share.textContent = "Copy share link";
      share.addEventListener("click", async () => {
        try {
          const data = await apiFetch(apiBase, `/api/sessions/${s.id}/share-link`, {
            method: "POST",
          });
          const token = String(data.shareToken ?? "").trim();
          if (!token) throw new Error("No share token returned.");
          const url = new URL("share.html", location.href);
          url.searchParams.set("t", token);
          await navigator.clipboard.writeText(url.toString());
          showStatus("Read-only share link copied.");
        } catch (err) {
          showStatus(err instanceof Error ? err.message : "Share link failed.", true);
        }
      });
      const pub = document.createElement("button");
      pub.type = "button";
      pub.className = "btn-secondary";
      pub.textContent = "Request public listing";
      pub.disabled = s.visibility === "pending" || s.visibility === "published";
      pub.addEventListener("click", async () => {
        const res = await apiFetch(apiBase, `/api/sessions/${s.id}/publish-request`, {
          method: "POST",
        });
        showStatus(res.message ?? "Request received.");
        pub.disabled = true;
      });
      actions.append(rename, share, del, pub);
      li.append(open, meta, actions);
      listEl.appendChild(li);
    }
  }
}

document.getElementById("btn-logout")?.addEventListener("click", async () => {
  if (!apiBase) return;
  await apiFetch(apiBase, "/auth/logout", { method: "POST" });
  location.replace("index.html");
});

document.getElementById("btn-export")?.addEventListener("click", async () => {
  if (!apiBase) return;
  try {
    const data = await apiFetch(apiBase, "/api/account/export");
    const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cntxt-export.json";
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Export failed.", true);
  }
});

document.getElementById("btn-delete-account")?.addEventListener("click", async () => {
  if (!apiBase) return;
  if (!confirm("Delete your account and all saved sessions? This cannot be undone.")) return;
  await apiFetch(apiBase, "/api/account", { method: "DELETE" });
  location.replace("index.html");
});