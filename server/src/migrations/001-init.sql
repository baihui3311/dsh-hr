-- 001-init.sql — M1: 组织/职位/职级职等/编号/字典/设置
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);

/* ---------- 组织(版本化:每 head 一条开放版本) ---------- */
CREATE TABLE IF NOT EXISTS org_type (
    id       TEXT PRIMARY KEY,
    code     TEXT NOT NULL UNIQUE,
    name     TEXT NOT NULL,
    category INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS org_unit_head (
    id                 TEXT PRIMARY KEY,
    code               TEXT NOT NULL UNIQUE,
    org_type_id        TEXT REFERENCES org_type(id),
    current_version_id TEXT,
    is_deleted         INTEGER NOT NULL DEFAULT 0,
    created_at         TEXT NOT NULL,
    updated_at         TEXT
);

CREATE TABLE IF NOT EXISTS org_unit (
    id              TEXT PRIMARY KEY,
    head_id         TEXT NOT NULL REFERENCES org_unit_head(id),
    parent_head_id  TEXT,
    name            TEXT NOT NULL,
    full_name       TEXT,
    long_code       TEXT NOT NULL,
    hierarchy_level INTEGER NOT NULL,
    sort_code       TEXT,
    is_leaf         INTEGER NOT NULL DEFAULT 1,
    effective_from  TEXT NOT NULL DEFAULT '1900-01-01',
    effective_to    TEXT NOT NULL DEFAULT '2199-12-31',
    created_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_org_unit_open ON org_unit(head_id) WHERE effective_to = '2199-12-31';
CREATE INDEX IF NOT EXISTS ix_org_unit_parent ON org_unit(parent_head_id);
CREATE INDEX IF NOT EXISTS ix_org_unit_long ON org_unit(long_code);

/* ---------- 职位(版本化) ---------- */
CREATE TABLE IF NOT EXISTS position_head (
    id                 TEXT PRIMARY KEY,
    code               TEXT NOT NULL UNIQUE,
    org_unit_head_id   TEXT REFERENCES org_unit_head(id),
    current_version_id TEXT,
    is_deleted         INTEGER NOT NULL DEFAULT 0,
    created_at         TEXT NOT NULL,
    updated_at         TEXT
);

CREATE TABLE IF NOT EXISTS position (
    id             TEXT PRIMARY KEY,
    head_id        TEXT NOT NULL REFERENCES position_head(id),
    name           TEXT NOT NULL,
    headcount      INTEGER NOT NULL DEFAULT 1,
    parent_head_id TEXT,
    grade_id       TEXT,
    level_id       TEXT,
    effective_from TEXT NOT NULL DEFAULT '1900-01-01',
    effective_to   TEXT NOT NULL DEFAULT '2199-12-31',
    created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_position_open ON position(head_id) WHERE effective_to = '2199-12-31';
CREATE INDEX IF NOT EXISTS ix_position_org ON position_head(org_unit_head_id);

/* ---------- 职级职等 ---------- */
CREATE TABLE IF NOT EXISTS job_grade (
    id         TEXT PRIMARY KEY,
    code       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_level (
    id         TEXT PRIMARY KEY,
    code       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    grade_id   TEXT NOT NULL REFERENCES job_grade(id),
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

/* ---------- 编号(MAX+1 不空号口径) ---------- */
CREATE TABLE IF NOT EXISTS numbering (
    key          TEXT PRIMARY KEY,
    prefix       TEXT NOT NULL,
    current_value INTEGER NOT NULL DEFAULT 0,
    scope        TEXT NOT NULL DEFAULT '',
    updated_at   TEXT
);

/* ---------- 字典/基础数据 ---------- */
CREATE TABLE IF NOT EXISTS dict_type (
    id         TEXT PRIMARY KEY,
    code       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    category   INTEGER NOT NULL DEFAULT 1,
    is_active  INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS dict_item (
    id        TEXT PRIMARY KEY,
    type_code TEXT NOT NULL,
    code      TEXT NOT NULL,
    name      TEXT NOT NULL,
    sort      INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    UNIQUE(type_code, code)
);

INSERT OR IGNORE INTO org_type (id, code, name, category) VALUES
 (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||'8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))), 'GRP', '集团', 1),
 (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||'8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))), 'COMPANY', '公司', 2),
 (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||'8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))), 'DEPT', '部门', 3);
