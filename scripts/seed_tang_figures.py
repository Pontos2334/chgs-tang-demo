#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""唐朝代表人物种子数据（验证用）—— 写入 backend/data/app.db。

无 CBDB dump 时，用这批手工整理的唐朝诗人数据跑通「地图轨迹 + G6 关系图」端到端。
坐标为大致 WGS84 经纬度（[lng, lat]），仅供轨迹可视化，非考据级精度。
**幂等**：每次先按 name 删掉本批种子人物（CASCADE 连带清地址/关系），再重新插入。

用法：
    python scripts/seed_tang_figures.py
"""
import sqlite3
import sys
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / 'backend' / 'data' / 'app.db'
DYNASTY = '唐'  # 须与 timeline.js / map.js 的 dynasty 字符串逐字一致

# 人物：(name, pinyin, birth, death, index_year, intro)
FIGURES = [
    ('李白', 'libai', 701, 762, 744, '字太白，号青莲居士。盛唐浪漫主义诗人，被誉为「诗仙」。'),
    ('杜甫', 'dufu', 712, 770, 760, '字子美，自号少陵野老。盛唐现实主义诗人，被誉为「诗圣」。'),
    ('王维', 'wangwei', 701, 761, 740, '字摩诘。盛唐山水田园诗派代表，兼擅书画音律，称「诗佛」。'),
    ('孟浩然', 'menghaoran', 689, 740, 730, '盛唐山水田园诗人，隐居鹿门山，与王维并称「王孟」。'),
    ('高适', 'gaoshi', 704, 765, 750, '字达夫。盛唐边塞诗派代表，曾任淮南节度使、散骑常侍。'),
    ('岑参', 'censhen', 715, 770, 755, '盛唐边塞诗派代表，曾两度出塞，任职安西、北庭。'),
    ('白居易', 'baijuyi', 772, 846, 810, '字乐天，号香山居士。中唐诗人，倡导新乐府运动，与元稹并称「元白」。'),
    ('元稹', 'yuanzhen', 779, 831, 810, '字微之。中唐诗人、宰相，与白居易并称「元白」。'),
]

# 一生轨迹点：(figure_name, addr_name, lng, lat, addr_type, year, seq)
TRAJECTORIES = [
    # 李白
    ('李白', '碎叶城', 75.30, 43.00, '出生', 701, 1),
    ('李白', '绵州彰明', 104.75, 31.75, '成长', 707, 2),
    ('李白', '长安', 108.94, 34.34, '供奉翰林', 742, 3),
    ('李白', '洛阳', 112.45, 34.62, '活动', 744, 4),
    ('李白', '浔阳', 115.97, 29.71, '避难', 756, 5),
    ('李白', '夜郎', 106.20, 28.60, '流放', 757, 6),
    ('李白', '当涂', 118.49, 31.55, '卒地', 762, 7),
    # 杜甫
    ('杜甫', '巩县', 113.00, 34.70, '出生', 712, 1),
    ('杜甫', '长安', 108.94, 34.34, '活动', 746, 2),
    ('杜甫', '洛阳', 112.45, 34.62, '活动', 744, 3),
    ('杜甫', '成都', 104.07, 30.67, '草堂', 759, 4),
    ('杜甫', '夔州', 109.47, 31.04, '寓居', 766, 5),
    ('杜甫', '耒阳', 112.85, 26.42, '卒地', 770, 6),
    # 王维
    ('王维', '蒲州', 110.60, 34.70, '出生', 701, 1),
    ('王维', '长安', 108.94, 34.34, '任职', 740, 2),
    ('王维', '蓝田辋川', 109.40, 34.10, '隐居', 750, 3),
    # 孟浩然
    ('孟浩然', '襄阳', 112.14, 32.04, '出生', 689, 1),
    ('孟浩然', '鹿门山', 112.20, 32.00, '隐居', 720, 2),
    # 高适
    ('高适', '渤海蓨', 116.60, 37.70, '出生', 704, 1),
    ('高适', '河西', 102.64, 37.93, '出塞', 753, 2),
    # 岑参
    ('岑参', '江陵', 112.24, 30.33, '出生', 715, 1),
    ('岑参', '安西', 83.00, 41.80, '出塞', 749, 2),
    # 白居易
    ('白居易', '新郑', 113.73, 34.40, '出生', 772, 1),
    ('白居易', '长安', 108.94, 34.34, '任职', 800, 2),
    ('白居易', '江州', 115.97, 29.71, '贬谪', 815, 3),
    ('白居易', '杭州', 120.16, 30.27, '刺史', 822, 4),
    ('白居易', '洛阳', 112.45, 34.62, '终老', 840, 5),
    # 元稹
    ('元稹', '洛阳', 112.45, 34.62, '出生', 779, 1),
    ('元稹', '江陵', 112.24, 30.33, '贬谪', 810, 2),
]

# 关系边：(from_name, to_name, relation_type, year)
RELATIONS = [
    ('李白', '杜甫', '交游', 744),
    ('李白', '孟浩然', '交游', 730),
    ('杜甫', '高适', '交游', 744),
    ('杜甫', '岑参', '交游', 757),
    ('高适', '岑参', '同僚', 754),
    ('王维', '孟浩然', '交游', 728),
    ('王维', '李白', '交游', 730),
    ('白居易', '元稹', '交游', 806),
]


def main():
    if not DB_PATH.exists():
        sys.exit(f'找不到数据库 {DB_PATH}，请先启动一次后端（node backend/server.js）以建库。')

    conn = sqlite3.connect(DB_PATH)
    conn.execute('PRAGMA foreign_keys = ON')
    names = [f[0] for f in FIGURES]

    # 幂等：清掉本批种子（CASCADE 连带清地址/关系）
    placeholders = ','.join('?' * len(names))
    ids = [r[0] for r in conn.execute(f'SELECT id FROM figures WHERE name IN ({placeholders})', names)]
    if ids:
        conn.execute(f'DELETE FROM figures WHERE id IN ({",".join("?" * len(ids))})', ids)

    name_to_id = {}
    for name, pinyin, birth, death, idx, intro in FIGURES:
        cur = conn.execute(
            'INSERT INTO figures (name, pinyin, birth_year, death_year, index_year, dynasty, intro) '
            'VALUES (?,?,?,?,?,?,?)',
            (name, pinyin, birth, death, idx, DYNASTY, intro),
        )
        name_to_id[name] = cur.lastrowid

    for fname, addr, lng, lat, atype, year, seq in TRAJECTORIES:
        conn.execute(
            'INSERT INTO figure_addresses (figure_id, addr_name, lng, lat, addr_type, year, seq) '
            'VALUES (?,?,?,?,?,?,?)',
            (name_to_id[fname], addr, lng, lat, atype, year, seq),
        )

    for a, b, rtype, year in RELATIONS:
        conn.execute(
            'INSERT INTO figure_relations (from_id, to_id, relation_type, year) VALUES (?,?,?,?)',
            (name_to_id[a], name_to_id[b], rtype, year),
        )

    conn.commit()
    print(f'[seed] 写入 {len(FIGURES)} 人物 / {len(TRAJECTORIES)} 轨迹点 / {len(RELATIONS)} 关系 → {DB_PATH}')
    conn.close()


if __name__ == '__main__':
    main()
