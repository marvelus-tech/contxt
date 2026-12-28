import { apiFetch, apiUpload, loadApiConfig } from "./api-client.js";
import { runAuthHandoff } from "./api-session.js";
import { extractPdfPagesInBrowser } from "./pdf-extract.js";

await runAuthHandoff("./api-config.json", { signInPath: "./index.html" });

const statusEl = document.getElementById("status");
const titleEl = document.getElementById("kb-title");
const metaEl = document.getElementById("kb-meta");
const listEl = document.getElementById("source-list");
const kbId = new URLSearchParams(location.search).get("id")?.trim() ?? "";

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

function statusLabel(status) {
  if (status === "ready") return "Ready";
  if (status === "crawling") return "Importing";
  if (status === "failed") return "Failed";
  if (status === "queued") return "Queued";
  return status;
}

function includedCountLabel(source) {
  const count = Number(source.pagesIncluded ?? 0);
  if (source.kind === "pdf") {
    return `${count} included section${count === 1 ? "" : "s"}`;
  }
  return `${count} included link${count === 1 ? "" : "s"}`;
}

function websiteImportStatus(source, done) {
  const included = Number(source?.pagesIncluded ?? 0);
  const found = Number(source?.pagesDiscovered ?? 0);
  const failed = Number(source?.pagesFailed ?? 0);
  const skipped = Number(source?.pagesSkipped ?? 0);
  if (!done) return `Importing. ${included} pages collected of ${found} found.`;
  const stopped = source?.error ? ` ${source.error}` : "";
  return `Included ${included}. Failed ${failed}. Skipped ${skipped}.${stopped}`;
}

function showImportProgress(source, done) {
  const wrap = document.getElementById("import-progress");
  const label = document.getElementById("import-progress-label");
  const bar = document.getElementById("import-progress-bar");
  if (!wrap || !label || !bar) return;
  const included = Number(source?.pagesIncluded ?? 0);
  const found = Math.max(Number(source?.pagesDiscovered ?? 0), included, 1);
  wrap.hidden = false;
  label.textContent = websiteImportStatus(source, done);
  bar.max = found;
  bar.value = done ? found : included;
}

function pdfFileName() {
  return document.getElementById("pdf-file-name");
}

function showPdfFile(file) {
  const label = pdfFileName();
  if (label) label.textContent = file?.name ? file.name : "No file chosen";
}

function assignPdfFile(file) {
  const input = document.getElementById("pdf-file");
  if (!(input instanceof HTMLInputElement) || !file) return;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  showPdfFile(file);
}

function renderSources(sources) {
  listEl.replaceChildren();
  if (!sources.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "No sources yet. Import a website or upload a PDF.";
    listEl.appendChild(empty);
    return;
  }
  for (const source of sources) {
    const card = document.createElement("article");
    card.className = "knowledge-source surface-card";
    const included = source.includedLinks ?? [];
    const failed = source.failedLinks ?? [];
    const failedCount = Number(source.pagesFailed ?? failed.length ?? 0);
    card.innerHTML = `
      <div class="knowledge-source__head">
        <div>
          <p class="knowledge-source__kind">${source.kind === "pdf" ? "PDF" : "Website"}</p>
          <h3>${escapeHtml(source.title)}</h3>
          <p class="meta">${escapeHtml(statusLabel(source.status))}${source.originUrl ? ` · ${escapeHtml(source.originUrl)}` : ""}</p>
        </div>
        <div class="app-actions">
          ${source.kind === "website" ? `<button type="button" class="btn-secondary" data-refresh="${escapeHtml(source.id)}">Refresh</button>` : ""}
          <button type="button" class="btn-danger" data-remove="${escapeHtml(source.id)}">Remove</button>
        </div>
      </div>
      ${source.error ? `<p class="knowledge-source__error">${escapeHtml(source.error)}</p>` : ""}
      <p class="knowledge-included">${escapeHtml(includedCountLabel(source))}</p>
      <p class="meta">${Number(source.pagesIncluded ?? 0)} included, ${failedCount} failed, ${Number(source.pagesSkipped ?? 0)} skipped</p>
      ${
        included.length
          ? `<div class="knowledge-links"><p class="knowledge-links__label">${source.kind === "pdf" ? "Included sections" : "Included links"}</p><ul>${included
              .map(
                (row) =>
                  `<li><a href="${escapeHtml(row.url)}" rel="noopener noreferrer" target="_blank">${escapeHtml(row.title || row.url)}</a><span>${escapeHtml(row.url)}</span></li>`,
              )
              .join("")}</ul></div>`
          : ""
      }
      ${
        failed.length
          ? `<div class="knowledge-links knowledge-links--fail"><p class="knowledge-links__label">Could not include</p><ul>${failed
              .map((row) => `<li><span>${escapeHtml(row.url)}</span><span>${escapeHtml(row.reason)}</span></li>`)
              .join("")}</ul></div>`
          : ""
      }
    `;
    listEl.appendChild(card);
  }
}

