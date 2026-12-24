-- P190 基础数据维护:dict_item 增加4个级联关联字段列(关联字段名/值 ×2)
ALTER TABLE dict_item ADD COLUMN field1_name TEXT;
ALTER TABLE dict_item ADD COLUMN field1_value TEXT;
ALTER TABLE dict_item ADD COLUMN field2_name TEXT;
ALTER TABLE dict_item ADD COLUMN field2_value TEXT;
