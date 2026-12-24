-- 012-attachments.sql — M5+: 附件(合同附件/信息集行附件)
CREATE TABLE IF NOT EXISTS attachment (
    id          TEXT PRIMARY KEY,
    biz_type    TEXT NOT NULL,       -- contract | infoset
    biz_id      TEXT NOT NULL,
    file_name   TEXT NOT NULL,
    content_type TEXT,
    size_bytes  INTEGER NOT NULL DEFAULT 0,
    stored_name TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_att_biz ON attachment(biz_type, biz_id);
