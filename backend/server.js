// Fastify 后端入口：API + 静态托管（生产 serve dist/ + uploads/）。
// 阶段 0：骨架 + /api/health。路由模块在后续阶段 register。
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import './db.js'; // 初始化 SQLite（副作用 import）

import customPointsRoutes from './routes/custom-points.js';
import notesRoutes from './routes/notes.js';
import imagesRoutes from './routes/images.js';
import figuresRoutes from './routes/figures.js';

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

// 健康检查（阶段 0 打通代理用）
app.get('/api/health', async () => ({ status: 'ok' }));

// 静态托管：图片目录（dev 由 Vite proxy /uploads，生产由这里直出）
const UPLOADS_DIR = join(__dirname, 'uploads');
mkdirSync(UPLOADS_DIR, { recursive: true });
app.register(fastifyStatic, {
  root: UPLOADS_DIR,
  prefix: '/uploads/',
  decorateReply: false,
});

// 生产：构建产物存在则由后端单进程托管前端
const distDir = join(__dirname, '..', 'dist');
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
