import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { db } from '../db.js';
const PLUGIN_DB = process.env.HRNEXT_PLUGIN_DB || path.join(os.homedir(), '.dsh-hr-personal', 'data', 'hrnext.db');
/* 8120 → Harness 插件库镜像(12-31 用户拍板:自动同步钩子)。
   两库同 schema(迁移 001~024 同源);按 id 整行替换(新增/修改均覆盖);删除不跟随(防误删插件端数据);
   插件库缺失/表缺失/库锁忙时静默跳过,不影响主流程;采集密码类列不迁移。 */
export function mirrorRow(table, id) {
    try {
        if (!fs.existsSync(PLUGIN_DB))
            return;
        const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
        if (!row)
            return;
        const pdb = new DatabaseSync(PLUGIN_DB);
        try {
            const exists = pdb.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);
            if (!exists)
                return;
            const targetCols = pdb.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
            const use = Object.keys(row).filter(c => targetCols.includes(c) && !/pwd|password/i.test(c));
            if (!use.includes('id'))
                return;
            pdb.exec('BEGIN IMMEDIATE');
            pdb.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
            pdb.prepare(`INSERT INTO ${table} (${use.join(', ')}) VALUES (${use.map(() => '?').join(', ')})`)
                .run(...use.map(c => row[c]));
            pdb.exec('COMMIT');
        }
        finally {
            pdb.close();
        }
    }
    catch (e) {
        console.error('[plugin-mirror]', table, id, e.message);
    }
}
