#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
将真实 CHGS (China Historical GIS) 数据转换为本 demo 使用的 GeoJSON 格式。

CHGS 简介
---------
CHGS（中国历史地理信息系统）由 复旦大学历史地理研究中心 与 哈佛大学 合作，
提供自先秦至清代县级历史行政单位的空间与属性数据，是历史疆域研究的金标准。

数据获取
--------
1. 访问哈佛 Dataverse 的 CHGIS 数据空间：
     https://dataverse.harvard.edu/dataverse/chgis
   或复旦历史地理研究中心官网下载页。
2. 下载历史政区数据集（通常为 Shapefile 或 GeoJSON，含 DYNASTY / BEG_YR / END_YR 等字段）。
3. 将 shapefile 路径填到下方 INPUT_SHP，或作为命令行参数传入。

依赖
----
    pip install geopandas

用法
----
    python scripts/chgs_to_geojson.py path/to/your.shp
    # 输出: src/data/tang.geojson （全朝代切片）

说明
----
CHGS 各版本字段名略有差异，下方 FIELD_MAP 给出常见映射，请按你的数据实际列名调整。
本脚本只做最小可行转换：按全朝代年份区间筛选、重命名列、写出 GeoJSON，不做边界简化。
（如数据量大，建议用 mapshaper 或 geopandas .simplify() 预先简化。）
"""

import sys
from pathlib import Path

try:
    import geopandas as gpd
except ImportError:
    sys.exit("请先安装依赖：pip install geopandas")

# CHGS 字段 → 本 demo 属性 schema 的映射（按你的实际列名调整）
FIELD_MAP = {
    "NAME_PY": "name",        # 或 NAME_CH / NAME
    "NAME_CH": "modern_name", # 若古名今名分开则有；否则与 name 相同
    "DYNASTY": "dynasty",
    "BEG_YR":  "start_year",
    "END_YR":  "end_year",
    "TYPE":    "type",        # 郡/州/县/都护府等
    "NOTE":    "note",
}

MIN_YEAR = -763   # 全朝代起点
MAX_YEAR = 1911   # 全朝代终点
OUT_PATH = Path(__file__).resolve().parent.parent / "src" / "data" / "tang.geojson"


def main():
    if len(sys.argv) < 2:
        sys.exit(f"用法: python {sys.argv[0]} <chgs_shapefile_or_geojson>")
    src = sys.argv[1]

    gdf = gpd.read_file(src)
    print(f"读取 {len(gdf)} 条记录，列: {list(gdf.columns)}")

    # 仅保留与全朝代时间区间相交的记录
    beg = gdf.get("BEG_YR")
    end = gdf.get("END_YR")
    if beg is not None and end is not None:
        mask = (beg <= MAX_YEAR) & (end >= MIN_YEAR)
        gdf = gdf[mask].copy()
        print(f"按年份区间({MIN_YEAR}~{MAX_YEAR})过滤后剩余 {len(gdf)} 条")

    # 重命名列（缺失的列跳过）
    rename = {k: v for k, v in FIELD_MAP.items() if k in gdf.columns}
    gdf = gdf.rename(columns=rename)

    # 保证 schema 字段存在
    for col, default in {
        "name": "", "modern_name": "", "dynasty": "",
        "start_year": MIN_YEAR, "end_year": MAX_YEAR,
        "type": "prefecture", "note": "",
    }.items():
        if col not in gdf.columns:
            gdf[col] = default

    keep = list(FIELD_MAP.values()) + [gdf.geometry.name]
    gdf = gdf[[c for c in keep if c in gdf.columns]]

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    gdf.to_file(OUT_PATH, driver="GeoJSON")
    print(f"已写出: {OUT_PATH}")


if __name__ == "__main__":
    main()
