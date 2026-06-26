#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一次性合并脚本：用 V6 府级面替换现有府级面，并保留现有的省/政权面。

输入：
  /tmp/v6_regions/<era>.geojson          —— chgs_polygon_to_geojson.py 生成的 V6 府级面
  public/regions.bak/<era>.geojson       —— 备份的现有面（含 province/regime + 旧府级）
输出：
  public/regions/<era>.geojson           —— V6 府级面 + 备份里 kind != prefecture_polygon 的面

合并后每朝代 = V6 全部府级面 + 该朝代原有的 province/regime/jimi 面。
"""
import json
from pathlib import Path

V6_DIR = Path("/tmp/v6_regions")
BAK_DIR = Path(__file__).resolve().parent.parent / "public" / "regions.bak"
OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "regions"

eras = sorted({p.stem for p in V6_DIR.glob("*.geojson")} |
              {p.stem for p in BAK_DIR.glob("*.geojson")})

print(f"朝代并集 ({len(eras)}): {eras}\n")
grand = {}
for era in eras:
    feats = []
    # 1) V6 府级面（整文件取）
    v6 = V6_DIR / f"{era}.geojson"
    if v6.exists():
        feats += json.load(open(v6, encoding="utf-8"))["features"]
    # 2) 备份里的省/政权/羁縻面（kind != prefecture_polygon）
    bak = BAK_DIR / f"{era}.geojson"
    if bak.exists():
        for ft in json.load(open(bak, encoding="utf-8"))["features"]:
            if ft["properties"].get("kind") != "prefecture_polygon":
                feats.append(ft)
    if not feats:
        continue
    from collections import Counter
    kinds = Counter(ft["properties"].get("kind") for ft in feats)
    out = {"type": "FeatureCollection", "features": feats}
    outpath = OUT_DIR / f"{era}.geojson"
    outpath.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    grand[era] = dict(kinds)
    print(f"{era:6s} {len(feats):5d} 面  {dict(kinds)}  → {outpath.name}")

print("\n合计:", sum(sum(v.values()) for v in grand.values()), "面")
