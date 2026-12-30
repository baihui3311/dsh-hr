-- 021 导出申请(P190 报表中心·导出申请页签)——此前前端对着未实现的 /api/sys/exports 系列端点(死功能)
CREATE TABLE sys_export_request (
  id TEXT PRIMARY KEY,
  request_no TEXT UNIQUE,
  entity_type TEXT NOT NULL,
  field_list TEXT NOT NULL,
  reason TEXT NOT NULL,
  status INTEGER NOT NULL DEFAULT 1,
  contains_sensitive INTEGER NOT NULL DEFAULT 0,
  row_estimate INTEGER NOT NULL DEFAULT 0,
  requester TEXT,
  approved_at TEXT,
  decided_by TEXT,
  reject_reason TEXT,
  file_hash TEXT,
  completed_at TEXT,
  created_at TEXT,
  updated_at TEXT
);
