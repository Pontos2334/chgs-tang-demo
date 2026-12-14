# 中国历史地图 · CHGS Demo

一个基于 Leaflet 的本地历史地图工具：查看自先秦至清代（公元前 763 ~ 1911 年）县级政区点位、按年份切换、古今对照、搜索地名、保存地点与学习笔记，并探索历史人物关系。

数据模型遵循 [CHGS（中国历史地理信息系统）](https://dataverse.harvard.edu/dataverse/chgis) 的思路（地点/政区 + 起止年份 + 今地）。仓库当前内置**真实 CHGIS V6 县级点数据**（约 10522 个全朝代政区点）与按朝代懒加载的政区面；边疆政权/整体疆域面用 aourednik/historical-basemaps 的代表断面补充。

## 功能

- **地图渲染**：高德底图 + 全朝代县级政区点位 + CHGS 政区面与 aourednik 代表疆域面（县/州/羁縻州等按级别分级渲染）
- **地图浏览**：缩小时每个网格选取代表点，优先展示专题地名。放大至第 7 级可查看当前视野内当年的全部政区点。搜索与导出不受显示密度影响。按 / 聚焦地名搜索。桌面端点「展开地图」可隐藏两侧面板，按 Esc 还原。
- **时间轴切换**：拖动底部滑块（前 763 → 1911），点击朝代名跳到开端，播放键两侧按钮可逐年调整。左栏也可输入年份或选择朝代跳转；聚焦时间轴后用左右键调整年份，按住 Shift 每次调整十年
- **地名搜索**：按古地名或今名模糊搜索，显示年代和今地以区分同名记录；支持上下键、回车选择、Esc 关闭与清空
- **古今对照**：默认使用单地图，按需开启「现代街道 ↔ 卫星影像」等底图分屏；自动记住视野、年份与图层，可复制当前视图链接
- **编辑标注**：右上角 Geoman 标记工具创建地点，起始年默认使用当前年份；表单自动保存本机草稿，失败后可直接重试
- **自定义点**：用编辑工具创建自己的政区点（古地名/今地/朝代/起止年/类型），作为一等公民参与时间过滤、搜索与渲染，**刷新不丢**（存后端 SQLite）
- **笔记**：点击任意历史点或自定义点，在详情面板添加标题、正文和补充时间；输入按地点自动保存草稿，切换、刷新或保存失败后可恢复，历史点通过属性指纹关联
- **图片插入**：每条笔记下可上传 JPEG / PNG / WebP / GIF 图片，支持原图预览和确认删除；笔记删除时图片级联清理
- **导出与备份**：GeoJSON 可选择「仅我的标注 / 当前年份 / 全部历史点与疆域」，全部导出自动加载各朝代面数据，失败时取消以避免不完整结果；ZIP 备份包含已保存的自定义点、笔记、图片索引与原图，不包含浏览器草稿或公共历史数据库，当前暂无界面一键恢复
- **历史人物 + 关系网络**：搜索支持简繁体与拼音、分页、键盘选择；有明确年份的活动地点按年连线，时间不详地点单独显示，避免推断行程。在独立 Canvas 网络页查看、展开、收起和筛选人物关系，支持加载更多、保留探索状态与缩放后的窗口布局。数据来自 [CBDB 中国历代人物传记资料库](https://chinesecbdb.hsites.harvard.edu/)，当前已导入全唐 57476 人 / 96k 关系
- **小屏操作**：地图和网络画布保持全宽，功能与详情使用可收起面板；主要操作增大点击区域，支持键盘焦点、Esc、加载提示与重试

## 快速开始

### 开发模式（前后端分跑）

```bash
cd chgs-tang-demo

# 1. 后端（笔记/自定义点/图片 API，监听 3000）
cd backend && npm install && cd ..
node backend/server.js

# 2. 前端（另开终端，Vite 监听 5173，/api 与 /uploads 经 proxy 转发到 3000）
npm install
npm run dev
# 打开 http://127.0.0.1:5173
```

### 生产模式（单端口）

```bash
npm run build              # 前端构建到 dist/
node backend/server.js     # 后端同时托管 dist/ + /uploads + /api，监听 3000
# 打开 http://127.0.0.1:3000
```

数据保存在 `backend/data/app.db`（SQLite），图片落 `backend/uploads/`。

### 自动检查

```bash
npm test                  # 数据、请求、搜索、草稿、地图与图谱回归
npm run test:e2e          # Chromium 真实浏览器流程与小屏截图
npm run build            # 生产构建
```

浏览器检查默认使用 `/usr/bin/chromium`，可通过 `CHROMIUM_PATH` 指向本机 Chromium。测试服务使用 `/tmp` 下新建的数据库与上传目录，不会写入已有学习资料。`CHGS_DB_PATH`、`CHGS_UPLOADS_DIR` 可覆盖后端存储位置；`CHGS_FRONTEND_PORT`、`CHGS_API_TARGET` 可设置开发端口与代理地址。

「历史栅格底图」仅在配置真实瓦片源后可用；当前仓库未附带这些瓦片，开关会说明原因并禁用，不再请求不存在的占位地址。现代底图仍需联网；政区面仅在打开图层或导出所需范围时加载。

## 示例数据说明

`src/data/tang.geojson` 当前为**真实 [CHGIS V6](https://chgis.fas.harvard.edu/) 县级时间序列点数据**：约 10522 个县级政区点位，覆盖公元前 763 年至 1911 年（先秦至清），含古名、今地、起止年份、政区类型、所属朝代。坐标为真实 WGS84 经纬度。由 `scripts/v6_cnty_pts_to_geojson.py` 生成。

`public/regions/<era>.geojson` 为按朝代分文件的政区面，运行时懒加载，不打进 JS bundle。当前包含 CHGIS V6 府级面、CHGIS V4 省/政权面，以及 [aourednik/historical-basemaps](https://github.com/aourednik/historical-basemaps) 的全朝代边疆政权/整体疆域代表断面补充。aourednik 源数据是 WGS84 GeoJSON，但其 README 明确为 work in progress；这些面用于补足视觉语境，不等同逐年精确疆界。

数据属性结构：

```json
{
  "name": "定襄县",
  "modern_name": "今山西大同市西北约三十里",
  "dynasty": "唐",
  "start_year": 640,
  "end_year": 681,
  "type": "县",
  "note": ""
}
```

`type` 取 CHGS 原始中文值：`县`(最多) / `州` / `郡` / `羁縻州` / `城` / `赕` / `部` / `诏` / `国`，地图按级别分级渲染。`dynasty` 由转换脚本按记录的 `start_year` 推断（先秦/秦/汉/…/北宋/南宋/…/清，共 14 段）。

## 用真实 CHGS 数据替换

**当前 `tang.geojson` 已是真实全朝代数据**（CHGIS V6 县级点，约 10522 条）。如需重新生成或切片：

### A. CHGIS V6 县级点数据（当前使用）

1. 在 [CHGIS V6 分发页](https://dataverse.harvard.edu/dataverse/chgis_v6) 同意条款，下载 `v6_time_cnty_pts_gbk` shapefile。
2. 安装依赖（Arch 等 externally-managed 环境建议 venv）：
   ```bash
   pip install geopandas
   ```
3. 运行转换脚本（默认全量输出，可用 `--start/--end` 切片）：
   ```bash
   python scripts/v6_cnty_pts_to_geojson.py path/to/v6_time_cnty_pts_gbk.shp
   python scripts/v6_cnty_pts_to_geojson.py path/to/v6_time_cnty_pts_gbk.shp --start 618 --end 907  # 仅唐代
   ```
   脚本用 `X_COOR`/`Y_COOR` 列重建 WGS84 经纬度（原始 geometry 是西安80高斯带投影），按年份区间过滤（默认全量 -763~1911），映射列名，按 `start_year` 推断朝代，覆盖输出到 `src/data/tang.geojson`。

### B. CHGS 政区面

```bash
python scripts/chgs_polygon_to_geojson.py Prefecture_Bou.TAB Province_Bou.TAB Regime_Bou.TAB
```
`scripts/chgs_polygon_to_geojson.py` 支持 MapInfo `.TAB` 与 shapefile，可一次合并府/省/政权等多个级别表，并按朝代输出到 `public/regions/<era>.geojson`。

### C. aourednik 边疆政权 / 整体疆域面

```bash
.venv/bin/python scripts/import_aourednik_regimes.py           # 跑配置里所有朝代
.venv/bin/python scripts/import_aourednik_regimes.py --era 唐  # 只跑唐朝
```

该脚本按 `DYNASTY_CONFIG` 从 aourednik 下载 `world_YYYY.geojson` / `world_bcYYYY.geojson` 代表断面，提取配置中的 `NAME`，追加为 `kind=territory` 或 `kind=regime`。脚本幂等：重跑会先移除旧的 `properties.source == "aourednik"` features，再写入新结果。

### D. 历史人物数据（CBDB）

人物/轨迹/关系数据来自 [CBDB 中国历代人物传记资料库](https://chinesecbdb.hsites.harvard.edu/) 的 SQLite 版（[cbdb-project/cbdb_sqlite](https://github.com/cbdb-project/cbdb_sqlite) → HuggingFace `cbdb/cbdb-sqlite` 的 `latest.zip`）。导入脚本直接读 CBDB 的 `.sqlite3`，按朝代（默认唐 `c_dy=6`）抽取人物、一生轨迹点（带 CBDB 自带 WGS84 坐标）、一阶关系（ASSOC 社会关系 + KIN 亲属）写入 `app.db` 的 `figures` 三表。

```bash
# 1. 下载 CBDB SQLite（约 550MB）
curl -L -o cbdb.zip 'https://huggingface.co/datasets/cbdb/cbdb-sqlite/resolve/main/latest.zip'
unzip cbdb.zip -d cbdb_db   # 得到 cbdb_YYYYMMDD.sqlite3

# 2. 导入全唐（需先启动一次后端建库）
python scripts/import_cbdb_figures.py --cbdb cbdb_db/cbdb_20260627.sqlite3
python scripts/import_cbdb_figures.py --cbdb ... --dynasty 唐 --limit 2000   # 限量测试
python scripts/import_cbdb_figures.py --cbdb ... --no-kin                    # 跳过庞大的亲属表
```

脚本**幂等**：每次先删该朝代全部 `figures`（CASCADE 清地址/关系）再插入；流式扫描关联表按 `pids` 集合 Python 过滤（避免 `IN` 子句超 SQLite 32766 参数上限）。CBDB 原文为**繁体中文**（長安/籍貫/贈詩文），搜索会转换简繁体候选，不会改写原始资料。

无 CBDB 数据时可用 `python scripts/seed_tang_figures.py` 灌入 8 位唐朝诗人的手工样本验证功能。

## 技术栈

- Vite + 原生 JavaScript（无框架）
- [Leaflet](https://leafletjs.com/) — 地图核心
- [@geoman-io/leaflet-geoman](https://geoman.io/) — 编辑工具
- [leaflet-side-by-side](https://github.com/digidem/leaflet-side-by-side) — 古今对照分屏
- 高德栅格瓦片 — 现代底图（无需 key；如需天地图请自行替换 URL 并申请 key）
- 后端：[Fastify](https://fastify.dev/) + Node 内置 `node:sqlite`（SQLite）+ `@fastify/multipart` / `@fastify/static` — 笔记/自定义点/图片 API（需 Node 22.5+，仓库用 Node 26）

## 目录结构

```
chgs-tang-demo/
├── index.html
├── package.json
├── vite.config.js
├── README.md
├── scripts/
│   ├── v6_cnty_pts_to_geojson.py  # CHGIS V6 县级点 → tang.geojson（当前数据来源）
│   ├── chgs_polygon_to_geojson.py # CHGS/CASEarth 政区面 → public/regions/
│   ├── import_aourednik_regimes.py # aourednik 代表断面 → public/regions/
│   ├── import_cbdb_figures.py     # CBDB SQLite → figures 三表（人物/轨迹/关系）
│   └── seed_tang_figures.py       # 唐朝诗人手工样本（验证用）
├── public/
│   └── regions/                 # 全朝代政区面（运行时懒加载）
├── backend/                     # 笔记/自定义点/图片 API（Fastify + node:sqlite）
│   ├── server.js                # 入口：API + 静态托管 dist/ + uploads/
│   ├── db.js                    # SQLite 连接 + schema 初始化
│   ├── data/schema.sql          # custom_points / notes / images / figures 四组表
│   └── routes/                  # custom-points / notes / images / figures CRUD
└── src/
    ├── main.js                 # 入口装配
    ├── map.js                  # 地图/底图/分屏/过滤/搜索/自定义点/导出
    ├── timeline.js             # 时间轴拖动控件
    ├── search.js               # 地名搜索
    ├── editor.js               # Geoman 编辑 → 创建自定义点
    ├── pointForm.js            # 自定义点属性表单（创建/编辑共用）
    ├── fingerprint.js          # 历史点属性指纹（关联笔记，零侵入源数据）
    ├── notesPanel.js           # 笔记 + 图片 UI（挂 learning-panel）
    ├── figuresPanel.js         # 历史人物搜索 + 轨迹/关系图编排
    ├── figureGraph.js          # 关系网络数据和探索状态
    ├── networkCanvas.js        # 按需绘制人物图谱、布局和缩放
    ├── api.js                  # 后端 API client
    ├── styles.css
    └── data/
        └── tang.geojson        # 全朝代县级点数据（公元前763~1911，真实 CHGIS V6）
```

## 不在本 demo 范围

- 逐年精确、连续拼合的历史疆域边界（当前面数据包含真实 CHGS 政区面和 aourednik 代表断面，但不是谭图式完整连续边界）
- 多用户/鉴权（当前后端为单用户本地工具，无登录）；笔记正文为纯文本（非富文本）；图片不自动压缩/生成缩略图——这些是后续阶段可扩展项
