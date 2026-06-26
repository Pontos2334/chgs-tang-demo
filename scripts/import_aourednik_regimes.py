#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 aourednik/historical-basemaps 导入 CHGS 缺失的「边疆政权 / 整体疆域」面。

为什么需要它
------------
CHGS（V4/V6）只收录中原王朝直辖政区，边疆少数民族政权（吐蕃/南诏/渤海/回鹘/辽/夏/金/蒙古…）
几乎没有面数据——V4 的 Regime_Bou 仅含东南 11 个小割据政权。
aourednik/historical-basemaps（开源，全球政区断面）补这块：每个朝代取一个代表性年份的
world_YYYY.geojson，提取中国边疆政权面，赋 kind=regime；另取中央王朝整体疆域面赋
kind=territory（铺背景，填充府级面之间的缝隙）。

幂等：用 properties.source=='aourednik' 标记本脚本产出的面，重跑先移除旧的再追加。

用法
----
    .venv/bin/python scripts/import_aourednik_regimes.py           # 跑 DYNASTY_CONFIG 里所有朝代
    .venv/bin/python scripts/import_aourednik_regimes.py --era 唐  # 只跑唐朝

扩展全朝代：在 DYNASTY_CONFIG 加条目即可（断面年份见 geojson/world_YYYY.geojson 清单）。
"""
import argparse, json, sys, urllib.request
from pathlib import Path

try:
    import geopandas as gpd
except ImportError:
    sys.exit("请先安装依赖：pip install geopandas（或用项目 .venv）")

REGIONS_DIR = Path(__file__).resolve().parent.parent / "public" / "regions"
RAW_BASE = "https://raw.githubusercontent.com/aourednik/historical-basemaps/master/geojson/world_"
CACHE_DIR = Path("/tmp/aourednik_cache")

# 朝代配置：era → (断面年份, { NAME: (中文名, kind, start_year, end_year) })
# kind=regime 边疆政权（青绿虚线）；kind=territory 中央王朝整体疆域（棕红半透明背景，填缝隙）
# 已核对唐朝；其余朝代待补全（NAME 以 aourednik 实际拼写为准，注意如 Ouighurs 少个 o）
DYNASTY_CONFIG = {
    "唐": (800, {
        "Tang Empire":     ("唐（疆域）", "territory", 618, 907),
        "Tibetan Empire":  ("吐蕃",       "regime",    618, 842),
        "Nan Chao":        ("南诏",       "regime",    738, 902),
        "Parhae":          ("渤海",       "regime",    698, 926),
        "Ouighurs":        ("回鹘",       "regime",    744, 840),
    }),
}


def fetch_world(year):
    """下载并缓存 world_YYYY.geojson，返回 GeoDataFrame。"""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache = CACHE_DIR / f"world_{year}.geojson"
    if not cache.exists():
        url = f"{RAW_BASE}{year}.geojson"
        print(f"  下载 {url}")
        urllib.request.urlretrieve(url, cache)
    return gpd.read_file(cache)


def run_era(era, year, regimes):
    gdf = fetch_world(year)
    # aourednik 的 NAME 列偶有大小写/拼写差异（如 Ouighurs），用 contains 不区分大小写兜底
    new_feats = []
    for name_kw, (zh, kind, sy, ey) in regimes.items():
        hit = gdf[gdf["NAME"].astype(str).str.contains(name_kw, case=False, na=False)]
        if hit.empty:
            print(f"  ⚠ {era}: 未找到 '{name_kw}'，跳过（核对 aourednik 实际 NAME 拼写）")
            continue
        geom = hit.geometry.iloc[0]
        new_feats.append({
            "type": "Feature",
            "properties": {
                "name": zh, "name_py": name_kw, "type": "政权", "kind": kind,
                "dynasty": era, "start_year": sy, "end_year": ey,
                "modern_name": None, "source": "aourednik",
                "note": f"源: aourednik/historical-basemaps world_{year}",
            },
            "geometry": geom.__geo_interface__,
        })

    path = REGIONS_DIR / f"{era}.geojson"
    if not path.exists():
        print(f"  ⚠ {era}.geojson 不存在，跳过")
        return
    fc = json.load(open(path, encoding="utf-8"))
    before = len(fc["features"])
    # 幂等：移除本脚本之前产出的面
    fc["features"] = [f for f in fc["features"] if f["properties"].get("source") != "aourednik"]
    fc["features"].extend(new_feats)
    json.dump(fc, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"  {era}: {before} → {len(fc['features'])} 面（追加 {len(new_feats)} 个 aourednik 面）")


def main():
    ap = argparse.ArgumentParser(description="导入 aourednik 边疆政权/疆域面到 public/regions/")
    ap.add_argument("--era", help="只处理指定朝代（默认处理 DYNASTY_CONFIG 全部）")
    args = ap.parse_args()
    for era, (year, regimes) in DYNASTY_CONFIG.items():
        if args.era and era != args.era:
            continue
        print(f"=== {era}（断面 {year} AD）===")
        run_era(era, year, regimes)


if __name__ == "__main__":
    main()
