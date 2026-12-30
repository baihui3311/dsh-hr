-- 019 池人员定薪明细列(P213, /api/emp/preentry/:fid/salary)
ALTER TABLE pre_entry_person ADD COLUMN salary_base REAL;
ALTER TABLE pre_entry_person ADD COLUMN salary_age REAL;
ALTER TABLE pre_entry_person ADD COLUMN salary_skill REAL;
ALTER TABLE pre_entry_person ADD COLUMN salary_perf REAL;
ALTER TABLE pre_entry_person ADD COLUMN salary_monthly REAL;
ALTER TABLE pre_entry_person ADD COLUMN salary_subsidy REAL;
ALTER TABLE pre_entry_person ADD COLUMN salary_total REAL;
