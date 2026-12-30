-- 022 定时任务目录名修复:bills.futureEffect 在 005 中因编码双重损坏入库乱码(2026-12-30 用户报看不懂)
-- 乱码修复模式:已执行迁移的历史乱码=源文件改正(新装环境)+追加 UPDATE 迁移修存量,双管齐下
UPDATE job SET name = '变动单到期自动生效(每小时扫描)' WHERE code = 'bills.futureEffect';
