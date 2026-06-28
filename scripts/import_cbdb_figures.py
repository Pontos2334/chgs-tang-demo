#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 CBDB SQLite 版（https://github.com/cbdb-project/cbdb_sqlite）导入人物/轨迹/关系/仕历
到 backend/data/app.db。

数据源：CBDB 官方 SQLite 导出（HuggingFace: cbdb/cbdb-sqlite latest.zip）。
直接读 .sqlite3，无需 CSV。按朝代（默认唐 c_dy=6）过滤 BIOG_MAIN，抽取：
  - 人物（BIOG_MAIN，含性别 c_female）
  - 一生轨迹点（BIOG_ADDR_DATA JOIN ADDR_CODES 拿 x_coord/y_coord；类型来自 BIOG_ADDR_CODES）
  - 关系（ASSOC_DATA 社会关系 + KIN_DATA 亲属；类型来自 ASSOC_CODES / KINSHIP_CODES）
  - 入仕方式（ENTRY_DATA JOIN ENTRY_CODES；取每人 c_sequence 最小一条）
  - 仕历官职（POSTED_TO_OFFICE_DATA JOIN OFFICE_CODES；每人物上限 30 条）

注意：CBDB 数据为**繁体中文**（長安/洛陽/籍貫），人名多为简繁同形。
**幂等**：先删 app.db 中该朝代全部 figures（CASCADE 清地址/关系/仕历），再重新插入。
schema 迁移也幂等（figures 加列 try/except + figure_offices CREATE IF NOT EXISTS）。

用法：
    python scripts/import_cbdb_figures.py --cbdb /tmp/cbdb_db/cbdb_20260627.sqlite3
    python scripts/import_cbdb_figures.py --cbdb ... --dynasty 唐 --limit 2000   # 限量测试
