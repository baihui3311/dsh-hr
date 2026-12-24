-- 010-preentry-rec.sql — M4: 预入职池 + 简历筛选 + 采集任务骨架
CREATE TABLE IF NOT EXISTS pre_entry_person (
    fid TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    name TEXT, en_name TEXT,
    gender INTEGER NOT NULL DEFAULT 1,
    birth_date TEXT, id_card_no TEXT, id_card_address TEXT, id_card_begin TEXT, id_card_end TEXT, id_card_org TEXT,
    mobile TEXT, email TEXT, native_place TEXT, homeplace TEXT,
    political_eas_id TEXT, folk_eas_id TEXT, wed_eas_id TEXT, nationality_eas_id TEXT, degree_eas_id TEXT, health_eas_id TEXT,
    blood_type INTEGER, height INTEGER, passport_no TEXT, file_no TEXT,
    job_start_date TEXT, probation_months INTEGER, expected_regular_date TEXT, work_start_date TEXT,
    recruiter TEXT, criminal_record TEXT, compete_agreement TEXT, secret_agreement TEXT,
    is_stp TEXT, household_type TEXT, is_accommodation TEXT, accom_end_date TEXT, work_place TEXT,
    detention_record TEXT, dismissal_record TEXT, drug_record TEXT, family_history TEXT,
    credit_issue TEXT, company_understanding TEXT, emergency_contact TEXT, emergency_phone TEXT,
    entered INTEGER NOT NULL DEFAULT 0,
    source_resume_id TEXT,
    created_at TEXT NOT NULL, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_pool_name ON pre_entry_person(name);

CREATE TABLE IF NOT EXISTS rec_resume (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT, gender TEXT, birth_date TEXT,
    mobile TEXT, email TEXT, school TEXT, major TEXT, highest_degree TEXT,
    work_start_date TEXT, work_years TEXT, work_location TEXT,
    expect_position TEXT, expect_salary TEXT, advantage TEXT,
    position TEXT, position_job_name TEXT, dept_name TEXT, company_name TEXT,
    tags TEXT, state TEXT NOT NULL DEFAULT '待筛选',
    stage TEXT, channel TEXT, channel_resume_id TEXT,
    recruit_task TEXT, is_blacklist INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_resume_state ON rec_resume(state);

CREATE TABLE IF NOT EXISTS rec_fetch_task (
    id TEXT PRIMARY KEY,
    demand_name TEXT NOT NULL,
    channels TEXT NOT NULL DEFAULT 'boss',
    cron_expr TEXT,
    site_url TEXT, login_account TEXT, has_pwd INTEGER NOT NULL DEFAULT 0,
    dedup_enabled INTEGER NOT NULL DEFAULT 1,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT, last_fetched_count INTEGER NOT NULL DEFAULT 0,
    total_fetched INTEGER NOT NULL DEFAULT 0,
    recruit_start_date TEXT, recruit_end_date TEXT, recruit_headcount INTEGER,
    recruit_requirement TEXT, position_head_id TEXT,
    created_at TEXT NOT NULL
);
