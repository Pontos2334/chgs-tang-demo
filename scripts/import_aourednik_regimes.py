#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 aourednik/historical-basemaps 导入 CHGS 缺失的「边疆政权 / 整体疆域」面。

为什么需要它
------------
CHGS（V4/V6）只收录中原王朝直辖政区，边疆少数民族政权（吐蕃/南诏/渤海/回鹘/辽/夏/金/蒙古…）
几乎没有面数据——V4 的 Regime_Bou 仅含东南 11 个小割据政权。
aourednik/historical-basemaps（开源，全球政区断面）补这块：每个朝代取一个代表性年份的
world_YYYY.geojson / world_bcYYYY.geojson，提取中国边疆政权面，赋 kind=regime；
另取中央王朝整体疆域面赋 kind=territory（铺背景，填充府级面之间的缝隙）。

幂等：用 properties.source=='aourednik' 标记本脚本产出的面，重跑先移除旧的再追加。

用法
----
    .venv/bin/python scripts/import_aourednik_regimes.py           # 跑 DYNASTY_CONFIG 里所有朝代
    .venv/bin/python scripts/import_aourednik_regimes.py --era 唐  # 只跑唐朝

断面年份见 aourednik 的 index.json；注意这些是代表断面，不是逐年精确疆域。
"""
import argparse
import json
import sys
import urllib.request
from pathlib import Path

try:
    import geopandas as gpd
    from shapely.ops import unary_union
except ImportError:
    sys.exit("请先安装依赖：pip install geopandas（或用项目 .venv）")

REGIONS_DIR = Path(__file__).resolve().parent.parent / "public" / "regions"
RAW_BASE = "https://raw.githubusercontent.com/aourednik/historical-basemaps/master/geojson"
CACHE_DIR = Path("/tmp/aourednik_cache")
MAX_YEAR = 1911

# 朝代分界表：(起始年, 结束年(不含), 朝代名)，与前端 timeline/map 保持一致。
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


def item(source, name, kind="regime", start_year=None, end_year=None):
    """配置项：source 是 aourednik 的 NAME 精确值；name 是前端展示中文名。"""
    return {
        "source": source,
        "name": name,
        "kind": kind,
        "start_year": start_year,
        "end_year": end_year,
    }


# 朝代配置：era → {"year": 代表断面年份, "entries": [item(...)]}
# kind=regime 边疆政权（青绿虚线）；kind=territory 中央王朝整体疆域（棕红半透明背景，填缝隙）
# aourednik 是世界历史边界代表断面，若无精确断面则取最近可用断面并在 note 中标明。
DYNASTY_CONFIG = {
    "先秦": {"year": -400, "entries": [
        item("Zhou states", "先秦（周列国疆域）", "territory"),
        item("Xiongnu", "匈奴"),
        item("Donghu tribes", "东胡"),
        item("Zhangzhung Kingdom", "象雄"),
    ]},
    "秦": {"year": -300, "entries": [
        item("Qin", "秦（疆域）", "territory"),
        item("Yue", "越"),
        item("Zhangzhung Kingdom", "象雄"),
    ]},
    "汉": {"year": 100, "entries": [
        item("Han", "汉（疆域）", "territory"),
        item("Southern Xiongnu", "南匈奴"),
        item("Yueban", "悦般"),
    ]},
    "三国": {"year": 300, "entries": [
        item("Jin", "三国（代表疆域）", "territory"),
        item("Han Zhao", "汉赵"),
    ]},
    "晋": {"year": 400, "entries": [
        item("Jin", "晋（疆域）", "territory"),
        item("Yueban", "悦般"),
    ]},
    "南北朝": {"year": 500, "entries": [
        item("Jin Empire", "南北朝（代表疆域）", "territory"),
        item("Funan", "扶南"),
        item("Champa", "占婆"),
    ]},
    "隋": {"year": 600, "entries": [
        item("Sui Empire", "隋（疆域）", "territory"),
        item("Funan", "扶南"),
        item("Champa", "占婆"),
    ]},
    "唐": {"year": 800, "entries": [
        item("Tang Empire", "唐（疆域）", "territory", 618, 907),
        item("Tibetan Empire", "吐蕃", "regime", 618, 842),
        item("Nan Chao", "南诏", "regime", 738, 902),
        item("Parhae", "渤海", "regime", 698, 926),
        item("Ouighurs", "回鹘", "regime", 744, 840),
    ]},
    "五代": {"year": 900, "entries": [
        item("Tang Empire", "五代（代表疆域）", "territory"),
        item("Khitans", "契丹"),
        item("Nan Chao", "南诏"),
        item("Tibetan Empire", "吐蕃"),
        item("Ouighurs", "回鹘"),
    ]},
    "北宋": {"year": 1100, "entries": [
        item("Song Empire", "北宋（疆域）", "territory"),
        item("Liao", "辽"),
        item("Xixia", "西夏"),
        item("Tibet", "吐蕃诸部"),
        item("Nan Chao", "大理/南诏"),
    ]},
    "南宋": {"year": 1200, "entries": [
        item("Song Empire", "南宋（疆域）", "territory"),
        item("Xixia", "西夏"),
        item("Mongol Empire", "蒙古"),
        item("Tibet", "吐蕃诸部"),
        item("Nan Chao", "大理/南诏"),
    ]},
    "元": {"year": 1279, "entries": [
        item("Great Khanate", "元（疆域）", "territory"),
        item("Chagatai Khanate", "察合台汗国"),
        item("Ilkhanate", "伊儿汗国"),
        item("Khanate of the Golden Horde", "钦察汗国"),
        item("Tibet", "吐蕃诸部"),
    ]},
    "明": {"year": 1600, "entries": [
        item("Ming Chinese Empire", "明（疆域）", "territory"),
        item("Quazaq Khanate", "哈萨克汗国"),
        item("central Asian khanates", "中亚汗国"),
        item("Shan states", "掸邦"),
        item("Tibet", "乌思藏/吐蕃诸部"),
    ]},
    "清": {"year": 1800, "entries": [
        item("Qing Empire", "清（疆域）", "territory"),
        item("central Asian khanates", "中亚汗国"),
    ]},
}


def era_bounds(era):
    for start, end, name in DYNASTY_BANDS:
        if name == era:
            return start, min(end, MAX_YEAR)
    raise KeyError(f"未知朝代: {era}")


def world_filename(year):
    """aourednik 文件名：公元前用 world_bcYYYY.geojson，公元后用 world_YYYY.geojson。"""
    return f"world_bc{-year}.geojson" if year < 0 else f"world_{year}.geojson"


def fetch_world(year):
    """下载并缓存代表断面，返回 GeoDataFrame。"""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    filename = world_filename(year)
    cache = CACHE_DIR / filename
    if not cache.exists():
        url = f"{RAW_BASE}/{filename}"
        print(f"  下载 {url}")
        urllib.request.urlretrieve(url, cache)
    return gpd.read_file(cache)


def match_by_name(gdf, source_name):
    """按 NAME 精确匹配（大小写无关），避免 contains 误命中。"""
    names = gdf["NAME"].astype(str).str.strip().str.casefold()
    return gdf[names == source_name.strip().casefold()]


def feature_from_hit(era, year, entry, hit, default_start, default_end):
    hit = hit[hit.geometry.notna() & ~hit.geometry.is_empty]
    if hit.empty:
        return None
    geom = unary_union(list(hit.geometry))
    source_name = str(hit["NAME"].iloc[0])
    start_year = entry["start_year"] if entry["start_year"] is not None else default_start
    end_year = entry["end_year"] if entry["end_year"] is not None else default_end
    filename = world_filename(year)
    return {
        "type": "Feature",
        "properties": {
            "name": entry["name"],
            "name_py": source_name,
            "type": "政权",
            "kind": entry["kind"],
            "dynasty": era,
            "start_year": start_year,
            "end_year": end_year,
            "modern_name": None,
            "source": "aourednik",
            "note": f"源: aourednik/historical-basemaps {filename}；代表断面，非逐年精确疆域",
        },
        "geometry": geom.__geo_interface__,
    }


def run_era(era, year, entries):
    gdf = fetch_world(year)
    default_start, default_end = era_bounds(era)
    new_feats = []
    for entry in entries:
        hit = match_by_name(gdf, entry["source"])
        if hit.empty:
            print(f"  ⚠ {era}: 未找到 NAME='{entry['source']}'，跳过")
            continue
        feat = feature_from_hit(era, year, entry, hit, default_start, default_end)
        if feat:
            new_feats.append(feat)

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
    matched = False
    for era, cfg in DYNASTY_CONFIG.items():
        if args.era and era != args.era:
            continue
        matched = True
        year = cfg["year"]
        label = f"{-year} BC" if year < 0 else f"{year} AD"
        print(f"=== {era}（代表断面 {label}）===")
        run_era(era, year, cfg["entries"])
    if args.era and not matched:
        sys.exit(f"DYNASTY_CONFIG 未配置朝代: {args.era}")


if __name__ == "__main__":
    main()
