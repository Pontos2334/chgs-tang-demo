-- 笔记 + 自定义点 + 图片 数据库 schema
-- 单文件 SQLite（backend/data/app.db），首次启动由 db.js 执行本文件建表。

PRAGMA journal_mode = WAL;          -- 并发读不阻塞写
PRAGMA foreign_keys = ON;           -- 开启外键（含 ON DELETE CASCADE）

-- 自定义点：用户创建的政区点，前端作为一等公民进 pointLayers，
-- 参与 applyYear 时间过滤、searchPlaces 搜索、styleFor/radiusFor 渲染。
CREATE TABLE IF NOT EXISTS custom_points (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  modern_name   TEXT,
  dynasty       TEXT,               -- 可空；若填须为 14 朝代之一（前端校验）
  start_year    INTEGER NOT NULL,
  end_year      INTEGER NOT NULL,
  type          TEXT NOT NULL,      -- 受限于 styleFor/radiusFor 已知枚举
  note          TEXT,
  lng           REAL NOT NULL,      -- 经度（GeoJSON 顺序：[lng, lat]）
  lat           REAL NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_custom_points_year ON custom_points(start_year, end_year);

-- 笔记：可挂到历史点（point_key 属性指纹）或自定义点（custom_point_id）。二者互斥。
-- supplement_* 是用户补充的起止时间，不改 CHGS 原数据。
CREATE TABLE IF NOT EXISTS notes (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  point_key             TEXT,             -- 历史点指纹（前端 fingerprint.js 产出）
  custom_point_id       INTEGER,          -- 自定义点外键
  title                 TEXT NOT NULL,
  body                  TEXT NOT NULL,    -- 纯文本
  supplement_start_year INTEGER,
  supplement_end_year   INTEGER,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((point_key IS NOT NULL AND custom_point_id IS NULL)
      OR (point_key IS NULL AND custom_point_id IS NOT NULL)),
  FOREIGN KEY (custom_point_id) REFERENCES custom_points(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_notes_point_key       ON notes(point_key);
CREATE INDEX IF NOT EXISTS idx_notes_custom_point_id ON notes(custom_point_id);

-- 图片：可挂到笔记或自定义点，二选一。文件落 backend/uploads/，DB 存相对路径。
CREATE TABLE IF NOT EXISTS images (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id         INTEGER,
  custom_point_id INTEGER,
  filename        TEXT NOT NULL,    -- 后端生成唯一文件名
  filepath        TEXT NOT NULL,    -- 相对路径，如 uploads/2026/06/abc.jpg
  mime            TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((note_id IS NOT NULL AND custom_point_id IS NULL)
      OR (note_id IS NULL AND custom_point_id IS NOT NULL)),
  FOREIGN KEY (note_id)         REFERENCES notes(id)         ON DELETE CASCADE,
  FOREIGN KEY (custom_point_id) REFERENCES custom_points(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_images_note_id         ON images(note_id);
CREATE INDEX IF NOT EXISTS idx_images_custom_point_id ON images(custom_point_id);

-- ============ 历史人物节点关系系统（CBDB 子集）============
-- 人物、人物↔地址（一生轨迹点）、人物↔人物关系（关系图边）。
-- 数据源：CBDB 中国历代人物传记资料库（scripts/import_cbdb_figures.py 导入）。
-- 轨迹点自带经纬度（CBDB ADDRESSES 的 x/y），无需匹配 CHGS 点即可落地图。

-- 人物
CREATE TABLE IF NOT EXISTS figures (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  cbdb_pid      INTEGER UNIQUE,       -- CBDB c_personid；本地 seed 可空
  name          TEXT NOT NULL,
  pinyin        TEXT,                 -- 检索用（CBDB 拼音或自填）
  birth_year    INTEGER,
  death_year    INTEGER,
  index_year    INTEGER,             -- CBDB 索引年（活动代表年，轨迹/关系排序用）
  dynasty       TEXT,                -- 须为 14 朝代之一（唐）
  intro         TEXT,                -- 简介
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_figures_dynasty        ON figures(dynasty);
CREATE INDEX IF NOT EXISTS idx_figures_name           ON figures(name);
-- search 端点 ORDER BY index_year, name 走此复合索引，免临时 B 树排序（全库 60w+ 人物关键）
CREATE INDEX IF NOT EXISTS idx_figures_dynasty_yr_name ON figures(dynasty, index_year, name);

-- 人物地址（一生轨迹点）：一人多行，按 year 排序即为轨迹顺序
CREATE TABLE IF NOT EXISTS figure_addresses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  figure_id   INTEGER NOT NULL,
  addr_name   TEXT NOT NULL,         -- CBDB 地址中文名
  lng         REAL NOT NULL,         -- 经度（GeoJSON 顺序 [lng,lat]）
  lat         REAL NOT NULL,
  addr_type   TEXT,                  -- 类型中文名：籍贯/任职/活动/流放/卒地…
  year        INTEGER,               -- 该地址关联年份（可空）
  seq         INTEGER DEFAULT 0,    -- 显式排序号（年份缺失时兜底）
  FOREIGN KEY (figure_id) REFERENCES figures(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_figure_addresses_figure ON figure_addresses(figure_id);

-- 人物关系（关系图边）：from→to，relation_type 为中文名（师承/父子/交游/举荐…）
CREATE TABLE IF NOT EXISTS figure_relations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id        INTEGER NOT NULL,
  to_id          INTEGER NOT NULL,
  relation_type  TEXT,               -- 关系类型中文名（CBDB ASSOC_CODES）
  year           INTEGER,            -- 关系发生年（可空）
  FOREIGN KEY (from_id) REFERENCES figures(id) ON DELETE CASCADE,
  FOREIGN KEY (to_id)   REFERENCES figures(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_figure_relations_from ON figure_relations(from_id);
CREATE INDEX IF NOT EXISTS idx_figure_relations_to   ON figure_relations(to_id);

-- 人物仕历（官职时间线）：scripts/import_cbdb_figures.py 也 CREATE IF NOT EXISTS 建此表。
CREATE TABLE IF NOT EXISTS figure_offices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  figure_id   INTEGER NOT NULL,
  office_name TEXT,
  first_year  INTEGER,
  last_year   INTEGER,
  notes       TEXT,
  seq         INTEGER DEFAULT 0,
  FOREIGN KEY (figure_id) REFERENCES figures(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_figure_offices_figure ON figure_offices(figure_id);
