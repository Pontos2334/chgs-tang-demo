// Fastify 后端入口：API + 静态托管（生产 serve dist/ + uploads/）。
// 阶段 0：骨架 + /api/health。路由模块在后续阶段 register。
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import './db.js'; // 初始化 SQLite（副作用 import）

import customPointsRoutes from './routes/custom-points.js';
import notesRoutes from './routes/notes.js';
import imagesRoutes from './routes/images.js';
import figuresRoutes from './routes/figures.js';
import backupRoutes from './routes/backup.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';

const app = Fastify({ logger: true });

// multipart 解析（图片上传），阶段 4 启用；上限 6MB
app.register(fastifyMultipart, {
  limits: { fileSize: 6 * 1024 * 1024 },
});

// API 路由
app.register(customPointsRoutes, { prefix: '/api' });
app.register(notesRoutes, { prefix: '/api' });
app.register(imagesRoutes, { prefix: '/api' });
app.register(figuresRoutes, { prefix: '/api' });
app.register(backupRoutes, { prefix: '/api' });

// 健康检查（阶段 0 打通代理用）
app.get('/api/health', async () => ({ status: 'ok' }));

// 停止服务：网页「停止服务」按钮触发。先回 200，再延时关闭前端 dev 进程与本后端。
// 延时是为了让响应经 Vite proxy 顺利返回浏览器后再杀进程。生产模式无前端 PID 文件，仅停后端。
app.post('/api/shutdown', async (_req, reply) => {
  reply.send({ status: 'shutting down' });
  setTimeout(() => {
    // 关闭前端 dev 进程（仅 start.sh 启动的 dev 环境存在该 PID 文件）
    try {
      const pidPath = join(__dirname, '..', '.logs', 'frontend.pid');
      const pid = Number(readFileSync(pidPath, 'utf-8').trim());
      if (pid) process.kill(pid, 'SIGTERM');
    } catch { /* 无前端进程或已退出，忽略 */ }
    // 关闭本后端：优雅关闭连接后退出
    app.close().catch(() => {}).finally(() => process.exit(0));
  }, 600);
});

// 静态托管：图片目录（dev 由 Vite proxy /uploads，生产由这里直出）
const UPLOADS_DIR = resolve(process.env.CHGS_UPLOADS_DIR || process.env.UPLOADS_DIR || join(__dirname, 'uploads'));
mkdirSync(UPLOADS_DIR, { recursive: true });
app.register(fastifyStatic, {
  root: UPLOADS_DIR,
  prefix: '/uploads/',
  decorateReply: false,
});

// 生产：构建产物存在则由后端单进程托管前端
const distDir = resolve(process.env.CHGS_DIST_DIR || join(__dirname, '..', 'dist'));
if (existsSync(distDir)) {
  app.register(fastifyStatic, {
    root: distDir,
    prefix: '/',
    decorateReply: false,
  });
}

app.listen({ port: PORT, host: HOST })
  .then(() => app.log.info(`backend listening on http://${HOST}:${PORT}`))
  .catch((err) => { app.log.error(err); process.exit(1); });
