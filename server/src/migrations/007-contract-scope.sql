-- 007-contract-scope.sql — M3: 合同台账 scope 列(labor 劳动/other 其他)
ALTER TABLE contract ADD COLUMN scope TEXT NOT NULL DEFAULT 'labor';
CREATE INDEX IF NOT EXISTS ix_contract_scope ON contract(scope, status);
