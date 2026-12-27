import type { Claim, Fact, Researcher, ResearchContext, Topic } from "../types.js";

function apiUrl(base: string, path: string): string {
  const root = base.replace(/\/$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Browser researcher: POST to contxt-api when configured, else Wikipedia in-page. */
export class HybridLiveResearcher implements Researcher {
  readonly id = "hybrid-live";

  constructor(
    private readonly wikipedia: Researcher,
    private readonly apiBase: string | undefined,
    private readonly fetchImpl: typeof fetch,
    private readonly trackRequest?: () => void,
  ) {}

  async research(claim: Claim, topic: Topic, context?: ResearchContext): Promise<Fact[]> {
    const base = this.apiBase?.trim();
    if (base && claim.checkable !== false) {
      try {
        this.trackRequest?.();
        const response = await this.fetchImpl(apiUrl(base, "/api/research"), {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            text: claim.text,
            topicTitle: topic.title,
          }),
        });
        if (response.ok) {
          const body = (await response.json()) as { facts?: Fact[] };
          const facts = Array.isArray(body.facts) ? body.facts.filter((f) => f?.sourceUrl) : [];
          if (facts.length > 0) return facts;
        }
      } catch {
        /* Wikipedia fallback */
      }
    }
    return this.wikipedia.research(claim, topic, context);
  }
}