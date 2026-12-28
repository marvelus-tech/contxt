/**
 * Assemble the team demonstration as the conversation unfolds.
 */

const STEP_MS = 1400;
const LAST_STEP = 5;

/**
 * @param {HTMLElement} root
 */
export function mountTeamAssemble(root) {
  const scope = root.closest("#team") ?? root;
  const pauseBtn = scope.querySelector("[data-team-pause]");
  const replayBtn = scope.querySelector("[data-team-replay]");
  const status = scope.querySelector("[data-team-status]");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let step = 0;
  let timer = 0;
  let started = false;
  let userPaused = false;

  const labels = [
    "Spoken line",
    "Second spoken line",
    "Cited fact",
    "Source and image",
    "Data",
    "Presentation ready",
  ];

  const render = () => {
    root.dataset.teamStep = String(step);
    root.querySelectorAll("[data-team-piece]").forEach((piece) => {
      const need = Number(piece.getAttribute("data-team-piece") || "0");
      const shown = step >= need;
      piece.classList.toggle("is-in", shown);
      piece.setAttribute("aria-hidden", shown ? "false" : "true");
    });
    if (status) status.textContent = labels[step] ?? "";
  };

  const stop = () => {
    window.clearTimeout(timer);
    timer = 0;
  };

  const tick = () => {
    stop();
    if (userPaused || reduced.matches || step >= LAST_STEP) return;
    timer = window.setTimeout(() => {
      step += 1;
      render();
      tick();
    }, STEP_MS);
  };

  const start = () => {
    if (started) return;
    started = true;
    if (reduced.matches) {
      step = LAST_STEP;
      render();
      return;
    }
    step = 0;
    render();
    tick();
  };

  pauseBtn?.addEventListener("click", () => {
    userPaused = !userPaused;
    pauseBtn.setAttribute("aria-pressed", userPaused ? "true" : "false");
    pauseBtn.textContent = userPaused ? "Play assembly" : "Pause assembly";
    if (userPaused) stop();
    else tick();
  });

  replayBtn?.addEventListener("click", () => {
    started = true;
    userPaused = false;
    if (pauseBtn) {
      pauseBtn.setAttribute("aria-pressed", "false");
      pauseBtn.textContent = "Pause assembly";
    }
    if (reduced.matches) {
      step = LAST_STEP;
      render();
      return;
    }
    step = 0;
    render();
    tick();
  });

  reduced.addEventListener("change", () => {
    if (reduced.matches) {
      stop();
      step = LAST_STEP;
      render();
    }
  });

  render();

  if (reduced.matches) {
    start();
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        start();
        observer.disconnect();
      }
    },
    { threshold: 0.35 },
  );
  observer.observe(root);
}
