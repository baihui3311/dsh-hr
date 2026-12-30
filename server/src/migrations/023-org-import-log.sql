-- 023 组织/职位导入日志(P174 导入日志弹窗)——此前前端 importLogs/saveImportLog 对应端点缺失(死端点 404)
CREATE TABLE IF NOT EXISTS org_import_log (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  file_name TEXT,
  total_rows INTEGER NOT NULL DEFAULT 0,
  ok_rows INTEGER NOT NULL DEFAULT 0,
  fail_rows INTEGER NOT NULL DEFAULT 0,
  lines_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_import_log_kind_time ON org_import_log (kind, created_at DESC);
