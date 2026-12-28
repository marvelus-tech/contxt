import { apiFetch, googleStartUrl, loadApiConfig } from "./api-client.js";
import { runAuthHandoff } from "./api-session.js";

const statusEl = document.getElementById("status");
const btnGoogle = document.getElementById("btn-google");
const magicForm = document.getElementById("magic-form");

function showStatus(message, bad = false) {
  statusEl.hidden = false;
  statusEl.textContent = message;
  statusEl.classList.toggle("is-bad", bad);
}

/** @returns {string} Site path for post-auth redirect (must start with /). */
function resolveReturnPath() {
  const params = new URLSearchParams(location.search);
  const raw = (params.get("return") ?? params.get("next") ?? "").trim();
  if (raw.startsWith("/")) return raw;
  if (raw) {
    try {
      const u = new URL(raw, location.origin);
      if (u.origin === location.origin) return `${u.pathname}${u.search}`;
    } catch {
      /* ignore */
    }
  }
  if (location.pathname.includes("/cntxt/")) return "/cntxt/sessions/";
  return "/sessions/";
}

const returnPath = resolveReturnPath();

await runAuthHandoff("./api-config.json", { signInPath: "./index.html" });

const config = await loadApiConfig();
const apiBase = config.apiBaseUrl?.trim() ?? "";

if (!apiBase) {
  showStatus("Sign-in is not enabled on this site yet.", true);
  btnGoogle.setAttribute("aria-disabled", "true");
  btnGoogle.classList.add("is-disabled");
  magicForm.querySelector("button")?.setAttribute("disabled", "true");
} else {
  try {
    const me = await apiFetch(apiBase, "/api/me");
    if (me.authenticated) {
      location.replace(returnPath);
    }
  } catch {
    // not configured or offline
  }
  btnGoogle.href = googleStartUrl(apiBase, returnPath);
}

magicForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!apiBase) return;
  const email = /** @type {HTMLInputElement} */ (document.getElementById("email")).value.trim();
  try {
    const res = await apiFetch(apiBase, "/auth/magic/request", {
      method: "POST",
      body: JSON.stringify({ email, return: returnPath }),
    });
    showStatus(res.message ?? "Check your email for a sign-in link.");
  } catch (err) {
    showStatus(err instanceof Error ? err.message : "Could not send link.", true);
  }
});