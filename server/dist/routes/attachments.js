import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, uuid, ok, BizError, wrap } from '../db.js';
export const attachRouter = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ATT_DIR = path.resolve(__dirname, '..', '..', 'data', 'attachments');
fs.mkdirSync(ATT_DIR, { recursive: true });
/* 上传核心(供各域适配路由复用) */
export function saveUpload(req, res, bizType, bizId) {
    const ct = req.headers['content-type'] || '';
    if (!ct.includes('multipart/form-data'))
        throw new BizError('VALIDATION_FAILED', '请用 multipart/form-data 上传');
    /* 手工解析 multipart(单文件):按 boundary 切分 */
    const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ct);
    if (!boundaryMatch)
        throw new BizError('VALIDATION_FAILED', '缺少 boundary');
    const boundary = '--' + (boundaryMatch[1] || boundaryMatch[2]);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        try {
            const body = Buffer.concat(chunks);
            if (!bizId)
                throw new BizError('VALIDATION_FAILED', 'bizId/rowId 必填');
            if (!['contract', 'infoset', 'pool'].includes(bizType))
                throw new BizError('VALIDATION_FAILED', '未知附件类型');
            /* 找第一个文件 part:headers 含 filename= */
            const parts = [];
            let idx = body.indexOf(boundary);
            while (idx >= 0) {
                parts.push({ start: idx, end: idx });
                idx = body.indexOf(boundary, idx + 1);
            }
            for (let i = 0; i + 1 < parts.length; i++) {
                const segStart = parts[i].end + boundary.length + 2;
                const segEnd = parts[i + 1].start - 2;
                if (segEnd <= segStart)
                    continue;
                const seg = body.subarray(segStart, segEnd);
                const headerEnd = seg.indexOf('\r\n\r\n');
                if (headerEnd < 0)
                    continue;
                const headers = seg.subarray(0, headerEnd).toString('utf-8');
                const fnMatch = /filename="([^"]*)"/i.exec(headers) || /filename=([^;\r\n]+)/i.exec(headers);
                if (!fnMatch)
                    continue; /* 非文件 part(普通字段) */
                const fileName = (fnMatch[1] || 'upload.bin').replace(/[/\\]/g, '_');
                const fileData = seg.subarray(headerEnd + 4);
                const ctMatch = /content-type:\s*([^\r\n]+)/i.exec(headers);
                const stored = uuid() + path.extname(fileName);
                fs.writeFileSync(path.join(ATT_DIR, stored), fileData);
                const attId = uuid();
                db.prepare(`INSERT INTO attachment (id, biz_type, biz_id, file_name, content_type, size_bytes, stored_name, created_at)
                    VALUES (?,?,?,?,?,?,?,?)`)
                    .run(attId, bizType, bizId, fileName, ctMatch ? ctMatch[1].trim() : 'application/octet-stream', fileData.length, stored, new Date().toISOString());
                ok(res, { id: attId, fileName });
                return;
            }
            throw new BizError('VALIDATION_FAILED', '未找到上传文件');
        }
        catch (e) {
            res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: e.message, traceId: `local-${Date.now()}` } });
        }
    });
}
/* 泛用上传入口:POST /api/emp/attachments?bizType=&bizId= */
attachRouter.post('/', wrap((req, res) => {
    const bizType = String(req.query.bizType || 'contract');
    const bizId = String(req.query.bizId || '');
    saveUpload(req, res, bizType, bizId);
}));
/* 列表 */
export function listFor(bizType, bizId) {
    const rows = db.prepare(`SELECT * FROM attachment WHERE biz_type = ? AND biz_id = ? ORDER BY created_at`).all(bizType, bizId);
    return rows.map(r => ({ id: r.id, fileName: r.file_name, contentType: r.content_type, sizeBytes: r.size_bytes, createdAt: r.created_at }));
}
attachRouter.get('/contracts/:id', wrap((req, res) => ok(res, listFor('contract', String(req.params.id)))));
attachRouter.get('/infosets/:rowId', wrap((req, res) => ok(res, listFor('infoset', String(req.params.rowId)))));
/* 下载/内容:GET /content/:attId */
attachRouter.get('/content/:attId', wrap((req, res) => {
    const r = db.prepare(`SELECT * FROM attachment WHERE id = ?`).get(req.params.attId);
    if (!r) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件不存在' } });
        return;
    }
    const file = path.join(ATT_DIR, String(r.stored_name));
    if (!fs.existsSync(file)) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: '附件文件缺失' } });
        return;
    }
    res.setHeader('Content-Type', String(r.content_type || 'application/octet-stream'));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(String(r.file_name))}`);
    fs.createReadStream(file).pipe(res);
}));
/* 删除:DELETE /:attId */
attachRouter.delete('/:attId', wrap((req, res) => {
    const r = db.prepare(`SELECT stored_name FROM attachment WHERE id = ?`).get(req.params.attId);
    if (r) {
        db.prepare(`DELETE FROM attachment WHERE id = ?`).run(req.params.attId);
        const file = path.join(ATT_DIR, String(r.stored_name));
        if (fs.existsSync(file))
            fs.unlinkSync(file);
    }
    ok(res, { deleted: true });
}));
