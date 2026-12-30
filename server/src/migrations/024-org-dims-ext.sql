-- 024 业务组织维度扩两文本列(业务板块/行政组织职能,2026-12-30 用户指定)
ALTER TABLE org_unit_head ADD COLUMN business_segment TEXT;
ALTER TABLE org_unit_head ADD COLUMN org_function TEXT;
