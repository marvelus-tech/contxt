type FetchLike = typeof fetch;

export interface TopicImageResult {
  heroImageUrl?: string;
  heroImageAlt?: string;
  heroImageCredit?: string;
  thumbWidth?: number;
  thumbHeight?: number;
}

/** Parse en.wikipedia.org/wiki/... title from a citation URL. */
export function wikipediaTitleFromSourceUrl(sourceUrl: string | null | undefined): string | null {
  if (!sourceUrl) return null;
  try {
    const url = new URL(sourceUrl);
    if (!/\.wikipedia\.org$/i.test(url.hostname)) return null;
    const segment = url.pathname.replace(/^\/wiki\//, "");
    if (!segment) return null;
    const title = decodeURIComponent(segment.replace(/_/g, " "));
    return title.trim() || null;
  } catch {
    return null;
  }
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

function commonsApiUrl(params: Record<string, string>): string {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  return url.toString();
}

type ThumbPayload = {
  source?: string;
  width?: number;
  height?: number;
};

async function fetchWikiPageThumb(
  title: string,
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<TopicImageResult | null> {
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "pageimages",
      piprop: "thumbnail",
      pithumbsize: "640",
      titles: title,
    }),
    { signal },
  );
  if (!response.ok) return null;
  const body = (await response.json()) as {
    query?: { pages?: Record<string, { title?: string; thumbnail?: ThumbPayload }> };
  };
  const pages = body.query?.pages ?? {};
  const page = Object.values(pages)[0];
  const thumb = page?.thumbnail;
  if (!thumb?.source) return null;
  return {
    heroImageUrl: thumb.source,
    heroImageAlt: page?.title ?? title,
    heroImageCredit: `Wikipedia: ${page?.title ?? title}`,
    thumbWidth: thumb.width,
    thumbHeight: thumb.height,
  };
}

async function fetchCommonsThumb(
  searchTitle: string,
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<TopicImageResult | null> {
  const searchResponse = await fetchImpl(
    commonsApiUrl({
      action: "query",
      generator: "search",
      gsrsearch: searchTitle,
      gsrlimit: "1",
      gsrnamespace: "6",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: "640",
    }),
    { signal },
  );
  if (!searchResponse.ok) return null;
  const body = (await searchResponse.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          imageinfo?: Array<{
            thumburl?: string;
            thumbwidth?: number;
            thumbheight?: number;
            extmetadata?: { Artist?: { value?: string }; Credit?: { value?: string } };
          }>;
        }
      >;
    };
  };
  const page = Object.values(body.query?.pages ?? {})[0];
  const info = page?.imageinfo?.[0];
  if (!info?.thumburl) return null;
  const artist = info.extmetadata?.Artist?.value?.replace(/<[^>]+>/g, "").trim();
  const credit = info.extmetadata?.Credit?.value?.replace(/<[^>]+>/g, "").trim();
  const creditLine = [artist, credit].filter(Boolean).join(" · ") || `Wikimedia Commons: ${page?.title ?? searchTitle}`;
  return {
    heroImageUrl: info.thumburl,
    heroImageAlt: page?.title?.replace(/^File:/, "") ?? searchTitle,
    heroImageCredit: creditLine.slice(0, 120),
    thumbWidth: info.thumbwidth,
    thumbHeight: info.thumbheight,
  };
}

export interface ResolveTopicImageOptions {
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  /** When true, skip Commons fallback (prefers-reduced-data). */
  skipCommonsFallback?: boolean;
  topicTitle?: string;
}

/**
 * Wikipedia pageimages for the cited article; Commons search on topic title as fallback.
 */
export async function resolveTopicImage(
  sourceUrl: string | null | undefined,
  options: ResolveTopicImageOptions = {},
): Promise<TopicImageResult | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const title = wikipediaTitleFromSourceUrl(sourceUrl);
  if (title) {
    const wiki = await fetchWikiPageThumb(title, fetchImpl, options.signal);
    if (wiki?.heroImageUrl) return wiki;
  }
  if (options.skipCommonsFallback) return null;
  const fallbackQuery = options.topicTitle?.trim() || title;
  if (!fallbackQuery) return null;
  return fetchCommonsThumb(fallbackQuery, fetchImpl, options.signal);
}