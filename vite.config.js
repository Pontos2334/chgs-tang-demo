import { defineConfig } from 'vite';
import fs from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

// 让 .geojson 可像 .json 一样被 import 为对象
const geojsonPlugin = {
  name: 'geojson-as-json',
  enforce: 'pre',
  load(id) {
    if (id.endsWith('.geojson')) {
      const raw = fs.readFileSync(id, 'utf-8');
      return `export default ${JSON.stringify(JSON.parse(raw))}`;
    }
  },
};

export default defineConfig({
  root: '.',
  plugins: [geojsonPlugin],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.CHGS_FRONTEND_PORT || 5173),
    open: false,
    proxy: {
      '/api': { target: process.env.CHGS_API_TARGET || 'http://127.0.0.1:3000', changeOrigin: true },
      '/uploads': { target: process.env.CHGS_API_TARGET || 'http://127.0.0.1:3000', changeOrigin: true },
    },
  },
  // 多页面：figures.html 是独立入口（人物网络图谱页）。dev 下 /figures.html 开箱即用，
  // 此处只为 production build 声明 input，否则 rollup 只打包 index.html。
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        figures: resolve(__dirname, 'figures.html'),
      },
    },
  },
});
