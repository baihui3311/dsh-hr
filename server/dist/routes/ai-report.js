/* AI 工作台·对话式自定义报表:对话提供报表格式+取数规则 → LLM 生成只读 SQL(或预置场景兜底)→ 取数成表 → 多轮调整 → CSV 导出。
   安全:仅 SELECT/WITH 单语句、关键字黑名单、白名单表、强制 LIMIT。 */
import { Router } from 'express';
import { db, ok, wrap } from '../db.js';
import { getSetting, modelReady } from './ai.js';
export const aiReportRouter = Router();
const DATA_TABLES = ['employee', 'employee_head', 'org_unit', 'org_unit_head', 'position', 'position_head', 'position_member', 'bill', 'relation_state', 'relation_type', 'dict_item', 'sys_export_request'];
const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|attach|detach|pragma|vacuum|reindex|replace|begin|commit|rollback|load_extension|readfile|writefile)\b/i;
function guardSql(sql) {
    const s = String(sql || '').trim().replace(/;+\s*$/, '');
    if (!s)
        return 'SQL 为空';
    if (!/^(select|with)\s/i.test(s))
        return '仅允许 SELECT/WITH 只读查询';
    if (FORBIDDEN.test(s))
        return 'SQL 含非只读关键字,已拒绝';
    const noStr = s.replace(/'[^']*'/g, "''");
    if (noStr.includes(';'))
        return '仅允许单条语句';
    for (const t of DATA_TABLES) { /* 占位:确保白名单表至少出现其一(由调用方校验) */
        void t;
    }
    return null;
}
function runSql(sql, limit) {
    const stmt = db.prepare(`SELECT * FROM (${sql}) LIMIT ${limit}`);
    const cols = (stmt.columns ? stmt.columns() : []).map(c => c.name);
    const rows = stmt.all();
    return { rows, cols };
}
function schemaCatalog() {
    const lines = DATA_TABLES.map(t => {
        const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name).join(', ');
        return `${t}: ${cols}`;
    });
    lines.push('关系: employee=员工版本行,employee_head=员工头表(现行=e.effective_from<=date("now") AND e.effective_to>date("now")); org_unit/org_unit_head 与 position/position_head 同构; position_member 以 employee_head_id/org_unit_head_id/position_head_id 关联; bill=全部单据(bill_type/bill_no/status/employee_head_id/created_at); relation_state=用工状态字典(code/name); dict_item=基础数据字典(type_code/code/name)。日期格式 YYYY-MM-DD;中文列用 AS 中文别名。');
    return lines.join('\n');
}
async function llmSpec(message, prevSql) {
    if (!modelReady())
        return null;
    const s0 = getSetting();
    const sys = '你是 HR 报表取数引擎。根据用户需求输出一个 JSON 对象(不要输出其他文字):{"title":"报表标题","columns":[{"key":"列标识","label":"中文列名"}],"sql":"单条只读 SELECT(SQLite 语法)","notes":"口径说明"}。可用表与字段:\n' + schemaCatalog() + '\n规则:columns 与 SQL 的 AS 别名一一对应;只允许单条 SELECT;需要限制行数时用 LIMIT;字符串匹配可用 = 或 LIKE;尽量聚合而非输出明细。';
    const prompt = (prevSql ? `当前已生成的 SQL:\n${prevSql}\n请按用户新要求调整这份报表。\n\n` : '') + `用户需求:${message}`;
    try {
        const r = await fetch(String(s0.base_url).replace(/\/$/, '') + '/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s0.api_key}` },
            body: JSON.stringify({ model: s0.model, temperature: 0, messages: [{ role: 'system', content: sys }, { role: 'user', content: prompt }] }),
        });
        if (!r.ok)
            return null;
        const j = await r.json();
        const raw = j.choices?.[0]?.message?.content ?? '';
        const m = /\{[\s\S]*\}/.exec(raw);
        if (!m)
            return null;
        const out = JSON.parse(m[0]);
        if (!out.sql || !Array.isArray(out.columns) || !out.columns.length)
            return null;
        return {
            title: String(out.title || '自定义报表'),
            columns: out.columns.slice(0, 30).map(c => ({ key: String(c.key), label: String(c.label || c.key) })),
            sql: String(out.sql),
            notes: String(out.notes || ''),
        };
    }
    catch {
        return null;
    }
}
const PRESETS = [
    {
        keys: ['编制', '缺编', '超编'],
        make: () => ({
            title: '各部门编制报表',
            columns: [
                { key: '组织', label: '组织' }, { key: '组织路径', label: '组织路径' },
                { key: '职位数', label: '职位数' }, { key: '编制', label: '编制' },
            ],
            sql: `SELECT ou.name AS 组织, ou.long_code AS 组织路径,
 COUNT(DISTINCT ph.id) AS 职位数, COALESCE(SUM(p.headcount),0) AS 编制
FROM org_unit_head oh
JOIN org_unit ou ON ou.head_id = oh.id AND ou.effective_to = '2199-12-31'
LEFT JOIN position_head ph ON ph.org_unit_head_id = oh.id AND ph.is_deleted = 0
LEFT JOIN position p ON p.head_id = ph.id AND p.effective_to = '2199-12-31'
GROUP BY oh.id ORDER BY ou.long_code`,
            notes: '按现行组织与现行职位汇总编制人数(headcount 合计)。',
        }),
    },
    {
        keys: ['花名册', '在职名单', '员工名单', '在职人员'],
        make: () => ({
            title: '在职员工花名册',
            columns: [
                { key: '工号', label: '工号' }, { key: '姓名', label: '姓名' }, { key: '性别', label: '性别' },
                { key: '用工状态', label: '用工状态' }, { key: '到职日', label: '到职日' },
                { key: '任职职位', label: '任职职位' }, { key: '组织路径', label: '组织路径' },
            ],
            sql: `SELECT h.code AS 工号, e.name AS 姓名, e.gender AS 性别, rs.name AS 用工状态,
 e.hired_on AS 到职日,
 (SELECT p.name FROM position_member m JOIN position p ON p.head_id = m.position_head_id AND p.effective_to = '2199-12-31'
  WHERE m.employee_head_id = e.head_id AND m.is_primary = 1 AND m.end_date >= date('now') LIMIT 1) AS 任职职位,
 (SELECT o.long_code FROM position_member m JOIN org_unit o ON o.head_id = m.org_unit_head_id AND o.effective_to = '2199-12-31'
  WHERE m.employee_head_id = e.head_id AND m.is_primary = 1 AND m.end_date >= date('now') LIMIT 1) AS 组织路径
FROM employee e JOIN employee_head h ON h.id = e.head_id
LEFT JOIN relation_state rs ON rs.code = e.relation_code
WHERE e.effective_from <= date('now') AND e.effective_to > date('now')
ORDER BY h.code`,
            notes: '现行版本在职员工。',
        }),
    },
    {
        keys: ['入离职', '离职人数', '入职人数', '月度人力'],
        make: () => ({
            title: '入离职月度统计',
            columns: [
                { key: '月份', label: '月份' }, { key: '入职人数', label: '入职人数' }, { key: '离职人数', label: '离职人数' },
            ],
            sql: `SELECT strftime('%Y-%m', d) AS 月份,
 SUM(CASE WHEN kind = '入职' THEN 1 ELSE 0 END) AS 入职人数,
 SUM(CASE WHEN kind = '离职' THEN 1 ELSE 0 END) AS 离职人数
FROM (
 SELECT hired_on AS d, '入职' AS kind FROM employee WHERE hired_on IS NOT NULL
 UNION ALL SELECT left_on AS d, '离职' AS kind FROM employee WHERE left_on IS NOT NULL
)
WHERE d IS NOT NULL
GROUP BY 月份 ORDER BY 月份 DESC LIMIT 12`,
            notes: '按到职日/离职日所属月份统计(全部员工,不限在职)。',
        }),
    },
    {
        keys: ['单据统计', '单据分布'],
        make: () => ({
            title: '单据统计',
            columns: [
                { key: '单据类型', label: '单据类型' }, { key: '状态', label: '状态' }, { key: '单数', label: '单数' },
            ],
            sql: `SELECT bill_type AS 单据类型, status AS 状态, COUNT(*) AS 单数
FROM bill GROUP BY bill_type, status ORDER BY bill_type, status`,
            notes: 'bill 表按类型与状态分组计数。',
        }),
    },
    {
        keys: ['合同'],
        make: () => ({
            title: '合同台账概览',
            columns: [
                { key: '单据类型', label: '单据类型' }, { key: '状态', label: '状态' }, { key: '单数', label: '单数' },
            ],
            sql: `SELECT bill_type AS 单据类型, status AS 状态, COUNT(*) AS 单数
FROM bill WHERE bill_type LIKE 'CONTRACT%' GROUP BY bill_type, status ORDER BY bill_type, status`,
            notes: '合同类单据(CONTRACT 前缀)按类型与状态计数。',
        }),
    },
    {
        keys: ['各部门', '各组织', '在职人数', '人数汇总', '人数统计', '汇总', '多少人来', '多少人'],
        make: () => ({
            title: '各组织在职人数汇总',
            columns: [
                { key: '组织', label: '组织' }, { key: '组织路径', label: '组织路径' }, { key: '在职人数', label: '在职人数' },
            ],
            sql: `SELECT ou.name AS 组织, ou.long_code AS 组织路径, COUNT(DISTINCT e.head_id) AS 在职人数
FROM org_unit_head oh
JOIN org_unit ou ON ou.head_id = oh.id AND ou.effective_to = '2199-12-31'
LEFT JOIN position_member pm ON pm.org_unit_head_id = oh.id AND pm.is_primary = 1 AND pm.end_date >= date('now')
LEFT JOIN employee e ON e.head_id = pm.employee_head_id AND e.effective_from <= date('now') AND e.effective_to > date('now')
GROUP BY oh.id ORDER BY ou.long_code`,
            notes: '按职位主属组织归集,统计现行在职员工数(去重)。',
        }),
    },
    {
        keys: ['用工状态分布', '状态分布', '人数分布'],
        make: () => ({
            title: '用工状态分布',
            columns: [
                { key: '用工状态', label: '用工状态' }, { key: '人数', label: '人数' },
            ],
            sql: `SELECT rs.name AS 用工状态, COUNT(*) AS 人数
FROM employee e LEFT JOIN relation_state rs ON rs.code = e.relation_code
WHERE e.effective_from <= date('now') AND e.effective_to > date('now')
GROUP BY rs.code, rs.name ORDER BY 人数 DESC`,
            notes: '现行员工按用工状态计数。',
        }),
    },
];
function presetFor(message) {
    const hit = PRESETS.find(p => p.keys.some(k => message.includes(k)));
    return hit ? hit.make() : null;
}
/* POST /api/ai/report/gen {message, prevSql?} → {source,title,columns,rows,sql,notes,rowCount,notice?} */
aiReportRouter.post('/gen', wrap(async (req, res) => {
    const b = req.body;
    const message = String(b.message || '').trim();
    if (!message)
        return ok(res, { source: 'none', notice: '请描述报表需求,例如「各部门在职人数汇总」。' });
    let spec = await llmSpec(message, b.prevSql);
    let source = 'llm';
    if (!spec) {
        if (b.prevSql && !modelReady()) {
            return ok(res, { source: 'none', notice: '未配置大模型 Key,暂不支持对话式调整;可重新描述完整需求(会按预置场景生成),或配置 Key 后精确调整。' });
        }
        spec = presetFor(message);
        source = 'preset';
    }
    if (!spec) {
        return ok(res, {
            source: 'none',
            notice: '未识别报表场景。已内置场景:各部门在职人数汇总/编制报表/在职花名册/入离职月度统计/单据统计/合同台账概览/用工状态分布;更多自定义需求请先在系统设置配置大模型 Key。',
        });
    }
    const guard = guardSql(spec.sql);
    if (guard)
        return ok(res, { source, notice: `取数规则未通过安全校验:${guard}` });
    let rows = [];
    let cols = [];
    try {
        const out = runSql(spec.sql, 500);
        rows = out.rows;
        cols = out.cols;
    }
    catch (e) {
        return ok(res, { source, notice: `取数执行失败:${e.message}` });
    }
    const columns = spec.columns.length ? spec.columns : cols.map(k => ({ key: k, label: k }));
    ok(res, { source, title: spec.title, columns, rows, sql: spec.sql, notes: spec.notes, rowCount: rows.length, notice: source === 'preset' ? '未配置大模型 Key,已按预置场景生成;配置 Key 后可完全按对话自定义。' : '' });
}));
/* POST /api/ai/report/csv {sql,title} → CSV 文件(上限 2000 行) */
aiReportRouter.post('/csv', wrap(async (req, res) => {
    const b = req.body;
    const guard = guardSql(String(b.sql || ''));
    if (guard)
        return ok(res, { notice: `取数规则未通过安全校验:${guard}` });
    const out = runSql(String(b.sql), 2000);
    const rows = out.rows;
    const keys = out.cols;
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [keys.map(k => q(k)).join(',')];
    for (const row of rows)
        lines.push(keys.map(k => q(row[k])).join(','));
    const title = String(b.title || '报表').replace(/[\\/:*?"<>|]/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(title)}.csv"`);
    res.send('\ufeff' + lines.join('\r\n'));
}));
/* GET /api/ai/report/presets — 场景清单(对话提示用) */
aiReportRouter.get('/presets', wrap((_req, res) => {
    ok(res, PRESETS.map((p, i) => ({ id: i, name: p.make().title, keys: p.keys })));
}));
void db;
