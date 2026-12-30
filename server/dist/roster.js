/* 花名册共享数据源(P190):sys.ts 导出申请下载 与 reports.ts /roster.csv 共用同一查询与字段目录 */
import { db } from './db.js';
export const EXPORT_FIELD_DEFS = [
    { key: 'Code', label: '工号', sensitive: false },
    { key: 'Name', label: '姓名', sensitive: false },
    { key: 'Gender', label: '性别', sensitive: false },
    { key: 'RelationState', label: '用工状态', sensitive: false },
    { key: 'HiredOn', label: '到职日', sensitive: false },
    { key: 'LeftOn', label: '离职日', sensitive: false },
    { key: 'OrgPath', label: '组织路径', sensitive: false },
    { key: 'Position', label: '任职职位', sensitive: false },
    { key: 'Mobile', label: '手机', sensitive: true },
    { key: 'Email', label: '邮箱', sensitive: true },
    { key: 'BirthDate', label: '出生日期', sensitive: true },
];
export function todayStr() { return new Date().toISOString().slice(0, 10); }
export const exportRosterRows = () => db.prepare(`
  SELECT h.code AS code, e.name AS name, e.gender AS gender, rs.name AS relation_state,
         e.hired_on AS hired_on, e.left_on AS left_on, e.mobile AS mobile, e.email AS email, e.birth_date AS birth_date,
         (SELECT o.long_code FROM position_member m JOIN org_unit o ON o.head_id = m.org_unit_head_id AND o.effective_to = ?
          WHERE m.employee_head_id = e.head_id AND m.is_primary = 1 AND m.end_date >= ? LIMIT 1) AS org_path,
         (SELECT p.name FROM position_member m JOIN position p ON p.head_id = m.position_head_id AND p.effective_to = ?
          WHERE m.employee_head_id = e.head_id AND m.is_primary = 1 AND m.end_date >= ? LIMIT 1) AS position_name
  FROM employee e
  JOIN employee_head h ON h.id = e.head_id
  LEFT JOIN relation_state rs ON rs.code = e.relation_code
  WHERE e.effective_from <= ? AND e.effective_to > ?`).all(todayStr(), todayStr(), todayStr(), todayStr(), todayStr(), todayStr());
export const exportFieldValues = (f, r) => {
    switch (f.key) {
        case 'Code': return r.code ?? '';
        case 'Name': return r.name ?? '';
        case 'Gender': return r.gender ?? '';
        case 'RelationState': return r.relation_state ?? '';
        case 'HiredOn': return (r.hired_on ?? '').slice(0, 10);
        case 'LeftOn': return (r.left_on ?? '').slice(0, 10);
        case 'OrgPath': return r.org_path ?? '';
        case 'Position': return r.position_name ?? '';
        case 'Mobile': return r.mobile ?? '';
        case 'Email': return r.email ?? '';
        case 'BirthDate': return (r.birth_date ?? '').slice(0, 10);
        default: return '';
    }
};
export const buildRosterCsv = (fields) => {
    const rows = exportRosterRows();
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const lines = [fields.map(f => q(f.label)).join(',')];
    for (const row of rows)
        lines.push(fields.map(f => q(exportFieldValues(f, row))).join(','));
    return '\ufeff' + lines.join('\r\n');
};
