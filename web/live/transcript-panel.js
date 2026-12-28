/**
 * Optional live transcript overlay. Hidden by default. Closing it never
 * touches recording state.
 */

const PANEL_ID = "cntxt-transcript-sheet";

function panelCopy(mode) {
  if (mode === "saved") {
    return {
      title: "Transcript",
      status: "Saved session",
      empty: "No transcript was saved for this session.",
      hint: "This is the saved transcript.",
    };
  }
  return {
    title: "Live transcript",
    status: "Waiting for speech",
    empty: "Finished sentences appear here while CNTXT listens.",
    hint: "Closing this panel keeps recording going.",
  };
}

function ensurePanel(mode = "live") {
  let panel = document.getElementById(PANEL_ID);
  const copy = panelCopy(mode);
  if (panel) {
    panel.querySelector("#cntxt-transcript-title").textContent = copy.title;
    panel.querySelector("#cntxt-transcript-status").textContent = copy.status;
    panel.querySelector("#cntxt-transcript-empty").textContent = copy.empty;
    panel.querySelector(".transcript-sheet__hint").textContent = copy.hint;
    return panel;
  }
  panel = document.createElement("section");
  panel.id = PANEL_ID;
  panel.className = "transcript-sheet";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "false");
  panel.setAttribute("aria-labelledby", "cntxt-transcript-title");
  panel.innerHTML = `
    <div class="transcript-sheet__card">
      <header class="transcript-sheet__head">
        <h2 id="cntxt-transcript-title">${copy.title}</h2>
        <p class="transcript-sheet__status" id="cntxt-transcript-status">${copy.status}</p>
      </header>
      <div class="transcript-sheet__body" id="cntxt-transcript-body" tabindex="0">
        <p class="transcript-sheet__empty" id="cntxt-transcript-empty">${copy.empty}</p>
        <ol class="transcript-sheet__lines" id="cntxt-transcript-lines"></ol>
        <p class="transcript-sheet__partial" id="cntxt-transcript-partial" hidden></p>
      </div>
      <footer class="transcript-sheet__controls">
        <p class="transcript-sheet__hint">${copy.hint}</p>
        <button type="button" class="btn-secondary" id="cntxt-transcript-close">Close</button>
      </footer>
    </div>
  `;
  document.body.appendChild(panel);
  return panel;
}

function lineNodes(list) {
  return [...list.querySelectorAll("li")];
}

