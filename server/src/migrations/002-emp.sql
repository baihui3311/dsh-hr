-- 002-emp.sql — M2: 员工档案核心(版本段/任职行/黑名单/字典扩展)
CREATE TABLE IF NOT EXISTS employee_head (
    id                 TEXT PRIMARY KEY,
    code               TEXT NOT NULL UNIQUE,
    is_deleted         INTEGER NOT NULL DEFAULT 0,
    current_version_id TEXT,
    created_at         TEXT NOT NULL,
    updated_at         TEXT
);

CREATE TABLE IF NOT EXISTS employee (
    id              TEXT PRIMARY KEY,
    head_id         TEXT NOT NULL REFERENCES employee_head(id),
    seq_no          INTEGER NOT NULL DEFAULT 1,
    prev_version_id TEXT,
    name            TEXT NOT NULL,
    en_name         TEXT,
    gender          INTEGER,
    birth_date      TEXT,
    id_card_no      TEXT,
    id_card_address TEXT,
    id_card_valid_from TEXT,
    id_card_valid_to   TEXT,
    id_card_long_term  INTEGER,
    id_card_issuer    TEXT,
    passport_no      TEXT,
    mobile           TEXT,
    email            TEXT,
    native_place     TEXT,
    residence_place  TEXT,
    address          TEXT,
    household_type_id TEXT,
    ethnicity_id      TEXT,
    political_status_id TEXT,
    marital_status_id TEXT,
    nationality_id    TEXT,
    highest_education_id TEXT,
    highest_degree_id TEXT,
    health_id         TEXT,
    foreign_lang      TEXT,
    blood_type        TEXT,
    height            INTEGER,
    service_state     INTEGER NOT NULL DEFAULT 1,
    lifecycle_status  INTEGER NOT NULL DEFAULT 1,
    relation_code     TEXT,
    hired_on          TEXT,
    rehire_date       TEXT,
    left_on           TEXT,
    work_start_date   TEXT,
    probation_months  INTEGER,
    expect_regular_date TEXT,
    actual_regular_date TEXT,
    formal_title      TEXT,
    work_kind_type    TEXT,
    work_kind_category TEXT,
    hire_source_id     TEXT,
    work_place         TEXT,
    computer_skill     TEXT,
    recruiter          TEXT,
    criminal_record    TEXT,
    non_compete        TEXT,
    secrecy            TEXT,
    is_stp             INTEGER,
    is_dorm            INTEGER,
    intern_dorm_until  TEXT,
    detention_record   TEXT,
    dismissal_record   TEXT,
    drug_record        TEXT,
    family_history     TEXT,
    credit_issue       TEXT,
    company_understanding TEXT,
    traffic_situation  TEXT,
    hobby              TEXT,
    current_status     TEXT,
    remark             TEXT,
    emergency_contact  TEXT,
    emergency_contact_phone TEXT,
    employee_type      TEXT,
    against_est        INTEGER,
    social_work_years_adj REAL,
    group_years_adj       REAL,
    effective_from   TEXT NOT NULL,
    effective_to     TEXT NOT NULL DEFAULT '2199-12-31',
    created_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_employee_open ON employee(head_id) WHERE effective_to = '2199-12-31';
CREATE INDEX IF NOT EXISTS ix_employee_name ON employee(name);

/* ---------- 任职行 ---------- */
CREATE TABLE IF NOT EXISTS position_member (
    id               TEXT PRIMARY KEY,
    position_head_id TEXT NOT NULL REFERENCES position_head(id),
    employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    org_unit_head_id TEXT,
    is_primary       INTEGER NOT NULL DEFAULT 1,
    assignment_type  INTEGER NOT NULL DEFAULT 1,
    start_date       TEXT NOT NULL,
    end_date         TEXT NOT NULL DEFAULT '2199-12-31',
    remark           TEXT,
    created_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pm_one_primary ON position_member(employee_head_id) WHERE is_primary = 1 AND end_date = '2199-12-31';
CREATE INDEX IF NOT EXISTS ix_pm_emp ON position_member(employee_head_id);

/* ---------- 黑名单 ---------- */
CREATE TABLE IF NOT EXISTS blacklist (
    id               TEXT PRIMARY KEY,
    employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    reason           TEXT,
    created_at       TEXT NOT NULL
);

/* ---------- 字典扩展(人员字典用主系统同 ID) ---------- */
ALTER TABLE dict_item ADD COLUMN parent_id TEXT;
CREATE TABLE IF NOT EXISTS relation_state (
    code                TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    is_terminal         INTEGER NOT NULL DEFAULT 0,
    counts_against_est  INTEGER NOT NULL DEFAULT 1,
    counts_as_headcount INTEGER NOT NULL DEFAULT 1,
    category            TEXT
);
