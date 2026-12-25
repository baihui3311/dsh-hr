-- 016-dict-csf7demo.sql — 2026-12-24 劳动合同主体基础数据类型(单据编辑器主体联动甲方单位代表人/甲方地址):
-- 补 dict_type 行(003 只种了 dict_item 漏了类型行);CSF7DEMO 两主体条目补联动字段(同主系统 cfg.Dictionary 值)。
INSERT OR IGNORE INTO dict_type (id, code, name, category, is_active) VALUES
 ('FABB35A8-A8EF-4032-89D8-E5D3C8B11078', 'CSF7DEMO', '劳动合同主体', '员工档案', 1);
UPDATE dict_item SET field1_name = '甲方单位代表人', field1_value = '张三', field2_name = '甲方地址', field2_value = '广东省深圳市'
 WHERE type_code = 'CSF7DEMO' AND code = '01' AND name = '环球集团';
UPDATE dict_item SET field1_name = '甲方单位代表人', field1_value = '李四', field2_name = '甲方地址', field2_value = '浙江省宁波市'
 WHERE type_code = 'CSF7DEMO' AND code = '02' AND name = '环球旅游公司';
