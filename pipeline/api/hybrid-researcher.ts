import type { Claim, Fact, Researcher, ResearchContext, Topic } from "../types.js";

function apiUrl(base: string, path: string): string {
  const root = base.replace(/\/$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

function responseDisablesApi(path: string, status: number): boolean {
  return path.endsWith("/api/research") && (status === 404 || status === 405 || status === 501);
}

/** Browser researcher: POST to contxt-api when configured, else Wikipedia in-page. */
export class HybridLiveResearcher implements Researcher {
  readonly id = "hybrid-live";
  private apiResearchUnavailable = false;

  constructor(
    private readonly wikipedia: Researcher,
    private readonly apiBase: string | undefined,
    private readonly fetchImpl: typeof fetch,
    private readonly trackRequest?: () => void,
    private readonly getKnowledgeBaseIds?: () => string[] | undefined,
  ) {}

  async research(claim: Claim, topic: Topic, context?: ResearchContext): Promise<Fact[]> {
    const base = this.apiBase?.trim();
    if (base && claim.checkable !== false && !this.apiResearchUnavailable) {
      const url = apiUrl(base, "/api/research");
      try {
        this.trackRequest?.();
        const knowledgeBaseIds = this.getKnowledgeBaseIds?.();
        const response = await this.fetchImpl(url, {
          method: "POST",
          credentials: "omit",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            text: claim.text,
            topicTitle: topic.title,
            ...(Array.isArray(knowledgeBaseIds) ? { knowledgeBaseIds } : {}),
          }),
        });
        if (responseDisablesApi(url, response.status)) {
          this.apiResearchUnavailable = true;
        } else if (response.ok) {
          const body = (await response.json()) as { facts?: Fact[] };
          const facts = Array.isArray(body.facts)
            ? body.facts.filter((f) => f?.sourceUrl || f?.citationLabel)
            : [];
          if (facts.length > 0) return facts;
        }
      } catch {
        /* Wikipedia fallback */
      }
    }
    return this.wikipedia.research(claim, topic, context);
  }
}