-- 020 组织画像列(P53 详情抽屉:职责/业务组织维度)——此前前端对着未实现的 profile/duty 端点(死功能)
ALTER TABLE org_unit_head ADD COLUMN base_duty TEXT;
ALTER TABLE org_unit_head ADD COLUMN company_name TEXT;
ALTER TABLE org_unit_head ADD COLUMN hr_delegate_name TEXT;
ALTER TABLE org_unit_head ADD COLUMN cost_center_code TEXT;
ALTER TABLE org_unit_head ADD COLUMN group_names TEXT;
