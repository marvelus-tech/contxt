/**
 * Re-fetch Wikipedia intro extracts for saved facts that only echo the article title.
 */

import { cleanWikipediaSnippet, isMeaningfulFactText } from "./snippet-text.js";
import { factMatchesPage } from "./slide-layouts.js";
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
  if (!response.ok) return { title, extract: "" };
  const body = await response.json();
  const pages = body?.query?.pages ?? {};
  const found = Object.values(pages)[0];
  return {
    title: String(found?.title ?? title).trim(),
    extract: String(found?.extract ?? "").trim(),
  };
}

async function searchWikiTitle(query, fetchImpl) {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("list", "search");
  url.searchParams.set("srsearch", query);
  url.searchParams.set("srlimit", "5");
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  const response = await fetchImpl(url);
  if (!response.ok) return [];
  const body = await response.json();
  return (body?.query?.search ?? []).map((hit) => String(hit?.title ?? "").trim()).filter(Boolean);
}

function factFromExtract(page, articleTitle, extract) {
  if (!extract || /may refer to/i.test(extract)) return null;
  const lead = extract.split(/\n+/).find((part) => part.trim().length > 40) ?? extract;
  const sentence = cleanWikipediaSnippet(lead, articleTitle);
  if (!sentence || !isMeaningfulFactText(sentence, articleTitle)) return null;
  const fact = {
    text: sentence,
    sourceTitle: articleTitle,
    sourceUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(articleTitle.replace(/ /g, "_"))}`,
  };
  const pagePhrase = String(page?.title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const articlePhrase = String(articleTitle ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  // "University of Washington" contains the same words, but it is a different school.
  if (pagePhrase && articlePhrase !== pagePhrase && !articlePhrase.startsWith(`${pagePhrase} `)) return null;
  return factMatchesPage({ ...page, title: articleTitle }, articleTitle, fact) ? fact : null;
}

/** @param {Array<{ facts?: { text?: string, sourceTitle?: string, sourceUrl?: string }[] }>} pages */
async function fetchCorrectFact(page, fetchImpl) {
  const title = String(page?.title ?? "").trim();
  if (!title) return null;
  const direct = await fetchExtractForTitle(title, fetchImpl);
  const directFact = factFromExtract(page, direct.title || title, direct.extract);
  if (directFact) return directFact;
  for (const hit of await searchWikiTitle(title, fetchImpl)) {
    const found = await fetchExtractForTitle(hit, fetchImpl);
    const fact = factFromExtract(page, found.title || hit, found.extract);
    if (fact) return fact;
  }
  return null;
}

export async function repairCitationFactsInPages(pages, fetchImpl = fetch) {
  if (!Array.isArray(pages) || pages.length === 0) return false;
  let changed = false;
  for (const page of pages) {
    const facts = page?.facts;
    if (!Array.isArray(facts)) continue;
    const title = String(page?.title ?? "").trim();
    const mismatched = facts.some((fact) => fact?.sourceTitle && !factMatchesPage(page, title, fact));
    if (mismatched) {
      try {
        const replacement = await fetchCorrectFact(page, fetchImpl);
        if (replacement) {
          page.facts = [replacement];
          page.presentation = undefined;
          changed = true;
          continue;
        }
      } catch {
        /* offline */
      }
      const kept = facts.filter((fact) => factMatchesPage(page, title, fact));
      if (kept.length !== facts.length) {
        page.facts = kept;
        page.presentation = undefined;
        changed = true;
      }
      continue;
    }
    for (let i = 0; i < facts.length; i += 1) {
      const fact = facts[i];
      if (!needsFactRepair(fact)) continue;
      const wikiTitle = wikipediaTitleFromUrl(fact.sourceUrl) ?? fact.sourceTitle;
      if (!wikiTitle) continue;
      try {
        const found = await fetchExtractForTitle(wikiTitle, fetchImpl);
        const extract = found.extract;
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