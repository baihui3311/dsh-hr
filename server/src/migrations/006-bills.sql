-- 006-bills.sql — M3: 单据域(单据/分录/生命周期/回滚日志/合同台账)
CREATE TABLE IF NOT EXISTS bill (
    id                  TEXT PRIMARY KEY,
    bill_no             TEXT NOT NULL UNIQUE,
    bill_type           TEXT NOT NULL,
    title               TEXT,
    status              INTEGER NOT NULL DEFAULT 1,   -- 1 草稿 2 审批中(个人版=已提交) 3 待生效 4 已生效 5 已驳回 6 已作废
    employee_head_id    TEXT,
    from_position_head_id TEXT,
    to_position_head_id TEXT,
    plan_effective_date TEXT NOT NULL,
    reason              TEXT,
    remark              TEXT,
    source_ref          TEXT,
    source_contract_id  TEXT,
    approver_name       TEXT,
    created_by          TEXT,
    created_at          TEXT NOT NULL,
    effected_at         TEXT,
    updated_at          TEXT
);
CREATE INDEX IF NOT EXISTS ix_bill_emp ON bill(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_bill_type ON bill(bill_type, status);

CREATE TABLE IF NOT EXISTS bill_line (
    id          TEXT PRIMARY KEY,
    bill_id     TEXT NOT NULL REFERENCES bill(id) ON DELETE CASCADE,
    seq         INTEGER NOT NULL DEFAULT 1,
    field_ref   TEXT NOT NULL,
    before_text TEXT,
    after_text  TEXT,
    employee_head_id TEXT,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_bill_line_bill ON bill_line(bill_id);

CREATE TABLE IF NOT EXISTS lifecycle_event (
    id              TEXT PRIMARY KEY,
    employee_head_id TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    occurred_on     TEXT NOT NULL,
    bill_id         TEXT NOT NULL,
    detail_json     TEXT,
    created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_lce_emp ON lifecycle_event(employee_head_id);

CREATE TABLE IF NOT EXISTS write_journal (
    id          TEXT PRIMARY KEY,
    table_name  TEXT NOT NULL,
    key_column  TEXT NOT NULL,
    key_value   TEXT NOT NULL,
    operation   TEXT NOT NULL,
    bill_fid    TEXT NOT NULL,
    before_json TEXT,
    after_json  TEXT,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_journal_bill ON write_journal(bill_fid);

CREATE TABLE IF NOT EXISTS contract (
    id              TEXT PRIMARY KEY,
    employee_head_id TEXT NOT NULL,
    contract_no     TEXT NOT NULL UNIQUE,
    category        TEXT,
    other_category  TEXT,
    period_kind     TEXT,
    start_date      TEXT,
    sign_date       TEXT,
    end_date        TEXT,
    terminate_date  TEXT,
    free_date       TEXT,
    party_a         TEXT,
    party_rep       TEXT,
    party_addr      TEXT,
    addr_b          TEXT,
    remark          TEXT,
    status          INTEGER NOT NULL DEFAULT 1,   -- 1 履行中 4 已续签 2 已解除 3 已终止(对齐主系统存储口径,显示层日期现算)
    source_bill_id  TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT
);
CREATE INDEX IF NOT EXISTS ix_contract_emp ON contract(employee_head_id);

ALTER TABLE position_member ADD COLUMN source_bill_id TEXT;

INSERT OR IGNORE INTO numbering (key, prefix, current_value, scope) VALUES
 ('bill-DD','DD',0,''), ('bill-ZZ','ZZ',0,''), ('bill-CZ','CZ',0,''), ('bill-TX','TX',0,''),
 ('bill-ZP','ZP',0,''), ('bill-ZPZ','ZPZ',0,''), ('bill-GA','GA',0,''), ('bill-JZ','JZ',0,''),
 ('bill-JZZ','JZZ',0,''), ('bill-JC','JC',0,''), ('bill-JCZ','JCZ',0,''), ('bill-Q','Q',0,''), ('bill-RZ','RZ',0,'');
