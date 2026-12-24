import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const DB_PATH = process.env.HRNEXT_DB ?? path.join(DATA_DIR, 'hrnext.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');
/** 迁移:按文件序执行 migrations/*.sql,PRAGMA user_version 记录进度 */
/** 模块加载即迁移:路由模块顶层查询依赖已就绪的表结构 */
migrate();
export function migrate() {
    const dir = path.resolve(__dirname, '..', 'src', 'migrations');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
    const current = db.prepare('PRAGMA user_version').get().user_version;
    for (const file of files) {
        const ver = parseInt(file.split('-')[0], 10);
        if (Number.isNaN(ver) || ver <= current)
            continue;
        const sql = fs.readFileSync(path.join(dir, file), 'utf-8');
        db.exec(sql);
        db.exec(`PRAGMA user_version = ${ver}`);
        console.log(`[db] migration ${file} applied (v${ver})`);
    }
}
export const uuid = () => crypto.randomUUID();
export const today = () => new Date().toISOString().slice(0, 10);
export const OPEN_END = '2199-12-31';
/** 统一响应信封:成功 {data,meta?} / 失败 {error:{code,message,traceId}} */
export function ok(res, data, meta) {
    res.json(meta ? { data, meta } : { data });
}
export function fail(res, status, code, message) {
    res.status(status).json({ error: { code, message, traceId: `local-${Date.now()}` } });
}
/** 业务异常 → 409 CONFLICT / 参数异常 → 400 */
export class BizError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
export function wrap(fn) {
    return async (req, res) => {
        try {
            await fn(req, res);
        }
        catch (e) {
            if (e instanceof BizError)
                fail(res, e.code === 'VALIDATION_FAILED' ? 400 : 409, e.code, e.message);
            else {
                console.error(e);
                fail(res, 500, 'INTERNAL', '服务器内部错误');
            }
        }
    };
}
