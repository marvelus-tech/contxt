/** Crawl, upload, and retrieval limits that stay inside Worker request budgets. */

export const KNOWLEDGE_LIMITS = {
  maxBasesPerUser: 12,
  maxSourcesPerBase: 16,
  maxNameLength: 80,
  // Product crawl continues until public pages are collected. These are safety stops only.
  safetyMaxPages: 4000,
  safetyMaxQueued: 8000,
  safetyMaxStateChars: 900_000,
  maxPageBytes: 1_500_000,
  maxFetchBytes: 4_000_000,
  maxScriptBytes: 450_000,
  maxScriptsPerPage: 6,
  maxPdfBytes: 8_000_000,
  fetchTimeoutMs: 8_000,
  batchSize: 3,
  maxRedirects: 4,
  maxChunksPerSource: 8000,
  maxChunksPerPage: 12,
  sitemapFetchesPerBatch: 4,
  chunkChars: 900,
  retrieveMaxFacts: 2,
  retrieveMinScore: 0.42,
  retrieveMinHits: 2,
  crawlLockSeconds: 45,
  crawlUserAgent: "CNTXTKnowledgeBot/1.0 (+https://marvelus-tech.github.io/cntxt/)",
} as const;

export const KNOWLEDGE_PDF_CITATION_HOST = "knowledge.cntxt.app";
