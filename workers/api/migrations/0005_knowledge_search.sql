-- Search every stored chunk, keep refresh generations, and remember session choices.

ALTER TABLE knowledge_chunks ADD COLUMN generation INTEGER NOT NULL DEFAULT 1;
ALTER TABLE knowledge_sources ADD COLUMN content_generation INTEGER NOT NULL DEFAULT 1;
ALTER TABLE knowledge_sources ADD COLUMN crawl_generation INTEGER NOT NULL DEFAULT 1;
ALTER TABLE knowledge_sources ADD COLUMN crawl_lock TEXT;
ALTER TABLE knowledge_sources ADD COLUMN crawl_lock_until TEXT;

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_source_gen ON knowledge_chunks(source_id, generation);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
  chunk_id UNINDEXED,
  user_id UNINDEXED,
  knowledge_base_id UNINDEXED,
  source_id UNINDEXED,
  generation UNINDEXED,
  text,
  title,
  url
);

INSERT INTO knowledge_chunks_fts (chunk_id, user_id, knowledge_base_id, source_id, generation, text, title, url)
SELECT id, user_id, knowledge_base_id, source_id, generation, text, title, url
FROM knowledge_chunks;

CREATE TABLE IF NOT EXISTS knowledge_session_prefs (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  disabled_ids TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
