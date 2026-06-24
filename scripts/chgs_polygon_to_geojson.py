#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
将 CHGS / 复旦 CASEarth「历史行政区划多边形」转换为前端按朝代懒加载的 GeoJSON。

为什么单独一个脚本
-------------------
- v6_cnty_pts_to_geojson.py 写死 points_from_xy，无法处理面。
- chgs_to_geojson.py 假设输入已是经纬度、投影处理不足。
- 本脚本支持 **MapInfo .TAB 与 shapefile**，可一次合并多个级别表
  （如 Prefecture_Bou + Province_Bou + Regime_Bou），统一按朝代分文件输出——
  避免各表分别跑时互相覆盖 唐.geojson。

支持的数据
----------
实测通过的用户数据：CHGIS V4，MapInfo .TAB 格式（WindowsSimpChinese charset），
- Prefecture_Bou（府州郡面）/ Province_Bou（省级面）/ Regime_Bou（政权面）
- 字段 NAME_CH/NAME_PY/BEG_YR/END_YR/TYPE_CH/PRES_LOC 等
- CRS = Pulkovo_1942 地理坐标（经纬度，degree）；基准与 WGS84 有几百米偏差，
  全国小比例尺(zoom 4-6)可忽略，故仅 set_crs(4326) 声明，不做基准转换。
- 几何 Polygon/MultiPolygon；带 BEG_YR/END_YR 可时间过滤。
- 已知局限：覆盖偏中原东南、缺边疆；Regime 仅东南割据政权，非朝代疆域。

依赖
----
    pip install geopandas   （项目 .venv 已装）

用法
----
    # 一次合并多个级别表，按朝代分文件输出到 public/regions/
    python scripts/chgs_polygon_to_geojson.py \\
        /path/to/Prefecture_Bou.TAB /path/to/Province_Bou.TAB /path/to/Regime_Bou.TAB
    # 可选：简化容差(度)，默认约 0.005°(~500m)，越大顶点越少体积越小
    ... --simplify 0.01
    # 可选：覆盖来源文件名推断的默认 kind
    ... --default-kind prefecture_polygon
