import { normalizeClaim } from "../stages.js";
import { WebResearcher } from "../research.js";
import {
  CompositeResearcher,
  GoogleFactCheckResearcher,
  TavilyResearcher,
} from "../researchers.js";
import type { Claim, Fact, Topic } from "../types.js";
import { WikipediaSearchProvider } from "../wikipedia.js";

export interface LiveResearchEnv {
  TAVILY_API_KEY?: string;
  GOOGLE_FACT_CHECK_API_KEY?: string;
}

/** Wall clock for paid providers before Wikipedia fallback on the Worker. */
export const LIVE_RESEARCH_COMPOSITE_BUDGET_MS = 6_000;

async function withBudget<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("research timeout")), ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function liveClaim(text: string, topicTitle: string): { claim: Claim; topic: Topic } {
  const trimmed = text.trim();
  const claim: Claim = {
    id: "live",
    text: trimmed,
    normalized: normalizeClaim(trimmed),
    startMs: 0,
    endMs: 1,
    checkable: true,
    type: "factual",
  };
  const topic: Topic = {
    id: "topic-live",
    title: topicTitle.trim() || trimmed.slice(0, 48),
    tokens: [],
    claimIds: [],
  };
  return { claim, topic };
}

/** Server-side live research: Tavily and Fact Check when keyed, then Wikipedia. */
export async function researchLiveClaim(
  text: string,
  topicTitle: string,
  env: LiveResearchEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Fact[]> {
  const { claim, topic } = liveClaim(text, topicTitle);
  const tavilyKey = env.TAVILY_API_KEY?.trim() ?? "";
  const googleKey = env.GOOGLE_FACT_CHECK_API_KEY?.trim() ?? "";

  if (tavilyKey || googleKey) {
    const composite = new CompositeResearcher({
      ...(tavilyKey ? { tavily: new TavilyResearcher(tavilyKey, fetchImpl) } : {}),
      ...(googleKey
        ? { factCheck: new GoogleFactCheckResearcher(googleKey, fetchImpl) }
        : {}),
    });
    const fromComposite = await withBudget(
      composite.research(claim, topic),
      LIVE_RESEARCH_COMPOSITE_BUDGET_MS,
    );
    if (fromComposite && fromComposite.length > 0) return fromComposite;
  }

  const wiki = new WebResearcher({
    provider: new WikipediaSearchProvider(fetchImpl),
    maxFacts: 2,
  });
  return wiki.research(claim, topic);
}