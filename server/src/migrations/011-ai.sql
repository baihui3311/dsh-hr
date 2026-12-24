-- 011-ai.sql — M5: AI 工作台(设置/会话/消息/记忆/知识库)
CREATE TABLE IF NOT EXISTS ai_setting (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    provider TEXT DEFAULT 'OpenAICompatible',
    base_url TEXT,
    api_key TEXT,
    model TEXT,
    temperature REAL DEFAULT 0.3,
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_session (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_message (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES ai_session(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ai_msg_session ON ai_message(session_id);

CREATE TABLE IF NOT EXISTS ai_memory (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '手工',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_knowledge_doc (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO ai_setting (id, enabled) VALUES (1, 0);