"""

import sys
from pathlib import Path

try:
    import geopandas as gpd
except ImportError:
    sys.exit("请先安装依赖：pip install geopandas（或用项目 .venv）")

# 输出目录：vite 静态服务，运行时 fetch('/regions/<era>.geojson')，不打包。
OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "regions"
MAX_YEAR = 1911  # 与 timeline.js MAX_YEAR 对齐；END_YR 超过则视为延续至今

# 字段映射：原始列 → 本 demo schema。
FIELD_MAP = {
    "NAME_CH": "name",
    "NAME_PY": "name_py",
    "PRES_LOC": "modern_name",
    "TYPE_CH": "type",
    "BEG_YR": "start_year",
    "END_YR": "end_year",
    "DYNASTY": "dynasty",
    "NOTE": "note",
}

# 羁縻/土司类 → jimi（虚线区分），无论来源表。
JIMI_TYPES = {"羁縻州", "羁縻县", "羁縻府", "土司", "土州", "土府", "军民安抚司"}


def infer_kind_from_name(path, default_kind):
    """根据来源文件名推断面语义基调（前端 styleFor 按 kind 着色）。"""
    n = Path(path).stem.lower()
    if "regime" in n:
        return "regime"
    if "province" in n:
        return "province"
    if "prefecture" in n:
        return "prefecture_polygon"
    return default_kind


def classify_kind(type_ch, base_kind):
    """TYPE_CH 命中羁縻类则覆盖为 jimi，否则用来源推断的基调。"""
    if type_ch in JIMI_TYPES:
        return "jimi"
    return base_kind


# 朝代分界表：(起始年, 结束年(不含), 朝代名)，半开区间 [s, e)，朝代建立年归本朝。
# 【跨语言契约】必须与前端 src/timeline.js 的 DYNASTIES、v6_cnty_pts_to_geojson.py
# 的 DYNASTY_BANDS 逐段一致；输出文件名 <era>.geojson 也须与 eraFor 返回值一致。
DYNASTY_BANDS = [
    (-763,  -221, "先秦"),
    (-221,  -206, "秦"),
    (-206,   220, "汉"),
    ( 220,   280, "三国"),
    ( 280,   420, "晋"),
    ( 420,   589, "南北朝"),
    ( 589,   618, "隋"),
    ( 618,   907, "唐"),
    ( 907,   960, "五代"),
    ( 960,  1127, "北宋"),
    (1127,  1271, "南宋"),
    (1271,  1368, "元"),
    (1368,  1644, "明"),
    (1644,  1912, "清"),
]


def dynasty_for(year):
    for s, e, name in DYNASTY_BANDS:
        if s <= year < e:
            return name
    return DYNASTY_BANDS[0][2] if year < DYNASTY_BANDS[0][0] else DYNASTY_BANDS[-1][2]


def read_one(path, default_kind):
    """读单个文件，返回带 kind/dynasty 列的 GeoDataFrame（未合并）。"""
    # MapInfo .TAB 自带 charset 声明，传 encoding 反而让 pyogrio 报 gbk codec 错；
    # shapefile(.shp) 的 .cpg/.dbf 中文才需 gbk 兜底。
    is_tab = Path(path).suffix.lower() == ".tab"
    kwargs = {} if is_tab else {"encoding": "gbk"}
    gdf = gpd.read_file(path, **kwargs)
    print(f"  {Path(path).name}: {len(gdf)} 个面；列名: {list(gdf.columns)[:8]}...")

    need = ["NAME_CH", "BEG_YR", "END_YR"]
    missing = [c for c in need if c not in gdf.columns]
    if missing:
        sys.exit(f"{path} 缺关键列 {missing}（见上方实际列名）")

    # CRS：本批是 Pulkovo_1942 地理坐标(经纬度)。地理坐标仅声明 4326（基准偏差忽略），
    # 投影坐标才 to_crs；避免无 EPSG 码时 to_crs 出错。
    if gdf.crs is None:
        sys.exit(f"{path} 无 CRS 信息，无法处理。")
    if gdf.crs.is_geographic:
        gdf = gdf.set_crs("EPSG:4326", allow_override=True)
    elif gdf.crs.to_epsg() != 4326:
        print(f"    重投影 {gdf.crs} → EPSG:4326")
        gdf = gdf.to_crs(epsg=4326)

    rename = {k: v for k, v in FIELD_MAP.items() if k in gdf.columns}
    gdf = gdf.rename(columns=rename)

    # 脏数据：END_YR 占位符/异常（如 9754、11911）→ MAX_YEAR
    bad = gdf["end_year"] > MAX_YEAR
    if bad.any():
        print(f"    clamp {int(bad.sum())} 条 end_year>{MAX_YEAR} → {MAX_YEAR}")
        gdf.loc[bad, "end_year"] = MAX_YEAR

    # 朝代 + 面语义
    if "dynasty" not in gdf.columns:
        gdf["dynasty"] = gdf["start_year"].map(dynasty_for)
    if "note" not in gdf.columns:
        gdf["note"] = ""
    gdf["kind"] = gdf["type"].map(lambda t: classify_kind(t, default_kind)) \
        .fillna(default_kind)
    return gdf


def main():
    import argparse

    ap = argparse.ArgumentParser(
        description="CHGS 历史行政区划多边形（.TAB/.shp，可多表合并） → 按朝代分文件 GeoJSON")
    ap.add_argument("src", nargs="+", help="一个或多个面数据文件（.TAB 或 .shp）")
    ap.add_argument("--simplify", type=float, default=0.005, help="拓扑简化容差(度)，默认 0.005")
    ap.add_argument("--outdir", default=str(OUT_DIR), help=f"输出目录（默认 {OUT_DIR}）")
    ap.add_argument("--default-kind", default="prefecture_polygon",
                    help="来源文件名无法推断时的默认 kind（默认 prefecture_polygon）")
    args = ap.parse_args()

    print(f"读取 {len(args.src)} 个文件：")
    frames = []
    for p in args.src:
        kind = infer_kind_from_name(p, args.default_kind)
        frames.append(read_one(p, kind))
    gdf = gpd.GeoDataFrame(gpd.pd.concat(frames, ignore_index=True), crs="EPSG:4326")
    print(f"合并后 {len(gdf)} 个面；kind 分布: {gdf['kind'].value_counts().to_dict()}")

    # 简化降顶点
    gdf["geometry"] = gdf["geometry"].simplify(args.simplify, preserve_topology=True)

    out = Path(args.outdir)
    out.mkdir(parents=True, exist_ok=True)

    # 按朝代分文件输出（一个朝代文件含该朝代所有级别的面）。无数据朝代不输出。
    for era, grp in gdf.groupby("dynasty"):
        grp = grp[grp.geometry.notna() & ~grp.geometry.is_empty]
        if grp.empty:
            continue
        path = out / f"{era}.geojson"
        grp.to_file(path, driver="GeoJSON", encoding="utf-8")
        print(f"  {era}: {len(grp)} 个面 ({grp['kind'].value_counts().to_dict()}) → {path}")


if __name__ == "__main__":
    main()
