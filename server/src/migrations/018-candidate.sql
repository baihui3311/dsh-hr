-- 018 候选人自助登记(P204~P206): /recruit 手机号登录 + 承诺签名 + 子表明细
ALTER TABLE pre_entry_person ADD COLUMN login_pwd TEXT;
ALTER TABLE pre_entry_person ADD COLUMN extra_json TEXT;

CREATE TABLE IF NOT EXISTS pre_entry_sub (
    id         TEXT PRIMARY KEY,
    fid        TEXT NOT NULL,
    kind       INTEGER NOT NULL,
    order_no   INTEGER NOT NULL DEFAULT 0,
    data       TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_presub_fid ON pre_entry_sub(fid, kind);
