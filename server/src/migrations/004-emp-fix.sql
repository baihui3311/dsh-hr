/* 004-emp-fix.sql — P-DEPLOY M2b: 用工类型目录(主系统同 ID)+关系状态补类型外键 */
CREATE TABLE IF NOT EXISTS relation_type (
    id   TEXT PRIMARY KEY,
    code TEXT,
    name TEXT NOT NULL
);
INSERT OR IGNORE INTO relation_type (id, code, name) VALUES ('070B931D-FD2C-4718-B8FA-AD3E461B97AE', 'DISPATCH', '劳务派遣人员');
INSERT OR IGNORE INTO relation_type (id, code, name) VALUES ('2A1D158D-D4B2-4C84-927A-9F328D529E28', 'REGULAR', '正式员工');
INSERT OR IGNORE INTO relation_type (id, code, name) VALUES ('15A02042-AFAE-4B0F-B7A8-93976128D181', 'REHIRE', '返聘人员');
ALTER TABLE relation_state ADD COLUMN relation_type_id TEXT;
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '001';
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '002';
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '003';
UPDATE relation_state SET relation_type_id = '15A02042-AFAE-4B0F-B7A8-93976128D181' WHERE code = '004';
UPDATE relation_state SET relation_type_id = '070B931D-FD2C-4718-B8FA-AD3E461B97AE' WHERE code = '005';
UPDATE relation_state SET relation_type_id = '070B931D-FD2C-4718-B8FA-AD3E461B97AE' WHERE code = '006';
UPDATE relation_state SET relation_type_id = '070B931D-FD2C-4718-B8FA-AD3E461B97AE' WHERE code = '007';
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '008';
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '009';
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '010';
UPDATE relation_state SET relation_type_id = '2A1D158D-D4B2-4C84-927A-9F328D529E28' WHERE code = '011';
UPDATE relation_state SET relation_type_id = '15A02042-AFAE-4B0F-B7A8-93976128D181' WHERE code = '012';