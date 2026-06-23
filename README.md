# 唐代历史地图 · CHGS Demo

一个基于 Leaflet 的历史地图最小 demo：查看唐代疆域与地名、按年份切换、古今对照分屏、搜索地名、自由编辑标注。

数据模型遵循 [CHGS（中国历史地理信息系统）](https://dataverse.harvard.edu/dataverse/chgis) 的思路（地点/政区 + 起止年份 + 今地）。为便于立即体验，本仓库自带一份**手工构造的唐代示例数据**；如需精确历史边界，可从 CHGS 下载真实数据后用脚本转换（见下）。

## 功能

- **地图渲染**：高德底图 + 唐代都城/州府/疆域面
- **时间轴切换**：拖动底部滑块（618→907），不同年份的地点/疆域随之显示或消失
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

`src/data/tang.geojson` 内含的疆域面（关内道、唐极盛疆域、河朔三镇等）是**手工简化的示意边界**，仅用于演示时间轴切换效果，**不代表精确历史版图**。坐标均为真实经纬度，但面边界做了大幅简化。

数据属性结构：

```json
{
  "name": "幽州",
  "modern_name": "北京",
  "dynasty": "唐",
  "start_year": 618,
  "end_year": 907,
  "type": "prefecture",
  "note": "安史之乱起兵地"
}
```

`type` 取值：`capital`(都城) / `prefecture`(州府) / `region`(疆域/道)。

## 用真实 CHGS 数据替换

1. 在 [哈佛 Dataverse CHGIS](https://dataverse.harvard.edu/dataverse/chgis) 同意条款并下载历史政区数据（Shapefile 或 GeoJSON）。
2. 安装依赖：
   ```bash
   pip install geopandas
   ```
3. 运行转换脚本：
   ```bash
   python scripts/chgs_to_geojson.py path/to/your_downloaded_data.shp
   ```
   脚本会筛选唐代年份、按本 demo 的 schema 重命名列，覆盖输出到 `src/data/tang.geojson`。
4. 若 CHGS 列名与脚本中 `FIELD_MAP` 不符，编辑 `scripts/chgs_to_geojson.py` 顶部的映射表即可。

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
│   └── chgs_to_geojson.py      # CHGS Shapefile → tang.geojson 转换
└── src/
    ├── main.js                 # 入口装配
    ├── map.js                  # 地图/底图/分屏/过滤/搜索/导出
    ├── timeline.js             # 时间轴拖动控件
    ├── search.js               # 地名搜索
    ├── editor.js               # Geoman 编辑 + 属性表单
    ├── styles.css
    └── data/
        └── tang.geojson        # 唐代示例数据
```

## 不在本 demo 范围

- 精确历史边界（需导入真实 CHGS 数据）
- 后端持久化（编辑结果仅前端导出 JSON 文件）
- 多朝代扩展（schema 已预留 `dynasty` 字段，示例仅做唐代）
