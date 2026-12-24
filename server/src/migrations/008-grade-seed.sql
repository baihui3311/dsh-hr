/* 008-grade-seed.sql — P-DEPLOY M3: 职级职等种子(主系统同 ID) */
INSERT OR IGNORE INTO job_grade (id, code, name, is_active, created_at) VALUES ('FD311881-A507-4D77-95FE-38450DE7C3E3', 'G1', '初级', 1, datetime('now'));
INSERT OR IGNORE INTO job_grade (id, code, name, is_active, created_at) VALUES ('9F8F87E5-C23A-4AC7-BCD5-7FB75E6E81DC', 'G2', '中级', 1, datetime('now'));
INSERT OR IGNORE INTO job_grade (id, code, name, is_active, created_at) VALUES ('F2F2D91B-9FB6-411C-9D1F-42272B639F6B', 'G3', '高级', 1, datetime('now'));
INSERT OR IGNORE INTO job_grade (id, code, name, is_active, created_at) VALUES ('3D448926-482F-4263-BA5D-8AFDED420CF7', 'G4', '资深', 1, datetime('now'));
INSERT OR IGNORE INTO job_grade (id, code, name, is_active, created_at) VALUES ('E066AA86-2CE5-49DA-B44C-29E83980EE37', 'G5', '专家', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('1637562D-126F-42B7-B040-E872098EC2E4', 'L1', '初级一级', 'FD311881-A507-4D77-95FE-38450DE7C3E3', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('F8281E1E-1552-4F8D-8CDE-F11D1A2AF48D', 'L2', '初级二级', 'FD311881-A507-4D77-95FE-38450DE7C3E3', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('20E18157-B930-4291-853A-1150DD45C861', 'L3', '中级一级', '9F8F87E5-C23A-4AC7-BCD5-7FB75E6E81DC', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('49A24947-2232-43FA-81C5-9A4C5D74F566', 'L4', '中级二级', '9F8F87E5-C23A-4AC7-BCD5-7FB75E6E81DC', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('31C54620-101E-406F-80DB-9FFA6558855C', 'L5', '高级一级', 'F2F2D91B-9FB6-411C-9D1F-42272B639F6B', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('75857928-0F24-4208-AFD0-08A569528748', 'L6', '高级二级', 'F2F2D91B-9FB6-411C-9D1F-42272B639F6B', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('832C65BF-B57B-4042-8D3F-B4B088B0B92C', 'L7', '资深一级', '3D448926-482F-4263-BA5D-8AFDED420CF7', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('DAC573F3-4508-411F-9493-5635E8151383', 'L8', '资深二级', '3D448926-482F-4263-BA5D-8AFDED420CF7', 1, datetime('now'));
INSERT OR IGNORE INTO job_level (id, code, name, grade_id, is_active, created_at) VALUES ('8CFFB723-FF48-49FE-AD7D-C5297605E09B', 'L9', '专家级', 'E066AA86-2CE5-49DA-B44C-29E83980EE37', 1, datetime('now'));