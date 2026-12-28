/**
 * Cycle hero examples. Each example speaks first, then context assembles.
 */

const PIECE_MS = 640;
const HOLD_MS = 8200;

/**
 * @param {HTMLElement} root
 */
export function mountHeroCycle(root) {
  const scope = root.closest(".hero-shell") ?? root;
  const slides = [...root.querySelectorAll("[data-hero-slide]")];
  const status = root.querySelector("[data-hero-status]");
  const pauseBtn = scope.querySelector("[data-hero-pause]");
  if (slides.length === 0) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let paused = reduced.matches;
  let timer = 0;
  let pieceTimers = [];
  let userPaused = false;

  const clearPieces = () => {
    pieceTimers.forEach((id) => window.clearTimeout(id));
    pieceTimers = [];
  };

  const assemble = (slide, instant) => {
    clearPieces();
    const pieces = [...slide.querySelectorAll("[data-hero-piece]")];
    pieces.forEach((piece) => piece.classList.remove("is-in"));
    if (instant || reduced.matches) {
      pieces.forEach((piece) => piece.classList.add("is-in"));
      return;
    }
    pieces.forEach((piece, i) => {
      pieceTimers.push(window.setTimeout(() => piece.classList.add("is-in"), i * PIECE_MS));
    });
  };

  const announce = () => {
    if (!status) return;
    const said = slides[index]?.querySelector("[data-hero-said]")?.textContent?.trim() ?? "";
    status.textContent = said;
  };

  const show = (next) => {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.classList.toggle("is-active", active);
      slide.setAttribute("aria-hidden", active ? "false" : "true");
      if (!active) {
        slide.querySelectorAll("[data-hero-piece]").forEach((piece) => piece.classList.remove("is-in"));
      }
    });
    assemble(slides[index], paused || reduced.matches);
    announce();
  };

  const stop = () => {
    window.clearTimeout(timer);
    timer = 0;
  };

  const schedule = () => {
    stop();
    if (paused || reduced.matches || slides.length < 2) return;
    timer = window.setTimeout(() => {
      show(index + 1);
      schedule();
    }, HOLD_MS);
  };

  const setPaused = (next) => {
    paused = next;
    userPaused = next;
    if (pauseBtn) {
      pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      pauseBtn.setAttribute("aria-label", paused ? "Play examples" : "Pause examples");
      pauseBtn.dataset.paused = paused ? "true" : "false";
    }
    if (paused) {
      stop();
      assemble(slides[index], true);
    } else {
      assemble(slides[index], false);
      schedule();
    }
  };

  pauseBtn?.addEventListener("click", () => setPaused(!paused));

  root.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      show(index + 1);
      if (!paused) schedule();
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      show(index - 1);
      if (!paused) schedule();
    }
  });

  root.addEventListener("mouseenter", () => {
    if (!userPaused && !reduced.matches) {
      paused = true;
      stop();
    }
  });
  root.addEventListener("mouseleave", () => {
    if (!userPaused && !reduced.matches) {
      paused = false;
      schedule();
    }
  });

  reduced.addEventListener("change", () => {
    if (reduced.matches) setPaused(true);
  });

  show(0);
  if (pauseBtn) {
    pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
    pauseBtn.setAttribute("aria-label", paused ? "Play examples" : "Pause examples");
  }
  schedule();
}
