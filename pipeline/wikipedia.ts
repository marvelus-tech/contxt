import { cleanWikipediaSnippet } from "./snippets.js";
import type { SearchHit, SearchProvider } from "./research.js";

type FetchLike = typeof fetch;

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function wikiApiUrl(params: Record<string, string>): string {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  return url.toString();
}

/** Replace unreliable search snippets with intro plain-text extracts from the article. */
export async function enrichHitsWithExtracts(
  hits: SearchHit[],
  fetchImpl: FetchLike,
): Promise<SearchHit[]> {
  const titled = hits.filter((hit) => hit.title?.trim());
  if (titled.length === 0) return hits;
  const titles = titled.map((hit) => hit.title!.trim()).slice(0, 5);
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "extracts",
      exintro: "1",
      explaintext: "1",
      redirects: "1",
      titles: titles.join("|"),
    }),
  );
  if (!response.ok) return hits;
  const body = (await response.json()) as {
    query?: { pages?: Record<string, { title?: string; extract?: string }> };
  };
  const pages = body.query?.pages ?? {};
  const extractByTitle = new Map<string, string>();
  for (const page of Object.values(pages)) {
    const title = page?.title?.trim();
    const extract = page?.extract?.trim();
    if (title && extract) extractByTitle.set(title.toLowerCase(), extract);
  }
  return hits.map((hit) => {
    const title = hit.title?.trim();
    if (!title) return hit;
    const extract = extractByTitle.get(title.toLowerCase());
    if (!extract) return hit;
    const sentence = cleanWikipediaSnippet(extract, title);
    if (!sentence) return { ...hit, content: extract };
    return { ...hit, content: sentence };
  });
}

/**
 * Free encyclopedia search. The browser can call it directly (origin=*).
 * Live microphone citations use this so the page never needs a Tavily key.
 */
export class WikipediaSearchProvider implements SearchProvider {
  readonly id = "wikipedia";

  constructor(readonly fetchImpl: FetchLike = fetch) {}

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("list", "search");
    url.searchParams.set("srsearch", query.slice(0, 300));
    url.searchParams.set("srlimit", String(Math.min(Math.max(maxResults, 1), 5)));
    url.searchParams.set("srprop", "snippet");
    url.searchParams.set("format", "json");
    url.searchParams.set("origin", "*");
    url.searchParams.set("utf8", "1");
    const response = await this.fetchImpl(url);
    if (!response.ok) throw new Error(`Wikipedia search failed: HTTP ${response.status}`);
    const body = (await response.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    };
    return (body.query?.search ?? [])
      .filter((row) => row.title)
      .map((row) => {
        const title = row.title!.replace(/ /g, "_");
        return {
          title: row.title,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
          content: stripHtml(row.snippet ?? ""),
        };
      });
  }
}