"""
import argparse
import sqlite3
import sys
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / 'backend' / 'data' / 'app.db'

MAX_OFFICES_PER_PERSON = 30   # 每人物仕历条数上限，防爆库
NOTES_MAX_LEN = 500           # 仕历 notes 截断长度（CBDB notes 含长引文）


def to_int(v):
    try:
        n = int(float(str(v))) if v not in (None, '', '.') else None
    except (ValueError, TypeError):
        return None
    return None if n == 0 else n   # CBDB 用 0 表示缺年，视作空


def to_float(v):
    try:
        return float(str(v)) if v not in (None, '', '.') else None
    except (ValueError, TypeError):
        return None


def gender_of(v):
    """c_female: 0→男, 1→女, 其它→None。"""
    try:
        n = int(v)
    except (ValueError, TypeError):
        return None
    return '女' if n == 1 else ('男' if n == 0 else None)


def migrate_schema(conn):
    """幂等迁移：figures 加 gender/entry/entry_year；建 figure_offices 表。"""
    for col, decl in [('gender', 'TEXT'), ('entry', 'TEXT'), ('entry_year', 'INTEGER')]:
        try:
            conn.execute(f'ALTER TABLE figures ADD COLUMN {col} {decl}')
            print(f'[cbdb] figures 加列 {col}')
        except sqlite3.OperationalError:
            pass  # 列已存在
    conn.execute("""
        CREATE TABLE IF NOT EXISTS figure_offices (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            figure_id   INTEGER NOT NULL,
            office_name TEXT,
            first_year  INTEGER,
            last_year   INTEGER,
            notes       TEXT,
            seq         INTEGER DEFAULT 0,
            FOREIGN KEY (figure_id) REFERENCES figures(id) ON DELETE CASCADE
        )
    """)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cbdb', required=True, help='CBDB .sqlite3 文件路径')
    ap.add_argument('--dynasty', default='唐', help='CBDB c_dynasty_chn（默认 唐）；写入 app.db 的 dynasty 字符串')
    ap.add_argument('--dy-id', default=None, help='直接指定 CBDB c_dy（默认按 c_dynasty_chn 解析）')
    ap.add_argument('--limit', type=int, default=None, help='最多导入人物数（测试用）')
    ap.add_argument('--no-kin', action='store_true', help='不导入亲属关系（KIN_DATA 很大）')
    ap.add_argument('--no-offices', action='store_true', help='不导入仕历官职（POSTED_TO_OFFICE_DATA 很大）')
    args = ap.parse_args()

    if not DB_PATH.exists():
        sys.exit(f'找不到 app.db {DB_PATH}，请先启动一次后端建库。')
    cbdb = sqlite3.connect(f'file:{args.cbdb}?mode=ro', uri=True)
    cbdb.row_factory = sqlite3.Row

    # 1) 朝代 id
    if args.dy_id:
        dy_ids = {int(args.dy_id)}
    else:
        rows = cbdb.execute("SELECT c_dy FROM DYNASTIES WHERE c_dynasty_chn = ?", (args.dynasty,)).fetchall()
        dy_ids = {r['c_dy'] for r in rows}
        if not dy_ids:
            sys.exit(f'DYNASTIES 里找不到 c_dynasty_chn="{args.dynasty}"，用 --dy-id 指定。')
    print(f'[cbdb] 朝代 {args.dynasty} → c_dy={sorted(dy_ids)}')

    # 2) 人物（含性别 c_female）
    sql = ("SELECT c_personid, c_name_chn, c_birthyear, c_deathyear, c_index_year, c_female "
           "FROM BIOG_MAIN WHERE c_dy IN (%s)") % ','.join('?' * len(dy_ids))
    if args.limit:
        sql += f' LIMIT {int(args.limit)}'
    people_rows = cbdb.execute(sql, tuple(dy_ids)).fetchall()
    people = {}
    for r in people_rows:
        pid = r['c_personid']
        if pid is None:
            continue
        name = (r['c_name_chn'] or '').strip() or f'人物{pid}'
        people[pid] = {
            'cbdb_pid': pid,
            'name': name,
            'birth': to_int(r['c_birthyear']),
            'death': to_int(r['c_deathyear']),
            'index': to_int(r['c_index_year']),
            'gender': gender_of(r['c_female']),
        }
    print(f'[cbdb] 命中 {len(people)} 个 {args.dynasty} 人物')
    if not people:
        sys.exit('无人物，终止。')

    pids = set(people)

    # 3) 地址码表 + 坐标
    addr_coord = {}  # addr_id -> (x,y,name)
    for r in cbdb.execute("SELECT c_addr_id, c_name_chn, x_coord, y_coord FROM ADDR_CODES"):
        x, y = to_float(r['x_coord']), to_float(r['y_coord'])
        if x is not None and y is not None:
            addr_coord[r['c_addr_id']] = (x, y, (r['c_name_chn'] or '').strip())
    addr_type_map = {r['c_addr_type']: (r['c_addr_desc_chn'] or '').strip()
                     for r in cbdb.execute("SELECT c_addr_type, c_addr_desc_chn FROM BIOG_ADDR_CODES")}

    # 4) 人物↔地址：流式扫 BIOG_ADDR_DATA，Python 按 pids 过滤（避免超 IN 参数上限）
    fig_addrs = {}
    for r in cbdb.execute("SELECT c_personid, c_addr_id, c_addr_type, c_firstyear FROM BIOG_ADDR_DATA"):
        pid = r['c_personid']
        if pid not in pids:
            continue
        coord = addr_coord.get(r['c_addr_id'])
        if not coord:
            continue
        atype = addr_type_map.get(r['c_addr_type'], '')
        if atype in ('[缺乏信息]', '未詳', ''):
            atype = ''
        fig_addrs.setdefault(pid, []).append((coord[2], coord[0], coord[1], atype, to_int(r['c_firstyear'])))
    acount = sum(len(v) for v in fig_addrs.values())
    print(f'[cbdb] 轨迹点（有坐标）{acount}，覆盖 {len(fig_addrs)} 人')

    # 5) 关系：流式扫 ASSOC_DATA / KIN_DATA，Python 按双端 in pids 过滤
    assoc_map = {r['c_assoc_code']: (r['c_assoc_desc_chn'] or '').strip()
                 for r in cbdb.execute("SELECT c_assoc_code, c_assoc_desc_chn FROM ASSOC_CODES")}
    relations = []  # (from_pid, to_pid, type, year)
    for r in cbdb.execute("SELECT c_assoc_code, c_personid, c_assoc_id, c_assoc_first_year FROM ASSOC_DATA"):
        a, b = r['c_personid'], r['c_assoc_id']
        if a not in pids or b not in pids:
            continue
        t = assoc_map.get(r['c_assoc_code'], '交往')
        if t in ('[缺乏信息]', '未詳'):
            t = '交往'
        relations.append((a, b, t, to_int(r['c_assoc_first_year'])))
    print(f'[cbdb] 社会关系（ASSOC，双端均唐）{len(relations)} 条')

    if not args.no_kin:
        kin_map = {r['c_kincode']: (r['c_kinrel_chn'] or '').strip()
                   for r in cbdb.execute("SELECT c_kincode, c_kinrel_chn FROM KINSHIP_CODES")}
        kcount = 0
        for r in cbdb.execute("SELECT c_kin_code, c_personid, c_kin_id FROM KIN_DATA"):
            a, b = r['c_personid'], r['c_kin_id']
            if a not in pids or b not in pids:
                continue
            t = kin_map.get(r['c_kin_code'], '親屬') or '親屬'
            relations.append((a, b, t, None))
            kcount += 1
        print(f'[cbdb] 亲属关系（KIN，双端均唐）{kcount} 条')

    # 6) 入仕方式：流式扫 ENTRY_DATA，取每人 c_sequence 最小一条 → ENTRY_CODES 中文名
    entry_map = {r['c_entry_code']: (r['c_entry_desc_chn'] or '').strip()
                 for r in cbdb.execute("SELECT c_entry_code, c_entry_desc_chn FROM ENTRY_CODES")}
    fig_entry = {}  # pid -> (entry_chn, year, seq)
    ecount = 0
    for r in cbdb.execute("SELECT c_personid, c_entry_code, c_year, c_sequence FROM ENTRY_DATA"):
        pid = r['c_personid']
        if pid not in pids:
            continue
        seq = r['c_sequence'] if r['c_sequence'] is not None else 9999
        cur = fig_entry.get(pid)
        if cur is None or seq < cur[2]:
            chn = entry_map.get(r['c_entry_code'], '')
            if chn in ('[Missing Data]', '未知', '[缺乏信息]', '未詳', ''):
                chn = ''
            fig_entry[pid] = (chn, to_int(r['c_year']), seq)
            ecount += 1
    print(f'[cbdb] 入仕方式（ENTRY_DATA）{len(fig_entry)} 人')

    # 7) 仕历：流式扫 POSTED_TO_OFFICE_DATA → OFFICE_CODES 中文名 + 起止年
    office_map = {r['c_office_id']: (r['c_office_chn'] or '').strip()
                  for r in cbdb.execute("SELECT c_office_id, c_office_chn FROM OFFICE_CODES")}
    fig_offices = {}  # pid -> [(name, first, last, notes, seq)]
    if not args.no_offices:
        for r in cbdb.execute("SELECT c_personid, c_office_id, c_firstyear, c_lastyear, c_sequence, c_notes "
                              "FROM POSTED_TO_OFFICE_DATA"):
            pid = r['c_personid']
            if pid not in pids:
                continue
            name = office_map.get(r['c_office_id'], '')
            if not name:
                continue
            notes = (r['c_notes'] or '').strip()
            if len(notes) > NOTES_MAX_LEN:
                notes = notes[:NOTES_MAX_LEN] + '…'
            seq = r['c_sequence'] if r['c_sequence'] is not None else 0
            fig_offices.setdefault(pid, []).append((name, to_int(r['c_firstyear']), to_int(r['c_lastyear']), notes, seq))
        ocount = sum(len(v) for v in fig_offices.values())
        print(f'[cbdb] 仕历官职（POSTED_TO_OFFICE_DATA）{ocount} 条，覆盖 {len(fig_offices)} 人')

    # 8) 写库（幂等：清掉该朝代全部 figures，含旧 cbdb 导入与 seed）
    conn = sqlite3.connect(DB_PATH)
    conn.execute('PRAGMA foreign_keys = ON')
    migrate_schema(conn)
    conn.execute("DELETE FROM figures WHERE dynasty = ?", (args.dynasty,))
    cur_count = conn.execute("SELECT changes()").fetchone()[0]
    print(f'[cbdb] 清理旧 {args.dynasty} 数据 {cur_count} 人')

    pid_to_local = {}
    rows = [(p['cbdb_pid'], p['name'], p['birth'], p['death'], p['index'], args.dynasty, p['gender'],
             fig_entry.get(pid, ('',))[0] or None, fig_entry.get(pid, (None, 0))[1])
            for pid, p in people.items()]
    conn.executemany(
        "INSERT INTO figures (cbdb_pid, name, birth_year, death_year, index_year, dynasty, gender, entry, entry_year) "
        "VALUES (?,?,?,?,?,?,?,?,?)", rows)
    for p in people.values():
        pid_to_local[p['cbdb_pid']] = None
    # 取回 id 映射
    for r in conn.execute("SELECT cbdb_pid, id FROM figures WHERE cbdb_pid IS NOT NULL"):
        pid_to_local[r[0]] = r[1]

    arows = []
    for pid, pts in fig_addrs.items():
        for i, (aname, x, y, atype, year) in enumerate(
                sorted(pts, key=lambda p: (p[4] is None, p[4] or 0))):
            arows.append((pid_to_local.get(pid), aname, x, y, atype, year, i + 1))
    conn.executemany(
        "INSERT INTO figure_addresses (figure_id, addr_name, lng, lat, addr_type, year, seq) "
        "VALUES (?,?,?,?,?,?,?)", arows)

    rrows = [(pid_to_local.get(a), pid_to_local.get(b), t, y) for (a, b, t, y) in relations
             if pid_to_local.get(a) and pid_to_local.get(b)]
    conn.executemany(
        "INSERT INTO figure_relations (from_id, to_id, relation_type, year) VALUES (?,?,?,?)", rrows)

    # 仕历写入：按 first_year 排序，每人物上限 MAX_OFFICES_PER_PERSON
    orows = []
    for pid, offs in fig_offices.items():
        fid = pid_to_local.get(pid)
        if not fid:
            continue
        ordered = sorted(offs, key=lambda o: (o[1] is None, o[1] or 0))[:MAX_OFFICES_PER_PERSON]
        for i, (name, fy, ly, notes, seq) in enumerate(ordered):
            orows.append((fid, name, fy, ly, notes, i + 1))
    conn.executemany(
        "INSERT INTO figure_offices (figure_id, office_name, first_year, last_year, notes, seq) "
        "VALUES (?,?,?,?,?,?)", orows)

    conn.commit()
    conn.close()
    cbdb.close()
    print(f'[cbdb] 写入完成：{len(people)} 人物 / {len(arows)} 轨迹点 / {len(rrows)} 关系 / {len(orows)} 仕历 → {DB_PATH}')


if __name__ == '__main__':
    main()
