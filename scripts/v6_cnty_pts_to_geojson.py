#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
将 CHGIS V6「县级时间序列点数据」(v6_time_cnty_pts) 转换为本 demo 使用的 GeoJSON。

为什么单独一个脚本
-------------------
通用脚本 chgs_to_geojson.py 假设字段是 NAME_PY / NAME_CH(今名) / DYNASTY 等，
且 geometry 已是经纬度。但 V6 县级点数据有两点关键差异：

1. **投影不是经纬度**：原始 .prj 是「西安80 高斯-克吕格19带」
   (Xian_1980_Gauss_Kruger_zone_19, central_meridian=111, false_easting=19500000)，
   geometry 列存的是投影坐标(如 19506884, 4319886)，直接 reprojection 到 WGS84
   依赖 pyproj 的西安80 网格文件且易出误差。数据自带 X_COOR / Y_COOR 两列就是
   真实 WGS84 经纬度，直接用它重建 geometry 最干净可靠。
2. **列名语义不同**：NAME_CH 是古名(简体)而非今名；今地是独立的 PRES_LOC 列；
   没有 DYNASTY 列；类型是 TYPE_CH(县/州/羁縻州…中文)。

依赖
----
    pip install geopandas

用法
----
    # 全量输出（公元前 763 ~ 1911，覆盖先秦至清）
    python scripts/v6_cnty_pts_to_geojson.py path/to/v6_time_cnty_pts_gbk.shp
    # 可选：按年份区间切片
    python scripts/v6_cnty_pts_to_geojson.py path/to/v6_time_cnty_pts_gbk.shp --start 618 --end 907
    # 输出: src/data/tang.geojson
"""

import sys
from pathlib import Path

try:
    import geopandas as gpd
except ImportError:
    sys.exit("请先安装依赖：pip install geopandas")

# 全朝代时间范围（CHGIS V6 实际数据跨度）。默认输出全量，可用 --start/--end 切片。
MIN_YEAR = -763
MAX_YEAR = 1911
OUT_PATH = Path(__file__).resolve().parent.parent / "src" / "data" / "tang.geojson"

# 朝代分界表：(起始年, 结束年(不含), 朝代名)，半开区间 [s, e)，朝代建立年归本朝。
# 【跨语言契约】必须与前端 src/timeline.js 的 DYNASTIES 数组逐段保持一致。
# 注:V6 一条记录可能跨朝代，此处按记录"起始年"归类，是数据颗粒度下的合理近似。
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
    """根据年份返回所属朝代名；超出范围取最近段。"""
    for s, e, name in DYNASTY_BANDS:
        if s <= year < e:
            return name
    return DYNASTY_BANDS[0][2] if year < DYNASTY_BANDS[0][0] else DYNASTY_BANDS[-1][2]


def main():
    import argparse

    ap = argparse.ArgumentParser(description="CHGIS V6 县级点 → 本 demo GeoJSON（全朝代）")
    ap.add_argument("src", help="v6_time_cnty_pts_*.shp 路径")
    ap.add_argument("--start", type=int, default=MIN_YEAR, help=f"起始年（默认 {MIN_YEAR}，全量起点）")
    ap.add_argument("--end", type=int, default=MAX_YEAR, help=f"终止年（默认 {MAX_YEAR}，全量终点）")
    args = ap.parse_args()

    start, end = args.start, args.end
    if start > end:
        sys.exit(f"--start({start}) 不能大于 --end({end})")

    # V6 数据 .cpg 声明 GBK，中文需指定编码读取
    gdf = gpd.read_file(args.src, encoding="gbk")
    print(f"读取 {len(gdf)} 条记录")

    need = ["X_COOR", "Y_COOR", "NAME_CH", "PRES_LOC", "TYPE_CH", "BEG_YR", "END_YR"]
    missing = [c for c in need if c not in gdf.columns]
    if missing:
        sys.exit(f"数据缺少必要列 {missing}，请确认是 CHGIS V6 县级点数据")

    # 保留与指定年份区间相交的记录（默认全量 -763~1911，即几乎不过滤）。
    # 区间相交: BEG_YR <= end 且 END_YR >= start。
    # END_YR=11911 是 CHGIS 的"延续至今"占位符，对任意有限 end 恒真，保留即可。
    gdf = gdf[(gdf["BEG_YR"] <= end) & (gdf["END_YR"] >= start)].copy()
    print(f"按年份区间({start}~{end})过滤后剩余 {len(gdf)} 条")

    # 用 X_COOR / Y_COOR 重建 WGS84 经纬度 geometry（丢弃原始投影坐标）
    gdf = gpd.GeoDataFrame(
        gdf,
        geometry=gpd.points_from_xy(gdf["X_COOR"], gdf["Y_COOR"]),
        crs="EPSG:4326",
    )

    # 重命名为本 demo schema
    gdf = gdf.rename(
        columns={
            "NAME_CH": "name",
            "PRES_LOC": "modern_name",
            "TYPE_CH": "type",
            "BEG_YR": "start_year",
            "END_YR": "end_year",
        }
    )
    # 按 start_year 推断朝代（跨朝代记录按其起始年归类）
    gdf["dynasty"] = gdf["start_year"].map(dynasty_for)
    gdf["note"] = ""

    keep = ["name", "modern_name", "dynasty", "start_year", "end_year", "type", "note", "geometry"]
    out = gdf[keep]

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    out.to_file(OUT_PATH, driver="GeoJSON", encoding="utf-8")
    print(f"已写出: {OUT_PATH} ({len(out)} 个县级点，跨越 {start}~{end})")


if __name__ == "__main__":
    main()
