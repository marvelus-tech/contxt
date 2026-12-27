/**
 * Re-fetch Wikipedia intro extracts for saved facts that only echo the article title.
 */

import { cleanWikipediaSnippet, isMeaningfulFactText } from "./snippet-text.js";
import { wikipediaTitleFromUrl } from "./topic-presentation.js";

function needsFactRepair(fact) {
  const text = String(fact?.text ?? "").trim();
  const title = String(fact?.sourceTitle ?? "").trim();
  if (!text || !fact?.sourceUrl) return false;
  return !isMeaningfulFactText(text, title);
}

async function fetchExtractForTitle(title, fetchImpl) {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("prop", "extracts");
  url.searchParams.set("exintro", "1");
  url.searchParams.set("explaintext", "1");
  url.searchParams.set("redirects", "1");
  url.searchParams.set("titles", title);
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  const response = await fetchImpl(url);
  if (!response.ok) return "";
  const body = await response.json();
  const pages = body?.query?.pages ?? {};
  const page = Object.values(pages)[0];
  return String(page?.extract ?? "").trim();
}

/** @param {Array<{ facts?: { text?: string, sourceTitle?: string, sourceUrl?: string }[] }>} pages */
export async function repairCitationFactsInPages(pages, fetchImpl = fetch) {
  if (!Array.isArray(pages) || pages.length === 0) return false;
  let changed = false;
  for (const page of pages) {
    const facts = page?.facts;
    if (!Array.isArray(facts)) continue;
    for (let i = 0; i < facts.length; i += 1) {
      const fact = facts[i];
      if (!needsFactRepair(fact)) continue;
      const wikiTitle = wikipediaTitleFromUrl(fact.sourceUrl) ?? fact.sourceTitle;
      if (!wikiTitle) continue;
      try {
        const extract = await fetchExtractForTitle(wikiTitle, fetchImpl);
        const sentence = cleanWikipediaSnippet(extract, wikiTitle);
        if (sentence && isMeaningfulFactText(sentence, wikiTitle)) {
          facts[i] = { ...fact, text: sentence, sourceTitle: fact.sourceTitle ?? wikiTitle };
          changed = true;
        }
      } catch {
        /* offline */
      }
    }
  }
  return changed;
}