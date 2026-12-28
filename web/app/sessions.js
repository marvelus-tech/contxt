import { apiFetch, clearStoredSessionToken, loadApiConfig } from "./api-client.js";
import { runAuthHandoff } from "./api-session.js";

await runAuthHandoff("../app/api-config.json", { signInPath: "../app/index.html" });

const statusEl = document.getElementById("status");
const listEl = document.getElementById("session-list");
const userLine = document.getElementById("user-line");

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showStatus(message, bad = false) {
  statusEl.hidden = false;
  statusEl.textContent = message;
  statusEl.classList.toggle("is-bad", bad);
}

function visibilityNote() {
  return "Private";
}

function parseSessionDate(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const normalized = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatUpdatedAt(session) {
  const date = parseSessionDate(session?.updatedAt ?? session?.updated_at ?? session?.createdAt ?? session?.created_at);
  if (!date) return "";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

const config = await loadApiConfig("../app/api-config.json");
const apiBase = config.apiBaseUrl?.trim() ?? "";

if (!apiBase) {
  userLine.textContent = "Sign-in is not configured on this site.";
  showStatus("Open Sign in after the API URL is set in api-config.json.", true);
} else {
  const me = await apiFetch(apiBase, "/api/me").catch(() => null);
  if (!me?.authenticated) {
    const back = encodeURIComponent(`${location.pathname}${location.search}`);
    location.replace(`../app/?return=${back}`);
  } else {
    userLine.textContent = me.user?.email
      ? `Signed in as ${me.user.email}`
      : "Signed in to your account";

    const data = await apiFetch(apiBase, "/api/sessions");
    const sessions = data.sessions ?? [];
    const demoLine = document.querySelector(".sessions-demo");
    if (demoLine) demoLine.hidden = true;
    if (!sessions.length) {
      const li = document.createElement("li");
      li.className = "empty-state";
      li.innerHTML = `No saved sessions yet. <a href="./record/">Record a session</a>, or <a href="./1992-debate/">open the demo</a>.`;
      listEl.appendChild(li);
    }
    for (const s of sessions) {
      const li = document.createElement("li");
      li.className = "session-card";
      const preview = document.createElement("div");
      preview.className = "session-card__preview";
      preview.setAttribute("aria-hidden", "true");
      const letter = escapeHtml((s.title || "S").trim().slice(0, 1).toUpperCase() || "S");
      preview.innerHTML = `<span class="session-card__fallback"><span class="session-card__fallback-letter">${letter}</span></span>`;
      apiFetch(apiBase, `/api/sessions/${s.id}`)
        .then((detail) => {
          const pages = detail.snapshot?.pages ?? [];
          const image =
            pages.map((page) => page.presentation?.heroImageUrl).find(Boolean) ||
            pages.flatMap((page) => page.presentation?.images ?? []).map((item) => item?.url).find(Boolean);
          if (!image) return;
          const img = document.createElement("img");
          img.src = image;
          img.alt = "";
          img.addEventListener("error", () => {
            preview.innerHTML = `<span class="session-card__fallback"><span class="session-card__fallback-letter">${letter}</span></span>`;
          });
          preview.replaceChildren(img);
        })
        .catch(() => {});
      const open = document.createElement("a");
      open.href = `../app/session.html?id=${encodeURIComponent(s.id)}`;
      open.textContent = s.title;
      const meta = document.createElement("p");
      meta.className = "meta";
      const updated = formatUpdatedAt(s);
      meta.textContent = updated ? `Updated ${updated}` : "";
      meta.hidden = !updated;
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
      const menu = document.createElement("details");
      menu.className = "session-card__menu";
      const summary = document.createElement("summary");
      summary.setAttribute("aria-label", `More actions for ${s.title}`);
      summary.textContent = "More";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-danger";
      del.textContent = "Delete";
      del.addEventListener("click", async () => {
        if (!confirm("Delete this session from your account?")) return;
        await apiFetch(apiBase, `/api/sessions/${s.id}`, { method: "DELETE" });
        location.reload();
      });
      menu.append(summary, del);
      const share = document.createElement("button");
      share.type = "button";
      share.className = "btn-tonal";
      share.textContent = "Share";
      share.addEventListener("click", async () => {
        try {
          const data = await apiFetch(apiBase, `/api/sessions/${s.id}/share-link`, {
            method: "POST",
          });
          const token = String(data.shareToken ?? "").trim();
          if (!token) throw new Error("No share token returned.");
          const url = new URL("../app/share.html", location.href);
          url.searchParams.set("t", token);
          await navigator.clipboard.writeText(url.toString());
          showStatus("Share link copied.");
        } catch (err) {
          showStatus(err instanceof Error ? err.message : "Share link failed.", true);
        }
      });
      actions.append(rename, share, menu);
      li.append(preview, open, meta, actions);
      listEl.appendChild(li);
    }
  }
}

for (const btn of document.querySelectorAll(".view-switch__btn")) {
  btn.addEventListener("click", () => {
    const view = btn.getAttribute("data-view") === "list" ? "list" : "cards";
    listEl.classList.toggle("is-cards", view === "cards");
    listEl.classList.toggle("is-list", view === "list");
    for (const other of document.querySelectorAll(".view-switch__btn")) {
      const on = other === btn;
      other.classList.toggle("is-on", on);
      other.setAttribute("aria-pressed", on ? "true" : "false");
    }
  });
}

document.getElementById("btn-logout")?.addEventListener("click", async () => {
  if (!apiBase) return;
  await apiFetch(apiBase, "/auth/logout", { method: "POST" });
  clearStoredSessionToken(apiBase);
  location.replace("../app/");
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
  clearStoredSessionToken(apiBase);
  location.replace("../app/");
});