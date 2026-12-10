import { getFaqContent } from "./faq-content.js";
import { mountFaqAccordion } from "./faq-accordion.js";

/**
 * Render FAQ into `#faq-root` (or optional root). Reads paths from `data-cta-*` on the root.
 * @param {HTMLElement | null} [root]
 */
export function mountFaq(root = document.getElementById("faq-root")) {
  if (!root) return;

  const imgBase = root.dataset.imgBase ?? "assets/hero/";
  const defaultOpenId = root.dataset.defaultOpen ?? undefined;
  const { rows, defaultOpenId: resolvedDefault } = getFaqContent({
    imgBase,
    defaultOpenId,
  });

  const accordion = document.createElement("div");
  accordion.setAttribute("data-faq-accordion", "");
  root.replaceChildren(accordion);

  mountFaqAccordion(accordion, {
    rows,
    defaultOpenId: resolvedDefault,
    ctaPaths: readCtaPaths(root),
  });
}

/** @param {HTMLElement} root */
function readCtaPaths(root) {
  /** @type {Record<string, string>} */
  const paths = {};
  for (const attr of root.attributes) {
    if (!attr.name.startsWith("data-cta-")) continue;
    const key = attr.name.slice("data-cta-".length);
    if (!key || !attr.value) continue;
    paths[key] = attr.value;
  }
  return paths;
}

if (document.getElementById("faq-root")) {
  mountFaq();
}