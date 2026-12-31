import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHrApp } from './hr-app.js';
import { migrate } from './db.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8100);
migrate();
const { app, close } = createHrApp();
/* 12-31 起默认监听 0.0.0.0:局域网二维码/跨设备 ClawBot 路由需要 LAN 可达;HRNEXT_HOST 可收回环(如仅本机使用且担心局域网暴露)。
   注意:个人版 API 无登录鉴权,0.0.0.0=局域网内任何人可读写 HR 数据——仅限可信局域网部署 */
const HOST = process.env.HRNEXT_HOST ?? '0.0.0.0';
app.listen(PORT, HOST, () => console.log(`[hrnext-personal] listening http://${HOST}:${PORT}`));
process.on('uncaughtException', e => console.error(e));
void close;
void __dirname;
