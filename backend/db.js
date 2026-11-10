// SQLite 连接 + schema 初始化。用 Node 内置的 node:sqlite（DatabaseSync，同步 API，
// 与 better-sqlite3 几乎一致）——零原生编译依赖。Node 26 起 node:sqlite 稳定可用。
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.CHGS_DB_PATH ? resolve(process.env.CHGS_DB_PATH) : join(__dirname, 'data', 'app.db');
const SCHEMA_PATH = join(__dirname, 'data', 'schema.sql');
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// 首次启动建表（IF NOT EXISTS，幂等）
db.exec(readFileSync(SCHEMA_PATH, 'utf-8'));

// updated_at 自动更新触发器
db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_custom_points_updated
  AFTER UPDATE ON custom_points
  BEGIN
    UPDATE custom_points SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_notes_updated
  AFTER UPDATE ON notes
  BEGIN
    UPDATE notes SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
`);

console.log(`[db] SQLite (node:sqlite) ready at ${DB_PATH}`);
