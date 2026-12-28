import { createPipelineSession } from "../../harness/pipeline.js";
import { HybridLiveResearcher } from "../../pipeline/api/hybrid-researcher.js";
import {
  bindFetch,
  browserListenProtocols,
  deepgramBrowserListenUrl,
  describeMicFailure,
  downsampleBox,
  floatToInt16,
  isSafeTokenUrl,
  micNotice,
  readDeepgramListenEvent,
} from "../../pipeline/mic.js";
import { WebResearcher } from "../../pipeline/research.js";
import {
  HeuristicClaimExtractor,
  HeuristicTopicGrouper,
  HtmlPageBuilder,
} from "../../pipeline/stages.js";
import { WikipediaSearchProvider } from "../../pipeline/wikipedia.js";

export {
  bindFetch,
  browserListenProtocols,
  deepgramBrowserListenUrl,
  describeMicFailure,
  downsampleBox,
  floatToInt16,
  isSafeTokenUrl,
  micNotice,
  readDeepgramListenEvent,
};

export interface MicrophonePipelineOptions {
  /** When set, claims are researched via POST /api/research first (keys stay on the Worker). */
  researchApiBase?: string;
  /** Active knowledge base ids for the current live session. */
  getKnowledgeBaseIds?: () => string[] | undefined;
}

/**
 * Same claim, topic, research and page stages as replay and live.
 * Default path: Wikipedia in the browser. With researchApiBase, the API tries Tavily and Fact Check first.
 */
export function createMicrophonePipeline(
  fetchImpl: typeof fetch = bindFetch(),
  options: MicrophonePipelineOptions = {},
) {
  const stats = {
    requests: 0,
    cacheHits: 0,
    claimsResearched: 0,
    claimsSkippedNonCheckable: 0,
  };
  const wikipedia = new WebResearcher({
    provider: new WikipediaSearchProvider(fetchImpl),
    maxFacts: 1,
    stats,
  });
  const researcher = new HybridLiveResearcher(
    wikipedia,
    options.researchApiBase,
    fetchImpl,
    () => {
      stats.requests += 1;
    },
    options.getKnowledgeBaseIds,
  );
  const session = createPipelineSession({
    runId: "microphone",
    runDir: "memory",
    speed: 1,
    chunkMs: 0,
    durationMs: 0,
    ingestionMode: "live",
    transcriberId: "deepgram-browser",
    persist: false,
    researchHandle: {
      id: researcher.id,
      researcher,
      async status() {
        return { status: "ok" as const };
      },
      stats: () => stats,
      flush: async () => {
        await wikipedia.flushCache();
      },
    },
    extractor: new HeuristicClaimExtractor(),
    grouper: new HeuristicTopicGrouper(),
    researcher,
    pageBuilder: new HtmlPageBuilder(),
  });
  return { session, stats, researcherId: "hybrid-live" as const };
}