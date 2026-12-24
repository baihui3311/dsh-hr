/* esbuild bundle 入口:把 db.js+hr-app.js+routes+express 打成单文件(node: 内建保持 external) */
export { migrate, db, DATA_DIR, DB_PATH, ok, fail, uuid, today, OPEN_END } from './dist/db.js';
export { createHrApp } from './dist/hr-app.js';
