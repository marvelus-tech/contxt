export type TranscriberStatus = "ok" | "skipped" | "stub";

export type IngestionMode = "replay" | "live";

export type ResearcherStatus = "ok" | "skipped" | "error";

export interface AudioChunk {
  index: number;
  startMs: number;
  endMs: number;
  sourcePath: string;
}

export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
  /** Display label for who said it, for example "Ross Perot" or "Speaker A". */
  speaker?: string;
  /** 0 to 1 when the speaker name was inferred rather than given. */
  speakerConfidence?: number;
  /** Set for the moderator, whose framing lines are procedural rather than claims. */
  speakerRole?: "moderator";
}

export interface IngestBatch {
  index: number;
  startMs: number;
  endMs: number;
  segments: TranscriptSegment[];
}

export interface Claim {
  id: string;
  text: string;
  normalized: string;
  startMs: number;
  endMs: number;
  speaker?: string;
  speakerConfidence?: number;
  type?: "statistic" | "factual" | "prediction" | "promise" | "opinion";
  /** Statistic and factual claims are checkable. */
  checkable?: boolean;
  /** Set when a spoken question was rewritten into a declarative claim. */
  derivedFromQuestion?: boolean;
}

export interface Topic {
  id: string;
  title: string;
  tokens: string[];
  claimIds: string[];
  speaker?: string;
}

export interface Fact {
  text: string;
  sourceUrl?: string | null;
  sourceTitle?: string;
  publisher?: string;
  rating?: string;
  provider?: "tavily" | "google-fact-check" | "knowledge" | string;
  publishedDate?: string;
  citationLabel?: string;
  pageNumber?: number;
  knowledgeBaseId?: string;
  sourceKind?: "website" | "pdf";
  private?: boolean;
}

export interface Datapoint {
  value: string;
  unit?: string;
  label: string;
  factIndex: number;
  prominence: number;
}

export interface PagePresentation {
  heroImageUrl?: string;
  heroImageAlt?: string;
  heroImageCredit?: string;
  thumbWidth?: number;
  thumbHeight?: number;
  datapoints?: Datapoint[];
  imageStatus?: "loading" | "ready" | "miss";
}

export interface Page {
  id: string;
  topicId: string;
  title: string;
  currentClaim: string;
  currentSpeaker?: string;
  claimIds: string[];
  claims: PageClaim[];
  facts: Array<
    {
      text: string;
      sourceUrl: string;
    } & Pick<Fact, "sourceTitle" | "publisher" | "rating" | "provider" | "publishedDate">
  >;
  presentation?: PagePresentation;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PageClaim {
  id: string;
  text: string;
  startMs: number;
  speaker?: string;
}

export interface StageContext {
  mediaTimeMs: number;
}

export interface Transcriber {
  readonly id: string;
  status(): Promise<{ status: TranscriberStatus; reason?: string }>;
  transcribe(chunk: AudioChunk): Promise<TranscriptSegment[]>;
}

export interface ClaimExtractorStats {
  sentences: number;
  dropped: Record<string, number>;
}

export interface ClaimExtractor {
  extract(segments: TranscriptSegment[], context: StageContext): Promise<Claim[]>;
  flush(context: StageContext): Promise<Claim[]>;
  stats?(): ClaimExtractorStats;
}

import type { DiscourseSnapshot } from "./discourse.js";

export interface ResearchContext {
  discourse?: DiscourseSnapshot;
}

export interface TopicGrouper {
  group(claim: Claim, topics: Topic[], context?: ResearchContext): Promise<Topic>;
}

export interface Researcher {
  research(claim: Claim, topic: Topic, context?: ResearchContext): Promise<Fact[]>;
}

export interface BuildPageInput {
  claim: Claim;
  topic: Topic;
  facts: Fact[];
  existingPage?: Page;
}

export interface BuildPageResult {
  page: Page;
  offeredFacts: number;
  citedFacts: number;
}

export interface PageBuilder {
  build(input: BuildPageInput): Promise<BuildPageResult>;
  render(pages: Page[], timeline: TimelineEvent[]): string;
}

export interface TimelineEvent {
  atMs: number;
  mediaMs: number;
  stage: string;
  type: string;
  detail: string;
  refId?: string;
  latencyMs?: number;
  speaker?: string;
  claim?: string;
}

export interface StageLatency {
  count: number;
  totalMs: number;
  averageMs: number;
  maxMs: number;
}

export interface ClaimToPageMetric {
  claimId: string;
  pageId: string;
  action: "created" | "updated";
  seconds: number;
  speaker?: string;
}

export interface Scorecard {
  runId: string;
  /** Wall-clock replay uses speed-scaled chunks; live feeds segments on a timer. */
  ingestionMode?: IngestionMode;
  transcriber: string;
  transcriberStatus: TranscriberStatus;
  researcher?: string;
  researcherStatus?: ResearcherStatus;
  researchRequests?: number;
  researchCacheHits?: number;
  researchSkippedEmptyQuery?: number;
  researchSkippedLowRelevance?: number;
  claimsResearched?: number;
  claimsSkippedNonCheckable?: number;
  speed: number;
  chunkMs: number;
  durationMs: number;
  pagesCreated: number;
  pagesUpdated: number;
  duplicatesMerged: number;
  factsProposed: number;
  factsDroppedForNoSource: number;
  factsOnPagesCitedPercent: number;
  latencyByStageMs: Record<string, StageLatency>;
  claimToPageSeconds: ClaimToPageMetric[];
  claimsBySpeaker?: Record<string, number>;
  claimStats?: Partial<ClaimExtractorStats> & {
    claimsExtracted: number;
    uniqueClaims: number;
    repeatsMerged: number;
    checkableUnique: number;
    uniqueByType: Record<string, number>;
  };
  skipReason?: string;
}