async function crawlUntilDone(apiBase, sourceId) {
  for (let i = 0; i < 4000; i += 1) {
    const step = await apiFetch(
      apiBase,
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/sources/${encodeURIComponent(sourceId)}/crawl-step`,
      { method: "POST", body: "{}" },
    );
    const source = step.source;
    showImportProgress(source, false);
    showStatus(websiteImportStatus(source, false));
    await loadDetail(apiBase);
    if (step.done) {
      showImportProgress(source, true);
      showStatus(websiteImportStatus(source, true), Boolean(source?.error));
      return;
    }
    if (step.busy) await new Promise((resolve) => setTimeout(resolve, 400));
  }
  showStatus("Import paused. Reload this page to continue.", false);
}

async function loadDetail(apiBase) {
  const data = await apiFetch(apiBase, `/api/knowledge-bases/${encodeURIComponent(kbId)}`);
  titleEl.textContent = data.knowledgeBase?.name ?? "Knowledge base";
  document.title = `CNTXT | ${data.knowledgeBase?.name ?? "Knowledge base"}`;
  const count = data.sources?.length ?? 0;
  metaEl.textContent = `${count} source${count === 1 ? "" : "s"} in this knowledge base`;
  renderSources(data.sources ?? []);
  return data;
}

const config = await loadApiConfig();
const apiBase = config.apiBaseUrl?.trim() ?? "";

document.getElementById("website-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = document.getElementById("website-url")?.value?.trim() ?? "";
  if (!url || !apiBase) return;
  try {
    showStatus("Starting website import.");
    const created = await apiFetch(
      apiBase,
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/sources/website`,
      { method: "POST", body: JSON.stringify({ url }) },
    );
    await crawlUntilDone(apiBase, created.source.id);
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Website import failed.", true);
  }
});

const pdfDrop = document.getElementById("pdf-drop");
const pdfInput = document.getElementById("pdf-file");
pdfInput?.addEventListener("change", () => {
  showPdfFile(pdfInput instanceof HTMLInputElement ? pdfInput.files?.[0] : null);
});
for (const type of ["dragenter", "dragover"]) {
  pdfDrop?.addEventListener(type, (event) => {
    event.preventDefault();
    pdfDrop.classList.add("is-over");
  });
}
for (const type of ["dragleave", "drop"]) {
  pdfDrop?.addEventListener(type, (event) => {
    event.preventDefault();
    pdfDrop.classList.remove("is-over");
  });
}
pdfDrop?.addEventListener("drop", (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    showStatus("Choose a PDF file.", true);
    return;
  }
  assignPdfFile(file);
});

document.getElementById("pdf-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("pdf-file");
  const file = input?.files?.[0];
  if (!file || !apiBase) return;
  try {
    showStatus("Reading PDF.");
    const body = new FormData();
    body.append("file", file);
    try {
      const extracted = await extractPdfPagesInBrowser(file);
      if (extracted.pages.length) body.append("pages", JSON.stringify(extracted.pages));
    } catch {
      // Server extraction remains the fallback for this upload.
    }
    const uploaded = await apiUpload(
      apiBase,
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/sources/pdf`,
      body,
    );
    await loadDetail(apiBase);
    if (uploaded.source?.status === "failed") {
      showStatus(uploaded.source.error ?? "This PDF has no extractable text.", true);
    } else {
      showStatus(`Added ${file.name}.`);
    }
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "PDF upload failed.", true);
  }
});

document.getElementById("btn-rename")?.addEventListener("click", async () => {
  if (!apiBase) return;
  const next = prompt("Rename this knowledge base", titleEl.textContent ?? "");
  if (!next?.trim()) return;
  try {
    await apiFetch(apiBase, `/api/knowledge-bases/${encodeURIComponent(kbId)}`, {
      method: "PATCH",
      body: JSON.stringify({ name: next.trim() }),
    });
    await loadDetail(apiBase);
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Could not rename.", true);
  }
});

document.getElementById("btn-delete")?.addEventListener("click", async () => {
  if (!apiBase) return;
  if (!confirm("Delete this knowledge base and its sources?")) return;
  try {
    await apiFetch(apiBase, `/api/knowledge-bases/${encodeURIComponent(kbId)}`, { method: "DELETE" });
    location.assign("settings.html#knowledge");
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Could not delete.", true);
  }
});

listEl?.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !apiBase) return;
  const refreshId = target.getAttribute("data-refresh");
  const removeId = target.getAttribute("data-remove");
  try {
    if (refreshId) {
      showStatus("Refreshing website.");
      await apiFetch(
        apiBase,
        `/api/knowledge-bases/${encodeURIComponent(kbId)}/sources/${encodeURIComponent(refreshId)}/refresh`,
        { method: "POST", body: "{}" },
      );
      await crawlUntilDone(apiBase, refreshId);
    }
    if (removeId) {
      if (!confirm("Remove this source?")) return;
      await apiFetch(
        apiBase,
        `/api/knowledge-bases/${encodeURIComponent(kbId)}/sources/${encodeURIComponent(removeId)}`,
        { method: "DELETE" },
      );
      await loadDetail(apiBase);
      showStatus("Source removed.");
    }
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Could not update that source.", true);
  }
});

if (!kbId) {
  showStatus("Missing knowledge base id.", true);
} else if (!apiBase) {
  showStatus("API is not configured on this site.", true);
} else {
  const me = await apiFetch(apiBase, "/api/me").catch(() => null);
  if (!me?.authenticated) {
    const back = encodeURIComponent(`/cntxt/app/knowledge-base.html?id=${kbId}`);
    location.replace(`index.html?return=${back}`);
  } else {
    try {
      const data = await loadDetail(apiBase);
      const crawling = (data.sources ?? []).find((s) => s.status === "crawling" || s.status === "queued");
      if (crawling) await crawlUntilDone(apiBase, crawling.id);
    } catch (err) {
      showStatus(err instanceof Error ? err.message : "Could not load this knowledge base.", true);
    }
  }
}
