# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

基于 Leaflet 的中国历史地图 demo（全朝代，公元前 763 ~ 1911；无框架，Vite + 原生 JavaScript）。遵循 CHGS（中国历史地理信息系统）数据模型：每个地点/政区带 `name` / `modern_name` / `dynasty` / `start_year` / `end_year` / `type` 属性，核心交互是按年份过滤历史政区**点与面**。另有**历史人物子系统**（数据来自 CBDB）：选中人物在地图画一生轨迹 + 侧栏或独立页（`figures.html`）G6 关系图（含籍贯/卒地/入仕/仕历/性别详情），把「空间/时间」与「人/关系」两个维度交叉。

三层视觉，对应三类数据：
- **政区点**（`src/data/tang.geojson`，真实 CHGIS V6 县级点，约 10522 个，静态 import）—— 可交互、可搜索、参与时间过滤。
- **疆域/政区面**（`public/regions/<era>.geojson`，按朝代懒加载 fetch，**不打包**）—— 真实 CHGIS 数据叠在底图上按年份过滤，分三层叠加：
  - **府级面 prefecture_polygon**（3830 面）：来自 **CHGIS V6** Time Series Prefecture Polygons（`v6_time_pref_pgn_gbk_wgs84`，2016 哈佛复旦版，比 V4 更密更全）。
  - **省级/政权面 province+regime**（约 500 面）：来自 **CHGS V4**（V6 无此级别，沿用 V4 的 `Province_Bou`/`Regime_Bou`）。V4 的 `Regime_Bou` 仅东南 11 个小割据。
  - **边疆政权/整体疆域面**（regime+territory）：来自开源 [aourednik/historical-basemaps](https://github.com/aourednik/historical-basemaps) —— **CHGS 不收录边疆少数民族政权**（吐蕃/南诏/渤海/回鹘/辽/夏/金/蒙古…），这是其设计边界，非数据不全；此层专门补这块，另取中央王朝整体疆域（territory）铺背景、填充府级面缝隙。当前 14 个朝代均配置代表断面（见 `scripts/import_aourednik_regimes.py` 的 `DYNASTY_CONFIG`）；注意 aourednik 源是世界历史边界代表断面，不是逐年精确疆界。
  - 共 14 个朝代文件、约 4330 个 CHGS 面 + 全朝代 aourednik 补面。重建管线：`chgs_polygon_to_geojson.py`（V6 shp→府级）→ `merge_v6_prefecture.py`（合并 V4 省/政权）→ `import_aourednik_regimes.py`（追加边疆政权，幂等，按 `properties.source=='aourednik'` 去重）。
  - **本质局限（重要认知）**：CHGS 面是「设治辖区示意面」，天然离散、不拼合成完整国土、府级面之间有缝、边疆只有点。想看「谭图那样完整连续的省州界」靠矢量做不到——正确架构是 **谭图栅格底图（完整边界，视觉）+ CHGS 矢量面（可交互查询）** 双层；但 `basemap.js` 的 `BASEMAP_FOR_DYNASTY` 目前几乎全 `null`（瓦片未切），这是当前「看不到完整边界」的主因，待补瓦片。
- **历史栅格底图**（`public/tiles/<era>/`，谭其骧《中国历史地图集》瓦片，按朝代 swap）—— 是图片，覆盖全朝代但不可交互。`src/basemap.js` 的 `BASEMAP_FOR_DYNASTY` 默认全 `null`，待填入真实瓦片 URL。

## 常用命令

```bash
npm install      # 安装依赖
npm run dev      # 开发服务器，http://127.0.0.1:5173
npm run build    # 生产构建到 dist/
npm run preview  # 预览构建产物
```

无测试、无 lint 配置。

仓库当前 `src/data/tang.geojson` 已是**真实 CHGIS V6 县级点数据**(约 10522 个全朝代县级点)，由 `scripts/v6_cnty_pts_to_geojson.py` 从 `v6_time_cnty_pts_gbk` 生成。重新生成(需 geopandas，Arch 等受管环境用 venv)：

```bash
python scripts/v6_cnty_pts_to_geojson.py path/to/v6_time_cnty_pts_gbk.shp           # 默认全量 -763~1911
python scripts/v6_cnty_pts_to_geojson.py path/to/v6_time_cnty_pts_gbk.shp --start 618 --end 907  # 仅唐代切片
# 覆盖输出到 src/data/tang.geojson
```

另有一个通用脚本 `scripts/chgs_to_geojson.py`，处理其它 CHGS 数据集(假设 NAME_PY/DYNASTY 列且 geometry 已是经纬度)；若列名不符编辑其顶部 `FIELD_MAP`。**V6 县级点数据请勿用通用脚本**——它投影是西安80高斯带且列名语义不同(见 `v6_cnty_pts_to_geojson.py` 顶部说明)。

`scripts/chgs_polygon_to_geojson.py` 处理 CHGS / 复旦 CASEarth **面数据**：支持 **MapInfo `.TAB` 与 shapefile**，可一次**合并多个级别表**（府/省/政权），按 `dynasty` 分文件输出到 `public/regions/<era>.geojson`。某朝代无数据则不输出文件，前端 fetch 404 静默降级属正常。

注意事项：
- **MapInfo `.TAB` 勿传 `encoding`**：`.TAB` 自带 `WindowsSimpChinese` charset 声明，pyogrio 自动识别；手动传 `encoding='gbk'` 反而报 `gbk codec` 错。脚本按扩展名分流（`.shp` 才传 gbk）。
- **CRS=Pulkovo_1942 地理坐标**（用户 V4 数据即此）：已是经纬度，仅 `set_crs(4326)` 声明，不做基准转换（偏差几百米，小比例尺忽略）；投影坐标才 `to_crs`。
- `END_YR > 1911` 的占位符/异常（如 9754）会被 clamp 到 1911。
- kind 由来源文件名推断（`Regime`→regime / `Province`→province / `Prefecture`→prefecture_polygon），`TYPE_CH` 命中羁縻类则覆盖 jimi。

```bash
# 一次合并多个级别表（.venv 已装 geopandas）
.venv/bin/python scripts/chgs_polygon_to_geojson.py Prefecture_Bou.TAB Province_Bou.TAB Regime_Bou.TAB
.venv/bin/python scripts/chgs_polygon_to_geojson.py Prefecture_Bou.TAB --simplify 0.01   # 加大简化
# 产物: public/regions/<era>.geojson（按朝代分文件）
```

`scripts/merge_v6_prefecture.py` —— 把 `chgs_polygon_to_geojson.py` 生成的 V6 府级面（`/tmp/v6_regions`）与备份 `public/regions.bak/` 里 `kind != prefecture_polygon` 的省/政权面按朝代合并，覆盖回 `public/regions/`。一次性脚本（V6 府级替换 V4 府级时用）。

`scripts/import_aourednik_regimes.py` —— 从开源 aourednik/historical-basemaps 下载 `world_YYYY.geojson` / `world_bcYYYY.geojson`，按 `DYNASTY_CONFIG`（朝代→代表断面年份→NAME 映射）提取 CHGS 缺失的边疆政权（regime）与中央王朝整体疆域（territory），追加进对应 `<era>.geojson`。**幂等**：按 `properties.source=='aourednik'` 去重，可重复跑。匹配使用 `NAME` 大小写无关精确匹配；如一个 NAME 命中多 feature，会用 `unary_union` 合并几何。配置中的负年份会自动映射到 aourednik 的 `world_bcYYYY.geojson` 命名。

当前全朝代代表断面：先秦 -400 / 秦 -300 / 汉 100 / 三国 300 / 晋 400 / 南北朝 500 / 隋 600 / 唐 800 / 五代 900 / 北宋 1100 / 南宋 1200 / 元 1279 / 明 1600 / 清 1800。aourednik README 明确数据仍是 work in progress；这些面用于补全边疆政权与整体疆域视觉语境，不能当作逐年精确边界。

```bash
.venv/bin/python scripts/import_aourednik_regimes.py            # 跑配置里所有朝代
.venv/bin/python scripts/import_aourednik_regimes.py --era 唐  # 只跑唐朝
```

`scripts/fetch_cbdb.py` —— 从 HuggingFace 公开数据集 `cbdb/cbdb-sqlite` 下载 `latest.zip`（~131MB，无需 token）并解压出 `cbdb_YYYYMMDD.sqlite3`（~550MB 全库）。幂等（zip 大小匹配则跳过）。`--out-dir` / `--keep-zip` / `--force` 可选。

`scripts/import_cbdb_figures.py` —— 从 [CBDB 中国历代人物传记资料库](https://chinesecbdb.hsites.harvard.edu/) 的 SQLite 版（[cbdb-project/cbdb_sqlite](https://github.com/cbdb-project/cbdb_sqlite) → HuggingFace `cbdb/cbdb-sqlite` 的 `latest.zip`，`fetch_cbdb.py` 可一键下载）导入**历史人物**子系统数据。直接读 CBDB 的 `.sqlite3`（非 CSV）。两种模式：`--all-dynasties`（**推荐**，全库一次导入，5 张大表各只扫一次而非按朝代跑 14 次；`figures.dynasty` 按 `index_year`→`birth_year`→`c_dy` 兜底 映射到项目 14 朝代）或 `--dynasty 唐`（旧单朝代，按 `c_dy` 过滤）。抽取：人物（`BIOG_MAIN`，含性别 `c_female`）、一生轨迹点（`BIOG_ADDR_DATA` JOIN `ADDR_CODES` 拿 `x_coord/y_coord` WGS84 坐标 + `BIOG_ADDR_CODES` 拿类型中文名）、一阶关系（`ASSOC_DATA` 社会关系 + `KIN_DATA` 亲属，类型来自 `ASSOC_CODES`/`KINSHIP_CODES`）、入仕方式（流式扫 `ENTRY_DATA` 取每人 `c_sequence` 最小一条 → `ENTRY_CODES.c_entry_desc_chn` 中文名 + `c_year`）、仕历官职（流式扫 `POSTED_TO_OFFICE_DATA` JOIN `OFFICE_CODES.c_office_chn` 拿官职名 + `c_firstyear`/`c_lastyear`/`c_notes`，每人物上限 30 条、notes 截断 500 字），写入 `backend/data/app.db` 的 `figures`/`figure_addresses`/`figure_relations`/`figure_offices` 四表。**幂等**：`--all-dynasties` 清 `figures` 全表（CASCADE 清子表）再插；单朝代模式清该朝代。**性能**（全量 ~66 万人实测 ~13s）：导入期 `synchronous=OFF`+`temp_store=MEMORY`+`cache_size=256MB`+关外键 + 先 `DROP` 全部二级索引 → 分块 `executemany`（每 5 万行 `commit`，平衡速度与容错）→ 重建索引 + `PRAGMA optimize`（可选 `--vacuum` 收缩库）。schema 迁移也幂等（`ALTER TABLE figures ADD COLUMN gender/entry/entry_year` 用 try/except 忽略「列已存在」+ `CREATE TABLE IF NOT EXISTS figure_offices`）。**重导后 `figures.id` 会漂移**（DELETE+INSERT，AUTOINCREMENT）——硬编码 id 的 URL 失效，验证按稳定的 `cbdb_pid` 查新 id。**关键**：流式扫描各 CBDB 大表后在 Python 里按 `pids` 集合过滤——不能用 `IN (...)`（5w+ 人物会让 `IN` 子句超 SQLite 32766 参数上限）。CBDB 列名注意（与 MySQL schema 不同）：人物生卒年是 `c_birthyear`/`c_deathyear`（**非** `c_birth_year`），坐标在 `ADDR_CODES.x_coord`/`y_coord`，码表中文名 `c_assoc_desc_chn`/`c_kinrel_chn`/`c_addr_desc_chn`/`c_entry_desc_chn`/`c_office_chn`；仕历表是 `POSTED_TO_OFFICE_DATA`（c_personid 直接关联，**非** `POSTING_DATA`，后者只是任命头仅 c_personid+c_posting_id）；CBDB 用 `0` 表示缺年（脚本视作 NULL）。CBDB 数据为**繁体中文**。CBDB 的 `intro` 字段 100% 为空（无现成人物简介），详情卡靠结构化字段（地址类型分组 + 入仕 + 仕历 + 性别）填充。

```bash
# 先启动一次后端建库（node backend/server.js），再：
python scripts/fetch_cbdb.py                                                                # 下载并解压 CBDB 全库
python scripts/import_cbdb_figures.py --cbdb backend/data/cbdb_YYYYMMDD.sqlite3 --all-dynasties --vacuum  # 全库一次导入（推荐；~66w 人 ~13s）
python scripts/import_cbdb_figures.py --cbdb ... --dynasty 唐 --limit 2000                  # 旧单朝代模式：按 c_dy 过滤
python scripts/import_cbdb_figures.py --cbdb ... --no-kin                                   # 跳过庞大的 KIN 亲属表
python scripts/import_cbdb_figures.py --cbdb ... --no-offices                               # 跳过庞大的仕历表（POSTED_TO_OFFICE_DATA 59 万行）
```

`scripts/seed_tang_figures.py` —— 无 CBDB 数据时的唐朝诗人手工样本（8 人 + 轨迹 + 关系），验证功能用；幂等（按 name 删后重插）。

## 架构

模块全部通过 `src/main.js` 顺序装配（`initMap → initBasemap → initTimeline → initLearningPanel → initSearch → initEditor → initFigures → initLayerControl → initLegend → initTabs → loadCustomPoints`），每个模块导出一个 `init*` 函数，运行时在浏览器里协作，无构建期依赖注入。

**UI 布局（Tab 化侧栏）**：`#app` 是 grid（rows: 顶栏 auto / `#layout` 1fr / 底栏时间轴 auto）。`#layout` 三栏 grid `var(--sidebar-w) 240px | 地图 | var(--learning-w) 320px`。**左 sidebar 不再平铺 section**，结构为：①常驻年份区（`#current-year`/`#current-era`，永远可见）+ ②`.sidebar-tabs` 四个图标 Tab（图层/人物/编辑/说明，内联 SVG，`role="tab"` + `aria-selected`）+ ③`.sidebar-panels` 四个 `.tab-panel`（用原生 `hidden` 切换，默认激活「图层」）。**所有控件 id 原样保留**（`chk-*`/`basemap-left`/`basemap-right`/`figure-search-input`/`legend-list` 等），只是从平铺搬进对应 Tab panel，故各模块的 `getElementById` 调用零改动——`src/tabs.js` 的 `initTabs()` 负责 click 委托 + 键盘 ←/→ 切换（WAI-ARIA Tab 模式）。`editor.js` 的导出区块运行时挂到 `#tab-panel-editor`（非 `#sidebar`）。**右栏 `#learning-panel` 可折叠**：折叠态由 `#layout[data-learn="collapsed"]` 把第三条 grid 轨道收为 0（**折叠的是 grid 轨道，非 panel 自身 width**），`#learning-toggle` 按钮切换；`learningPanel.js` 的 `expandPanel()` 在 `showFigureLearning`/`showPlaceLearning`/`renderEvent` 选中对象时自动展开。`src/styles.css` 顶部 `:root` 集中管理设计 token（品牌色 `--c-brand:#7a1f1f` / 米色背景 / 文字 / 边框 / 间距 / 字号 / 侧栏宽），全文件用变量替换原硬编码；特殊语义色（图例色块、时间轴渐变、关系类型色、focus 金标）保留原值不 token 化。窄屏（≤1100px）Tab 只留图标隐藏文字。

`src/map.js` 是**中心枢纽**，持有 Leaflet `map` 实例和模块间共享状态，并向其他模块导出 API：
- `applyYear(year)` — 按年份增删「点」到地图（`start_year ≤ year ≤ end_year`），每帧实时（拖动时调用）。**只管点的 layer 增删，不碰标签**（标签由 `refreshLabels` 独立维护，见下）。
- `scheduleRegionsUpdate(year)` / `flushRegions()` — 「面」过滤入口（面 addLayer/removeLayer 成本高，是拖动卡顿主因）：前者 debounce 1 秒（拖动停留后才过滤 + 懒加载新朝代面），后者立即刷新（供时间轴「播放」每步调用，绕过 debounce）。面显示条件 = start/end_year + `dynasty == eraFor(year)`（跨朝代面只在起始朝代显示）+ `regionsVisible`。
- `ensureRegionsForEra(era)` — 按朝代懒加载 `public/regions/<era>.geojson`；404 静默降级（早期朝代无面数据属正常），真·网络异常走 `status.toast`，加载中/完成走 `status.setStatus`。
- `searchPlaces(query)` / `focusPlace(name)` — 搜索与定位高亮（点+面合并遍历）
- `setPointsVisible(on)` / `setRegionsVisible(on)` — 供 sidebar checkbox 开关图层
- `setBasemapSide(side, style)` — 左/右半屏各自换「今底图」（`side`∈left/right，`style`∈streets/satellite/terrain），任意组合对比；复用 sideBySide 控件对应侧
- `addEditedLayer(layer)` / `exportGeoJSON()` — 用户编辑标注的收集与导出（导出合并点+面+编辑层）
- `showFigureTrajectory(addresses, name)` / `clearFigureTrajectory()` — 历史人物一生轨迹：把地址点按年份连成金棕虚线折线 + 序号 circleMarker（绿=起点/红=终点）放入独立 `trajectoryLayer`（**不进 `pointLayers`，不参与时间过滤/搜索**），`fitBounds` 自适应；切换人物前 `clearFigureTrajectory`。
- `getMap()` — 获取 map 实例（editor/basemap 模块需用）

**关键状态约定**：`map.js` 用 `pointLayers[]`（静态点）+ `regionLayers[]`（动态面）分别缓存子 layer 引用。`applyYear` 遍历两者，对引用做 `map.addLayer/removeLayer` + `map.hasLayer` 判定（不重建图层）。新增点 push 进 `pointLayers`，新增面 push 进 `regionLayers`，否则不参与过滤/搜索。

**图层划分（按 z-index 自下而上）**：
- 默认 `tilePane`（z200）— **今底图**：左右分屏（`leaflet-side-by-side`），各自由 sidebar 两个下拉独立选 `streets`(高德矢量) / `satellite`(高德影像) / `terrain`(Esri World Hillshade 地势晕渲，URL 须含 `Elevation/` 父目录否则 404)。注意高德=GCJ-02、Esri/历史数据=WGS84，二者差几百米坐标偏移（见数据约定）。
- `histbase` pane（z350，`basemap.js`）— 历史栅格底图瓦片（谭图，按朝代 swap，多朝代为 null）
- `regions` pane（z380）— `regionLayer`（疆域/政区面，半透明，不压住点）
- 默认 `overlayPane`（z400）— `pointLayer`（政区点）+ `editLayer`（用户新建，不受过滤影响）

**地名标签（常驻名标）**：点显示 permanent tooltip（州/郡/都城等高级政区名一直显示，县类放大后显示），面用 **hover tooltip**（鼠标移上才显面名，避免与点治所名重叠成「双标签」）。为控性能，标签由 `refreshLabels()` 独立管理、**与 `applyYear` 解耦**：只对「当前可见 + 视口内」的点 bind，总数上限 `MAX_LABELS=250`；县类点需 `zoom ≥ COUNTY_ZOOM(6)`。触发时机为 `map.on('zoomend moveend')` + `applyYear` 后 debounce 150ms（拖动停止才补标签）。`labelLevelOf` 按点 `type` 分 high/low，面返回 `null`（不 permanent）。`map.js` 内联了一份 `DYNASTY_BANDS` + `eraFor`（供面朝代过滤，避免 map↔timeline 循环 import）。改级别阈值/上限改这几个常量。

`src/basemap.js` 管历史栅格底图（谭图）：`setBasemapForEra(era)` 按朝代 swap `L.tileLayer`，瓦片 `load` 事件接入 `status.setStatus`（「加载历史底图…」+8s 兜底）；无数据的朝代 `BASEMAP_FOR_DYNASTY[era]=null`（不叠加）。仅 import 无依赖的 `status.js` 叶子模块（不构成循环）。朝代名由 `timeline.js` 传入，不在 basemap 内重复定义。

`src/status.js`（无依赖叶子模块）统一用户可见反馈：`setStatus(text)` 写 timeline-bar 的 `#status-indicator`（异步加载提示），`toast(msg)` 显示短时错误（3 秒）。被 map.js / basemap.js 共用，避免循环依赖。

`timeline.js` 自己实现拖拽（mousedown/move/up + touch，`requestAnimationFrame` 节流，避免每次 mousemove 全量 applyYear 10522 点卡顿），用 `DYNASTIES` 数组把年份映射为所属朝代（`eraFor`）显示在侧栏，公元前用 `formatYear` 格式化为「前 X 年」；时间轴节点标注主要朝代更替年。`setYear()` 是模块级推进函数，被四种交互复用：拖动、**▶播放**（每 220ms +5 年，播放时每步调 `flushRegions` 让面跟上，拖动/键盘/输入会自动暂停）、**点击侧栏大年份数字 → 内联输入框跳转**（公元前用负数，如 -100）、**←/→ 键盘微调**（Shift 加速 ×10，焦点在输入框时不响应）。年份变化时依次调用 `map.applyYear` + `map.scheduleRegionsUpdate`（面 debounce 1s）+ `basemap.setBasemapForEra`。

`main.js` 顺序装配各模块后移除首屏 `#app-loading` 遮罩（`tang.geojson` 静态 import 期间显示，避免白屏）。`initLayerControl`（main.js 内联，非独立模块）绑定「图层」Tab 内的控件：三个图层 checkbox（`#chk-histbase`/`#chk-regions`/`#chk-points`）+ 左右底图两个下拉（`#basemap-left`/`#basemap-right` → `setBasemapSide`）。

`editor.js` 用 Geoman 在 `pm:create` 后弹属性表单，把填写的属性写回 `layer.feature.properties`，这样 `layer.toGeoJSON()` 导出时能带上属性。

**历史人物子系统**（`src/figuresPanel.js` + `src/figureGraph.js` + `backend/routes/figures.js`）—— 与地图/学习面板强联动的「人物+关系」维度。sidebar 有「历史人物」搜索框（`#figure-search-input`，debounce 200ms 调 `/api/figures?q=&dynasty=`；朝代来自其上方 `#figure-dynasty` 下拉，默认跟随时间轴当前朝代，全朝代可选）；选中人物时 `selectFigure(id)` 并发拉 `get/addresses/relations`，三处联动：①`map.showFigureTrajectory` 画一生轨迹；②`learningPanel.showFigureLearning(figure, relEdgeCount)` 切到 `activeMode='figure'`（与 era/place/event 并列，`onYearChange` 只在 era 模式重渲染，故拖时间轴不破坏人物视图）渲染人物卡 + 关系网络标题行「全屏网络 ↗」文字链接。**sidebar 不再内嵌 G6 关系图**（320px 小窗与 10522 点地图同帧渲染太卡）——关系图谱移到全屏独立页 `figures.html` 查看（链接带 `?id=` 直开）。`figureGraph.js` 用 **G6 v5**，模块内持有**持久化 Graph + 结构图谱状态**（`nodeDepth`/`expandedChildren`/`expandedSet`/`edgeKeySet`）：`renderFigureGraph` 负责初始化/重置焦点，`expandNode`/`collapseNode`/`toggleExpand` 用 `addNodeData`/`addEdgeData`/`removeNodeData`/`removeEdgeData` 增量更新——**双击节点**展开/收起该节点的二阶关系（新节点赋环形初始坐标避免「展开成一点」；单击=独立页看详情，调用方无需为展开接线）。**动画开关关键认知**：Graph 顶层 `animation:false`（控元素样式过渡）与**布局级 `animation:true`** 是两回事——后者（字段名是 `animation`，**不是 `animated`**！此前误用 `animated` 配置无效）才打开 d3-force 迭代 rAF，配 `alphaDecay:0.08` 收敛后自停；`drag-element-force` 行为（仅 d3-force 可用）拖动时 `alphaTarget(0.3).restart()` 重热模拟，其他节点物理联动。节点按层级缩小分级（focal 深红 28 / depth1 琥珀 20 / depth2+ 更淡更小）+ radial 力同心环（`radius=depth×160`），边标签默认移除（hover Tooltip 显示关系类型）防三重堆叠拥挤。关系端点 `LIMIT 150` 防名人关系过多拖垮布局。CBDB 数据为繁体，关系类型上色靠 `figureGraph.js` 的 `categoryOf(type)`（CBDB 繁体关系类型按关键词归到 5 大类：亲属/师承/交游/举荐/敌对 + 其他，`getRelationCategories()` 供图例），未命中走默认色。

**人物网络图谱独立页**（`figures.html` + `src/figuresApp.js` + `src/figuresPage.js` + `src/figures.css`）—— 把人物关系图从 sidebar 320px 小窗抽成全屏独立页面，与地图页解耦但复用同一后端 API 与 `figureGraph.js`。`vite.config.js` 配多页面 `build.rollupOptions.input`（main=index.html / figures=figures.html；dev 下 `/figures.html` 开箱即用，build 才需声明 input）。页面三栏布局（左搜索+关系类型图例筛选、中 G6 大画布+布局切换力导向/同心圆/层级树、右节点详情侧栏）；`renderFigureGraph` 的 `options` 支持 `layout`/`hiddenTypes`(边类型筛选)/`selectedId`/`onNodeSelect`；双击展开由 figureGraph 内部绑定 `node:dblclick`→`toggleExpand`（调用方无需接线），布局切换/选中高亮/图例筛选走 `setLayout`/`setSelected`/`setHiddenTypes` **轻量更新**（`updateNodeData`/`updateEdgeData` + `setLayout`/`setBehaviors`，不重渲染、不丢已展开层级）。详情卡（`figuresPage.js` 的 `renderDetail`）按 CBDB 结构化字段填充：基础（生卒/性别/入仕）+ 地点按类型分三组（籍贯/活动·任所/卒地，`addr_type` 繁体关键词匹配）+ 仕历时间线（`/offices`）+ 当前网络关系分组（从已加载图提取邻居，零额外请求）。URL `?id=<id>` 直开某人物。地图页 sidebar 人物卡（`learningPanel.showFigureLearning`）的关系网络标题有「全屏网络 ↗」链接跳 `figures.html?id=<id>` 作快捷入口。CSS 高度链坑：`#fp-layout` 必须 `grid-template-rows: minmax(0,1fr)`，否则中栏 `#fp-canvas-wrap` 因 absolute 子元素塌缩为 0，G6 拿到 `clientHeight=0` 回退到固定高度（`renderFigureGraph` 读父级/视口兜底）。

## 数据约定

`.geojson` 文件经 `vite.config.js` 中的自定义插件作为对象 import（开发期用 `node_modules/leaflet` 的相对路径 CSS）。**注意**：此插件会把 `.geojson` 内联打包——点数据（`src/data/tang.geojson`，~2.7MB）走静态 import 可接受；但**面数据顶点量大，必须放 `public/regions/` 运行时 fetch，不能放 `src/data/`**，否则爆体积。`public/` 是 vite 静态目录，不经打包。

政区**点**属性 `type` 来自 CHGS 原始中文值：`县`(最多)/`州`/`郡`/`羁縻州`/`城`/`赕`/`部`/`诏`/`国` 等，`map.js` 的 `styleFor`+`radiusFor` 按政区级别分级渲染（州郡>县，羁縻州虚线，边疆部族另色），同时兼容旧英文值 `capital`/`prefecture`/`region`。新增点 type 需同步更新 `styleFor` 和 `radiusFor`。

疆域**面**用 `properties.kind` 区分语义（避免与点的 `type` 混淆）：`prefecture_polygon`（府州郡面，红棕半透明）/ `province`（省级面 方镇/行省/省/布政司/京師，极淡背景）/ `regime`（割据政权面，青绿虚线）/ `jimi`（羁縻面，紫色虚线）/ `territory`（疆域面，棕红虚线）。新增面 kind 需在 `styleFor` 顶部 `switch(p.kind)` 加分支。`popupHtml` 的 label 也按 kind 显示。

**历史人物**（`backend/data/app.db` 的 `figures`/`figure_addresses`/`figure_relations`/`figure_offices` 四表，由 `import_cbdb_figures.py` 从 CBDB 导入）：人物 `dynasty` 字段同样受上述跨语言契约约束（全库 `--all-dynasties` 导入后覆盖 14 朝代，按 `index_year`→`birth_year`→`c_dy` 兜底 归类；辽/金/民国/朝鲜半岛等无对应项目朝代者为 NULL，前端「全朝代」下拉可查到）。`figures` 表除基础字段外还有 `gender`（男/女）、`entry`+`entry_year`（入仕方式中文名+年，多数人物无入仕记录）。轨迹点 `figure_addresses` 自带 WGS84 经纬度（CBDB `ADDR_CODES` 原始坐标），**不与 CHGS 政区点做地理匹配**——直接落地图；`addr_type` 是 CBDB 繁体（籍貫(基本地址)/死所/葬地/遊歷…），前端 `figuresPage.classifyAddr` 按关键词分籍贯/卒地/活动三类。关系 `figure_relations.relation_type` 为 CBDB 码表中文名（繁体），与点的 `type`/面的 `kind` 完全独立。仕历 `figure_offices`（office_name/first_year/last_year/notes/seq）来自 `POSTED_TO_OFFICE_DATA`，后端 `GET /api/figures/:id/offices` 返回。后端 figures 端点：`search`/`get`（含 gender/entry）/`addresses`/`offices`/`relations`。

坐标是真实 WGS84 经纬度。点数据只有点；面数据由 polygon 脚本重投影到 WGS84（CHGS 面可能是西安80高斯带）。

**底图坐标基准不一**：高德街道/卫星是 **GCJ-02**（「火星坐标」，中国强制加密偏移，与 WGS84 差几十~几百米），Esri 地势与全部历史点/面数据是 **WGS84**。因此「地势 vs 高德」分屏对比会有百米级错位——**地势与历史点/面才是精确对齐的，是高德那一侧偏了**。要彻底对齐需把高德换成 WGS84 源（如 Esri World Imagery 影像 / OpenStreetMap）。

`dynasty` 字段在 V6 点数据中由 `v6_cnty_pts_to_geojson.py` 按 `start_year` 推断（跨朝代记录按其起始年归类）；面数据由 `chgs_polygon_to_geojson.py` 同样规则（或用数据的 DYNASTY 列）。**跨语言契约**：朝代名字符串**六处**必须逐字一致——`src/timeline.js` 的 `DYNASTIES[].name`、`src/map.js` 的内联 `DYNASTY_BANDS`（面朝代过滤用）、`src/basemap.js` 的 `BASEMAP_FOR_DYNASTY` key、Python 的 `DYNASTY_BANDS`（v6 脚本与 polygon 脚本两份）、`scripts/import_cbdb_figures.py` 的 `DYNASTIES`+`CBDB_DY_TO_ERA`（人物按 index_year/c_dy 归类用）、以及 `public/regions/<era>.geojson` 文件名。（`src/figuresPage.js` 另有一份仅含朝代名的内联列表供独立页下拉，亦须一致。）区间为**半开 `[start, end)`**（14 段，南北宋拆分），朝代建立年归本朝—— 改动时两端比较符必须同为半开。时间范围常量 `MIN_YEAR=-763`/`MAX_YEAR=1911` 两端也需对齐。
