-- 组织封存标记(头表维度):0=启用 1=已封存
ALTER TABLE org_unit_head ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0;
