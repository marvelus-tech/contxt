/**
 * Cycle the landing hero examples without changing the stage size.
 */

const HOLD_MS = 5200;

/**
 * @param {HTMLElement} root
 */
export function mountHeroCycle(root) {
  const scope = root.closest(".hero-shell") ?? root;
  const slides = [...root.querySelectorAll("[data-hero-slide]")];
  const status = root.querySelector("[data-hero-status]");
  const pauseBtn = scope.querySelector("[data-hero-pause]");
  const prevBtn = scope.querySelector("[data-hero-prev]");
  const nextBtn = scope.querySelector("[data-hero-next]");
  if (slides.length === 0) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let paused = reduced.matches;
  let timer = 0;
  let userPaused = false;

  const announce = (manual) => {
    if (!status || !manual) return;
    const said = slides[index]?.querySelector("[data-hero-said]")?.textContent?.trim() ?? "";
    status.textContent = said;
  };

  const show = (next, manual = false) => {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.classList.toggle("is-active", active);
      slide.setAttribute("aria-hidden", active ? "false" : "true");
    });
    announce(manual);
  };

  const stop = () => {
    window.clearTimeout(timer);
    timer = 0;
  };

  const schedule = () => {
    stop();
    if (paused || reduced.matches || slides.length < 2) return;
    timer = window.setTimeout(() => {
      show(index + 1, false);
      schedule();
    }, HOLD_MS);
  };

  const setPaused = (next) => {
    paused = next;
    userPaused = next;
    if (pauseBtn) {
      pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      pauseBtn.textContent = paused ? "Play examples" : "Pause examples";
    }
    if (paused) stop();
    else schedule();
  };

  pauseBtn?.addEventListener("click", () => setPaused(!paused));
  prevBtn?.addEventListener("click", () => {
    show(index - 1, true);
    if (!paused) schedule();
  });
  nextBtn?.addEventListener("click", () => {
    show(index + 1, true);
    if (!paused) schedule();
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
  root.addEventListener("focusin", () => {
    if (!userPaused && !reduced.matches) {
      paused = true;
      stop();
    }
  });
  root.addEventListener("focusout", (event) => {
    if (root.contains(event.relatedTarget)) return;
    if (!userPaused && !reduced.matches) {
      paused = false;
      schedule();
    }
  });

  reduced.addEventListener("change", () => {
    if (reduced.matches) setPaused(true);
  });

  show(0, false);
  if (pauseBtn) {
    pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
    pauseBtn.textContent = paused ? "Play examples" : "Pause examples";
  }
  schedule();
}
