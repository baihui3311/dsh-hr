import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail } from './db.js';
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
import { preentryRouter } from './routes/preentry.js';
import { recRouter } from './routes/rec.js';
import { aiRouter } from './routes/ai.js';
import { reportsRouter } from './routes/reports.js';
import { attachRouter } from './routes/attachments.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 构建个人版 Express 应用(路由+静态托管),不监听端口——standalone 与 DSH 插件形态共用 */
export function createHrApp(opts = {}) {
    const app = express();
    app.use(express.json({ limit: '50mb', strict: false })); /* strict:false 允许顶层字面量(如封存接口的裸 boolean) */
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
    app.use('/api/emp', preentryRouter);
    app.use('/api/rec', recRouter);
    app.use('/api/ai', aiRouter);
    app.use('/api/report', reportsRouter);
    app.use('/api/emp/attachments', attachRouter);
    app.use('/api/emp', empRouter);
    app.use('/api/emp', historyRouter);
    app.use('/api/emp', blacklistRouter);
    app.use('/api/emp/bills', historyRouter);
    /* API 兜底信封(未匹配端点) */
    app.use('/api', (_req, res) => fail(res, 404, 'NOT_FOUND', '请求未命中任何端点（404）'));
    /* 前端静态托管:web-dist 存在时服务(standalone 与 DSH 共用);DSH 形态注入前缀脚本 */
    const webDist = opts.webDistDir ?? path.resolve(__dirname, '..', '..', 'web-dist');
    const spaPrefix = opts.spaPrefix ?? '';
    const hasWeb = fs.existsSync(path.join(webDist, 'index.html'));
    const serveIndex = (res) => {
        let html = fs.readFileSync(path.join(webDist, 'index.html'), 'utf-8');
        if (spaPrefix) {
            /* DSH 形态:同源根路径属于宿主,注入 history 路由垫片 + fetch/链接前缀 + 资源路径改写 */
            html = html.split('"/assets/').join(`"${spaPrefix}/app/assets/`);
            const bp = `${spaPrefix}/app`;
            const inject = `<script>(function(){var BP='${bp}';
function stripPath(){var pn=location.pathname;if(pn.indexOf(BP)!==0)return;var rest=pn.slice(BP.length);if(rest===''||rest==='/index.html')rest='/';var n=rest+location.search+location.hash;if(n!==pn)history.replaceState(null,'',n)}
try{stripPath()}catch(e){}
var ps=history.pushState,rs=history.replaceState;
history.pushState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return ps.call(history,s,t,u)};
history.replaceState=function(s,t,u){if(typeof u==='string'&&u.charAt(0)==='/'&&u.indexOf(BP)!==0)u=BP+u;return rs.call(history,s,t,u)};
window.addEventListener('popstate',function(){stripPath()},true);
var of=window.fetch;window.fetch=function(u,o){if(typeof u==='string'&&u.startsWith('/api/'))u='${spaPrefix}'+u;return of.call(window,u,o)};
document.addEventListener('click',function(ev){var a=ev.target&&ev.target.closest&&ev.target.closest('a[href^="/api/"]');if(a)a.href='${spaPrefix}'+a.getAttribute('href')},true)})()</script>`;
            html = html.includes('</head>') ? html.replace('</head>', inject + '</head>') : html + inject;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(html);
    };
    if (hasWeb) {
        /* DSH 形态:/app 与 / 的 index.html 文档请求必须走 serveIndex(注入垫片),express.static 直接回原文档会缺注入致路由跳出前缀 */
        const appStatic = express.static(webDist);
        app.use('/app', (req, res, next) => {
            if (spaPrefix && (req.path === '/' || req.path === '/index.html')) { serveIndex(res); return; }
            appStatic(req, res, next);
        });
        /* standalone 形态:index.html 以根路径 /assets/* 引用资源,需根路径 static 直接命中返回正确 MIME(否则落入 catch-all 回 index.html,ES module MIME 校验失败致页面空白);DSH 形态资源指向 ${spaPrefix}/app/assets 仍由上行 /app static 命中,行为不变 */
        const rootStatic = express.static(webDist);
        app.use((req, res, next) => {
            if (spaPrefix && (req.path === '/' || req.path === '/index.html')) { serveIndex(res); return; }
            rootStatic(req, res, next);
        });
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
