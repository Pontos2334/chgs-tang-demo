import { defineConfig } from 'vite';
import fs from 'fs';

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
    port: 5173,
    open: false,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true },
      '/uploads': { target: 'http://127.0.0.1:3000', changeOrigin: true },
    },
  },
});
