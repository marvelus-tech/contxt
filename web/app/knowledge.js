import { apiFetch, loadApiConfig } from "./api-client.js";
import { runAuthHandoff } from "./api-session.js";

await runAuthHandoff("./api-config.json", { signInPath: "./index.html" });

const statusEl = document.getElementById("status");
const listEl = document.getElementById("kb-list");
const userLine = document.getElementById("user-line");
const form = document.getElementById("create-form");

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

function parseUtcTimestamp(iso) {
  const raw = String(iso ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) return new Date(`${raw.replace(" ", "T")}Z`);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) return new Date(`${raw}Z`);
  return new Date(raw);
}

function formatUpdatedAt(iso) {
  try {
    const date = parseUtcTimestamp(iso);
    if (Number.isNaN(date.getTime())) return String(iso ?? "");
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return String(iso ?? "");
  }
}

function renderList(bases) {
  listEl.replaceChildren();
  if (!bases.length) {
    const li = document.createElement("li");
    li.className = "empty-state";
    li.textContent = "No knowledge bases yet. Create one, then import a website or PDF.";
    listEl.appendChild(li);
    return;
  }
  for (const base of bases) {
    const li = document.createElement("li");
    li.className = "knowledge-card";
    const sources = Number(base.sourceCount ?? 0);
    const ready = Number(base.readyCount ?? 0);
    li.innerHTML = `
      <a class="knowledge-card__title" href="knowledge-base.html?id=${encodeURIComponent(base.id)}">${escapeHtml(base.name)}</a>
      <p class="knowledge-card__meta">
        <span>${sources} source${sources === 1 ? "" : "s"} · ${ready} ready</span>
        <time datetime="${escapeHtml(base.updatedAt ?? "")}">Updated ${escapeHtml(formatUpdatedAt(base.updatedAt))}</time>
      </p>
    `;
    listEl.appendChild(li);
  }
}

const config = await loadApiConfig();
const apiBase = config.apiBaseUrl?.trim() ?? "";

if (!apiBase) {
  userLine.textContent = "Sign-in is not configured on this site.";
  showStatus("Open Sign in after the API URL is set in api-config.json.", true);
} else {
  const me = await apiFetch(apiBase, "/api/me").catch(() => null);
  if (!me?.authenticated) {
    const back = encodeURIComponent(`${location.pathname}${location.search}${location.hash}`);
    location.replace(`index.html?return=${back}`);
  } else {
    userLine.textContent = me.user?.email
      ? `Signed in as ${me.user.email}`
      : "Signed in to your account";
    try {
      const data = await apiFetch(apiBase, "/api/knowledge-bases");
      renderList(data.knowledgeBases ?? []);
    } catch (err) {
      showStatus(err instanceof Error ? err.message : "Could not load knowledge bases.", true);
    }
  }
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!apiBase) return;
  const name = document.getElementById("kb-name")?.value?.trim() ?? "";
  if (!name) return;
  try {
    const created = await apiFetch(apiBase, "/api/knowledge-bases", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    const id = created.knowledgeBase?.id;
    if (id) location.assign(`knowledge-base.html?id=${encodeURIComponent(id)}`);
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Could not create that knowledge base.", true);
  }
});
