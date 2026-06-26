# 中国历史地图 · CHGS Demo

一个基于 Leaflet 的历史地图最小 demo：查看自先秦至清代（公元前 763 ~ 1911 年）县级政区点位、按年份切换、古今对照分屏、搜索地名、自由编辑标注。

数据模型遵循 [CHGS（中国历史地理信息系统）](https://dataverse.harvard.edu/dataverse/chgis) 的思路（地点/政区 + 起止年份 + 今地）。仓库当前内置**真实 CHGIS V6 县级点数据**（约 10522 个全朝代政区点）与按朝代懒加载的政区面；边疆政权/整体疆域面用 aourednik/historical-basemaps 的代表断面补充。

## 功能

- **地图渲染**：高德底图 + 全朝代县级政区点位 + CHGS 政区面与 aourednik 代表疆域面（县/州/羁縻州等按级别分级渲染）
- **时间轴切换**：拖动底部滑块（前 763 → 1911），不同年份的政区点随之显示或消失，侧栏显示所属朝代
- **地名搜索**：按古地名或今名模糊搜索，点击定位高亮
- **古今对照**：历史地名标注（古名）全图叠加在底图之上，与高德底图的今名共同对照；地图中央竖线可左右分屏对比「现代街道 ↔ 卫星影像」两种底图
- **编辑标注**：右上角 Geoman 工具画点/面，填属性后可导出为 GeoJSON

## 快速开始

```bash
cd chgs-tang-demo
npm install
npm run dev
# 打开浏览器访问 Vite 提示的地址（默认 http://127.0.0.1:5173）
```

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

## 技术栈

- Vite + 原生 JavaScript（无框架）
- [Leaflet](https://leafletjs.com/) — 地图核心
- [@geoman-io/leaflet-geoman](https://geoman.io/) — 编辑工具
- [leaflet-side-by-side](https://github.com/digidem/leaflet-side-by-side) — 古今对照分屏
- 高德栅格瓦片 — 现代底图（无需 key；如需天地图请自行替换 URL 并申请 key）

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
│   └── import_aourednik_regimes.py # aourednik 代表断面 → public/regions/
├── public/
│   └── regions/                 # 全朝代政区面（运行时懒加载）
└── src/
    ├── main.js                 # 入口装配
    ├── map.js                  # 地图/底图/分屏/过滤/搜索/导出
    ├── timeline.js             # 时间轴拖动控件
    ├── search.js               # 地名搜索
    ├── editor.js               # Geoman 编辑 + 属性表单
    ├── styles.css
    └── data/
        └── tang.geojson        # 全朝代县级点数据（公元前763~1911，真实 CHGIS V6）
```

## 不在本 demo 范围

- 逐年精确、连续拼合的历史疆域边界（当前面数据包含真实 CHGS 政区面和 aourednik 代表断面，但不是谭图式完整连续边界）
- 后端持久化（编辑结果仅前端导出 JSON 文件）
