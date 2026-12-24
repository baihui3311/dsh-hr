-- 009-infosets.sql — M2b: 员工信息集(教育/工作/证书/银行/家庭/体检/奖惩/培训/技能)
CREATE TABLE IF NOT EXISTS emp_education (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    from_date TEXT, to_date TEXT, school_name TEXT NOT NULL DEFAULT '',
    major_name TEXT, edu_type_eas_id TEXT, degree_eas_id TEXT, edu_mode TEXT,
    is_highest INTEGER, sort INTEGER DEFAULT 0, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_work (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    from_date TEXT, to_date TEXT, unit_name TEXT NOT NULL DEFAULT '',
    department TEXT, position_name TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_certificate (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    cert_name TEXT NOT NULL DEFAULT '', cert_no TEXT, issued_on TEXT, expires_on TEXT,
    issuing_authority TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_bank (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    bank_name TEXT NOT NULL DEFAULT '', card_no TEXT, branch_name TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_family (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    name TEXT NOT NULL DEFAULT '', relation_eas_id TEXT, birth_date TEXT,
    work_unit TEXT, post TEXT, phone TEXT, is_contact_person INTEGER, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_exam (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    exam_date TEXT NOT NULL DEFAULT '', hospital TEXT, result TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_reward (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    kind INTEGER NOT NULL DEFAULT 1, r_date TEXT, reason TEXT, approved_by TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_training (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    training_name TEXT NOT NULL DEFAULT '', organization TEXT, result TEXT,
    from_date TEXT, to_date TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emp_skill (
    id TEXT PRIMARY KEY, employee_head_id TEXT NOT NULL REFERENCES employee_head(id),
    skill_name TEXT NOT NULL DEFAULT '', level TEXT, remark TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_1 ON emp_education(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_2 ON emp_work(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_3 ON emp_certificate(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_4 ON emp_bank(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_5 ON emp_family(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_6 ON emp_exam(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_7 ON emp_reward(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_8 ON emp_training(employee_head_id);
CREATE INDEX IF NOT EXISTS ix_infoset_emp_9 ON emp_skill(employee_head_id);
