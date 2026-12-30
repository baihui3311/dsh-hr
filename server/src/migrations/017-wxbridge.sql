-- 017-wxbridge.sql — 微信联动桥配置/审计/多轮状态(设计稿 §6.2;期 1)
-- 注:设计稿原定迁移号 014,因 014/015/016 已被基础数据/字段定义/字典占用,顺延为 017
CREATE TABLE IF NOT EXISTS wx_bridge_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  channel TEXT NOT NULL DEFAULT 'local',
  triggers TEXT NOT NULL DEFAULT 'AIHR,AI HR,M10,M10HR,@AIHR',
  allowFrom TEXT NOT NULL DEFAULT 'self',
  cmdLevel INTEGER NOT NULL DEFAULT 0,
  secretEnc TEXT,
  bridge_token TEXT,
  maskSensitive INTEGER NOT NULL DEFAULT 1,
  updatedAt TEXT
);
CREATE TABLE IF NOT EXISTS wx_bridge_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  createdAt TEXT, channel TEXT, fromId TEXT,
  rawText TEXT, kind TEXT,
  replyDigest TEXT, deliverStatus TEXT,
  sessionId TEXT
);
CREATE TABLE IF NOT EXISTS wx_bridge_state (
  fromId TEXT PRIMARY KEY,
  sessionId TEXT,
  sessionState TEXT,
  updatedAt TEXT
);
INSERT OR IGNORE INTO wx_bridge_config (id, enabled, channel, triggers, allowFrom, cmdLevel, maskSensitive, updatedAt)
VALUES (1, 1, 'local', 'AIHR,AI HR,M10,M10HR,@AIHR', 'self', 0, 1, datetime('now'));