export function mountTranscriptPanel(options = {}) {
  const trigger = options.trigger ?? document.getElementById("btn-transcript");
  if (!trigger) return null;

  const mode = options.mode === "saved" ? "saved" : "live";
  const panel = ensurePanel(mode);
  const closeBtn = panel.querySelector("#cntxt-transcript-close");
  const linesEl = panel.querySelector("#cntxt-transcript-lines");
  const emptyEl = panel.querySelector("#cntxt-transcript-empty");
  const partialEl = panel.querySelector("#cntxt-transcript-partial");
  const statusEl = panel.querySelector("#cntxt-transcript-status");
  const sourceList = options.sourceList ?? document.getElementById("transcript");
  let open = false;
  let lastFocus = null;
  const seen = new Set();

  trigger.setAttribute("aria-controls", PANEL_ID);
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-haspopup", "dialog");

  function syncDockClearance() {
    const dock = document.querySelector(".record-dock") || document.querySelector(".present-nav");
    if (!dock || getComputedStyle(dock).display === "none") {
      document.documentElement.style.removeProperty("--record-dock-clearance");
      return;
    }
    const gap = 10;
    const clearance = Math.max(0, window.innerHeight - dock.getBoundingClientRect().top + gap);
    document.documentElement.style.setProperty("--record-dock-clearance", `${Math.ceil(clearance)}px`);
  }

  syncDockClearance();
  window.addEventListener("resize", syncDockClearance);
  const dock = document.querySelector(".record-dock");
  if (dock && typeof MutationObserver === "function") {
    new MutationObserver(syncDockClearance).observe(dock, { attributes: true, attributeFilter: ["class", "hidden"] });
  }

  function paintLines(lines, { animateLast = false } = {}) {
    const clean = (lines ?? []).map((line) => String(line ?? "").trim()).filter(Boolean);
    linesEl.replaceChildren();
    clean.forEach((text, index) => {
      const li = document.createElement("li");
      li.textContent = text;
      const latest = index === clean.length - 1;
      li.className = latest ? "is-latest" : "is-prior";
      const seenKey = `${index}:${text}`;
      if (animateLast && latest && !seen.has(seenKey)) {
        li.dataset.animate = "enter";
      }
      seen.add(seenKey);
      linesEl.appendChild(li);
    });
    emptyEl.hidden = clean.length > 0 || Boolean(partialEl.textContent);
    if (sourceList && sourceList !== linesEl) {
      sourceList.replaceChildren(
        ...clean.map((text) => {
          const li = document.createElement("li");
          li.textContent = text;
          return li;
        }),
      );
    }
    revealTranscriptLines(linesEl.parentElement, linesEl);
    requestAnimationFrame(() => revealTranscriptLines(linesEl.parentElement, linesEl));
  }

  function revealTranscriptLines(body, list) {
    const items = [...list.children];
    const latest = items.at(-1);
    if (!latest) {
      body.scrollTop = 0;
      return;
    }
    body.scrollTop = body.scrollHeight;
    // Snap past any line that the top edge cuts through, then keep the current line in view.
    for (let step = 0; step < items.length; step += 1) {
      const bodyBox = body.getBoundingClientRect();
      const split = items.find((item) => {
        const box = item.getBoundingClientRect();
        return box.top < bodyBox.top + 1 && box.bottom > bodyBox.top + 1;
      });
      if (!split) break;
      body.scrollTop += Math.ceil(split.getBoundingClientRect().bottom - body.getBoundingClientRect().top + 2);
    }
    const latestBox = latest.getBoundingClientRect();
    const bodyBox = body.getBoundingClientRect();
    if (latestBox.bottom > bodyBox.bottom - 1) {
      body.scrollTop += Math.ceil(latestBox.bottom - bodyBox.bottom + 2);
    }
    // At the end of the transcript, scrolling further cannot hide a cut line.
    // Lift just enough to show that prior line in full when the current line still fits.
    const after = body.getBoundingClientRect();
    const cut = items.find((item) => {
      const box = item.getBoundingClientRect();
      return box.top < after.top + 1 && box.bottom > after.top + 1;
    });
    if (cut) {
      const lift = Math.ceil(after.top - cut.getBoundingClientRect().top + 2);
      const latestAfter = latest.getBoundingClientRect();
      if (latestAfter.bottom - lift <= after.bottom + 1) {
        body.scrollTop = Math.max(0, body.scrollTop - lift);
      }
    }
  }

  function currentLines() {
    if (typeof options.getLines === "function") return options.getLines();
    if (sourceList) {
      return lineNodes(sourceList).map((node) => node.textContent ?? "");
    }
    return lineNodes(linesEl).map((node) => node.textContent ?? "");
  }

  function setOpen(next) {
    open = Boolean(next);
    panel.hidden = !open;
    document.body.classList.toggle("transcript-open", open);
    trigger.setAttribute("aria-expanded", String(open));
    trigger.classList.toggle("is-open", open);
    if (open) {
      lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : trigger;
      paintLines(currentLines());
      closeBtn?.focus({ preventScroll: true });
      requestAnimationFrame(() => revealTranscriptLines(linesEl.parentElement, linesEl));
    } else if (lastFocus) {
      lastFocus.focus();
    } else {
      trigger.focus();
    }
  }

  function setPartial(text) {
    const trimmed = String(text ?? "").trim();
    if (!trimmed) {
      partialEl.hidden = true;
      partialEl.textContent = "";
    } else {
      partialEl.hidden = false;
      partialEl.innerHTML = "";
      const words = trimmed.split(/\s+/);
      words.forEach((word, index) => {
        const span = document.createElement("span");
        span.textContent = `${word} `;
        if (index >= words.length - 3) span.className = "is-fresh";
        partialEl.appendChild(span);
      });
    }
    emptyEl.hidden = currentLines().filter(Boolean).length > 0 || Boolean(trimmed);
  }

  function setListening(state) {
    const listening = state === "listening" || state === "hearing";
    trigger.classList.toggle("is-listening", state === "listening");
    trigger.classList.toggle("is-hearing", state === "hearing");
    trigger.dataset.listen = state ?? "idle";
    if (statusEl) {
      if (mode === "saved") statusEl.textContent = "Saved session";
      else if (state === "hearing") statusEl.textContent = "Receiving speech";
      else if (state === "listening") statusEl.textContent = "Listening";
      else if (state === "paused") statusEl.textContent = "Paused";
      else statusEl.textContent = "Transcript";
    }
    const label = listening ? "Open live transcript, listening" : "Open transcript";
    trigger.setAttribute("aria-label", label);
  }

  trigger.addEventListener("click", () => setOpen(!open));
  closeBtn?.addEventListener("click", () => setOpen(false));
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  });

  if (Array.isArray(options.lines)) paintLines(options.lines);

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => open,
    setLines: (lines) => paintLines(lines, { animateLast: true }),
    appendLine(text) {
      const next = currentLines();
      next.push(text);
      paintLines(next, { animateLast: true });
    },
    setPartial,
    setListening,
    refresh: () => paintLines(currentLines(), { animateLast: true }),
  };
}
