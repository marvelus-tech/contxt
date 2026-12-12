/**
 * Mount an exclusive FAQ accordion on `root` (must have `data-faq-accordion`).
 * @param {HTMLElement} root
 * @param {{
 *   rows: Array<{ id: string; title: string; bodyHtml: string; imgSrc?: string; imgAlt?: string; ctaKey?: string; ctaLabel?: string }>;
 *   defaultOpenId: string;
 *   ctaPaths?: Record<string, string>;
 * }} options
 */
export function mountFaqAccordion(root, options) {
  if (!root || !root.hasAttribute("data-faq-accordion")) {
    throw new Error("mountFaqAccordion: root must have [data-faq-accordion]");
  }

  const { rows, defaultOpenId, ctaPaths = {} } = options;
  root.classList.add("faq-accordion");
  root.replaceChildren();

  const items = rows.map((row) => createItem(row, ctaPaths));
  items.forEach((el) => root.appendChild(el));

  const buttons = items.map((item) => item.querySelector("button.faq-accordion__trigger"));
  const panels = items.map((item) => item.querySelector(".faq-accordion__panel"));

  function setOpen(targetId) {
    items.forEach((item, index) => {
      const open = item.dataset.faqId === targetId;
      const btn = buttons[index];
      const panel = panels[index];
      if (!btn || !panel) return;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      item.classList.toggle("is-open", open);
      panel.hidden = !open;
    });
  }

  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      const id = btn.closest("[data-faq-id]")?.dataset.faqId;
      if (!id) return;
      if (expanded) {
        setOpen("");
        return;
      }
      setOpen(id);
    });
  });

  const initial =
    rows.some((row) => row.id === defaultOpenId) ? defaultOpenId : rows[0]?.id ?? "";
  if (initial) setOpen(initial);
}

function createItem(row, ctaPaths) {
  const panelId = `faq-panel-${row.id}`;
  const item = document.createElement("div");
  item.className = "faq-accordion__item";
  item.dataset.faqId = row.id;

  const heading = document.createElement("h3");
  heading.className = "faq-accordion__heading";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "faq-accordion__trigger";
  trigger.id = `faq-trigger-${row.id}`;
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", panelId);

  const title = document.createElement("span");
  title.className = "faq-accordion__title";
  title.textContent = row.title;

  const toggle = document.createElement("span");
  toggle.className = "faq-accordion__toggle";
  toggle.setAttribute("aria-hidden", "true");

  trigger.append(title, toggle);
  heading.appendChild(trigger);

  const panel = document.createElement("div");
  panel.className = "faq-accordion__panel";
  panel.id = panelId;
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-labelledby", trigger.id);
  panel.hidden = true;

  const inner = document.createElement("div");
  inner.className = "faq-accordion__panel-inner";

  const copy = document.createElement("div");
  copy.className = "faq-accordion__copy";

  const body = document.createElement("div");
  body.className = "faq-accordion__body";
  body.innerHTML = row.bodyHtml;
  copy.appendChild(body);

  const href = row.ctaKey ? ctaPaths[row.ctaKey] : "";
  if (href && row.ctaLabel) {
    const cta = document.createElement("a");
    cta.className = "faq-accordion__cta";
    cta.href = href;
    cta.textContent = row.ctaLabel;
    copy.appendChild(cta);
  }

  inner.appendChild(copy);
  if (row.imgSrc) {
    const figure = document.createElement("figure");
    figure.className = "faq-accordion__figure";

    const img = document.createElement("img");
    img.className = "faq-accordion__image";
    img.src = row.imgSrc;
    img.alt = row.imgAlt ?? "";
    img.width = 640;
    img.height = 480;
    img.loading = "lazy";
    img.decoding = "async";
    figure.appendChild(img);
    inner.appendChild(figure);
    item.classList.add("has-media");
  } else {
    item.classList.add("is-copy-only");
  }
  panel.appendChild(inner);

  item.append(heading, panel);
  return item;
}