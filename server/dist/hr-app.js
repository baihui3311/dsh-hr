import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, ok, fail } from './db.js';
import { orgRouter } from './routes/org.js';
import { positionRouter } from './routes/positions.js';
import { sysRouter } from './routes/sys.js';
import { empRouter } from './routes/emp.js';
import { blacklistRouter } from './routes/blacklist.js';
import { historyRouter } from './routes/history.js';
import { settingsRouter, stateRulesRouter } from './routes/settings.js';
import { billsRouter } from './routes/bills.js';
import { contractsRouter } from './routes/contracts.js';
import { infosetsRouter } from './routes/infosets.js';
import { infosetParseRouter } from './routes/infoset-parse.js';
import { aiReportRouter } from './routes/ai-report.js';
import { preentryRouter } from './routes/preentry.js';
import { recRouter } from './routes/rec.js';
import { recruitRouter } from './routes/recruit.js';
import { aiRouter } from './routes/ai.js';
import { integrationsRouter } from './routes/integrations.js';
import { reportsRouter } from './routes/reports.js';
import { attachRouter } from './routes/attachments.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 构建个人版 Express 应用(路由+静态托管),不监听端口——standalone 与 DSH 插件形态共用 */
export function createHrApp(opts = {}) {
    const app = express();
    app.use(express.json({ limit: '50mb', strict: false })); /* strict:false 允许顶层字面量(如封存接口的裸 boolean) */
    app.use('/api/integrations/wx/callback', express.text({ type: ['text/xml', 'application/xml', 'text/plain'], limit: '64kb' })); /* 测试号回调 XML raw body(express.json 不处理 XML) */
    /* 单用户免登录:auth 系列返回固定本地用户,前端 session/守卫无痛 */
    app.get('/api/auth/me', (_req, res) => {
        res.json({ data: { id: 'local', userName: 'personal', displayName: '个人版', isAdmin: true, permissions: ['*'] } });
    });
    app.post('/api/auth/login', (_req, res) => {
        res.json({ data: { id: 'local', userName: 'personal', displayName: '个人版', isAdmin: true, permissions: ['*'] } });
    });
    app.post('/api/auth/logout', (_req, res) => { res.json({ data: true }); });
    app.use('/api/org', orgRouter);
    app.use('/api/org', positionRouter);
    app.use('/api/sys', sysRouter);
    app.use('/api/sys', settingsRouter);
    app.use('/api/org/state-rules', stateRulesRouter);
    app.use('/api/emp/bills', billsRouter);
    app.use('/api/emp/contracts', contractsRouter);
    app.use('/api/emp/infosets', infosetsRouter);
    app.use('/api/ai/infoset', infosetParseRouter);
    app.use('/api/ai/report', aiReportRouter);
    app.use('/api/emp', preentryRouter);
    app.use('/api/rec', recRouter);
    app.use('/api/recruit', recruitRouter);
    app.use('/api/ai', aiRouter);
    app.use('/api/integrations/wx', integrationsRouter);
    app.use('/api/report', reportsRouter);
    app.use('/api/emp/attachments', attachRouter);
    app.use('/api/emp', empRouter);
    app.use('/api/emp', historyRouter);
    app.use('/api/emp', blacklistRouter);
    app.use('/api/emp/bills', historyRouter);
    /* API 兜底信封(未匹配端点) */
    /* GET /api/init/status — 初始化向导状态( historical 死端点补齐 2026-12-30):按库内真实数据判定各步骤完成度 */
    app.get('/api/init/status', (_req, res) => {
        const cnt = (sql) => db.prepare(sql).get().c;
        const now = new Date().toISOString().slice(0, 10);
        const orgN = cnt(`SELECT COUNT(*) AS c FROM org_unit_head`);
        const posN = cnt(`SELECT COUNT(*) AS c FROM position_head WHERE is_deleted = 0`);
        const empN = cnt(`SELECT COUNT(*) AS c FROM employee WHERE effective_from <= '${now}' AND effective_to > '${now}'`);
        let gradeN = 0;
        try {
            gradeN = cnt(`SELECT COUNT(*) AS c FROM job_grade`);
        }
        catch {
            gradeN = 0;
        }
        let wfN = 0;
        try {
            wfN = cnt(`SELECT COUNT(*) AS c FROM wf_role`);
        }
        catch {
            wfN = 0;
        }
        const contractN = cnt(`SELECT COUNT(*) AS c FROM bill WHERE bill_type LIKE 'CONTRACT%'`);
        const otherContractN = cnt(`SELECT COUNT(*) AS c FROM bill WHERE bill_type NOT LIKE 'CONTRACT%'`);
        ok(res, {
            freshInstall: orgN === 0 && empN === 0,
            required: [
                { kind: 'org', done: orgN > 0 },
                { kind: 'position', done: posN > 0 },
                { kind: 'employee', done: empN > 0 },
            ],
            optional: [
                { kind: 'grade', done: gradeN > 0 },
                { kind: 'workflow', done: wfN > 0 },
                { kind: 'contract', done: contractN > 0 },
                { kind: 'other-contract', done: otherContractN > 0 },
            ],
        });
    });
    app.use('/api', (_req, res) => fail(res, 404, 'NOT_FOUND', '请求未命中任何端点（404）'));
    /* 前端静态托管:web-dist 存在时服务(standalone 与 DSH 共用);DSH 形态注入前缀脚本 */
    const webDist = opts.webDistDir ?? path.resolve(__dirname, '..', '..', 'web-dist');
    const spaPrefix = opts.spaPrefix ?? '';
    const hasWeb = fs.existsSync(path.join(webDist, 'index.html'));
    const serveIndex = (res) => {
        let html = fs.readFileSync(path.join(webDist, 'index.html'), 'utf-8');
        if (spaPrefix) {
            /* DSH 形态:同源根路径属于宿主,注入 history 路由垫片 + fetch/链接前缀 + 资源路径改写 + 隐藏 SPA 自身侧栏(插件轨承担导航,避免双轨) */
            html = html.split('"/assets/').join(`"${spaPrefix}/app/assets/`);
            html = html.replace('</head>', '<style>.side{display:none!important}.layout,.layout.collapsed{grid-template-columns:1fr!important}</style></head>');
            const shim = `<script>(function(){var BP='${spaPrefix}/app';
function stripPath(){var pn=location.pathname;if(pn.indexOf(BP)!==0)return;var rest=pn.slice(BP.length);if(rest===''||rest==='/index.html')history.replaceState(null,'',BP+'/');}
try{stripPath()}catch(e){}
var ps=history.pushState,rs=history.replaceState;
history.pushState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return ps.call(history,s,t,u)};
history.replaceState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return rs.call(history,s,t,u)}})()</script>`;
            const inject = `<script>(function(){var of=window.fetch;window.fetch=function(u,o){if(typeof u==='string'&&u.startsWith('/api/'))u='${spaPrefix}'+u;return of.call(window,u,o)};document.addEventListener('click',function(ev){var a=ev.target&&ev.target.closest&&ev.target.closest('a[href^="/api/"]');if(a)a.href='${spaPrefix}'+a.getAttribute('href')},true)})()</script>`;
            html = html.includes('</head>') ? html.replace('</head>', shim + inject + '</head>') : html + shim + inject;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(html);
    };
    if (hasWeb) {
        /* DSH 形态:/app 与 /app/index.html 必须走 serveIndex(垫片+fetch前缀+hide-side 注入),否则静态直出裸 HTML 导致面板内双轨与跳转丢前缀 */
        if (spaPrefix) {
            app.get(['/app', '/app/index.html'], (_req, res) => { serveIndex(res); });
        }
        app.use('/app', express.static(webDist));
        /* standalone 形态:index.html 以根路径 /assets/* 引用资源,需根路径 static 直接命中返回正确 MIME(否则落入 catch-all 回 index.html,ES module MIME 校验失败致页面空白);DSH 形态资源指向 ${spaPrefix}/app/assets 仍由上行 /app static 命中,行为不变 */
        app.use(express.static(webDist));
        app.get(/^\/(?!api\/).*/, (req, res) => {
            if (spaPrefix && (req.path === '/' || req.path === '/index.html')) {
                serveIndex(res);
                return;
            }
            if (spaPrefix) {
                /* SPA 路由路径(如 /org):仍回 index.html(带注入);资源 /app/assets 由 static 命中 */
                serveIndex(res);
                return;
            }
            res.sendFile(path.join(webDist, 'index.html'));
        });
    }
    const close = () => {
        /* node:sqlite DatabaseSync 由 GC 释放;无长驻句柄需显式关闭 */
    };
    return { app, close };
}
