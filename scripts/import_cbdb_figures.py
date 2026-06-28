#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 CBDB SQLite 版（https://github.com/cbdb-project/cbdb_sqlite）导入人物/轨迹/关系/仕历
到 backend/data/app.db。

数据源：CBDB 官方 SQLite 导出（HuggingFace: cbdb/cbdb-sqlite latest.zip，
scripts/fetch_cbdb.py 可一键下载）。直接读 .sqlite3，无需 CSV。

两种模式：
  --all-dynasties   全库一次导入（推荐）：不按 c_dy 过滤，5 张大表各只扫一次，
                    figures.dynasty 按 index_year→birth_year→c_dy 兜底 归到项目 14 朝代。
  --dynasty 唐      旧单朝代模式：按 CBDB c_dy 过滤（默认唐 c_dy=6）。

抽取：
  - 人物（BIOG_MAIN，含性别 c_female）
  - 一生轨迹点（BIOG_ADDR_DATA JOIN ADDR_CODES 拿 x_coord/y_coord；类型来自 BIOG_ADDR_CODES）
  - 关系（ASSOC_DATA 社会关系 + KIN_DATA 亲属；类型来自 ASSOC_CODES / KINSHIP_CODES）
  - 入仕方式（ENTRY_DATA JOIN ENTRY_CODES；取每人 c_sequence 最小一条）
  - 仕历官职（POSTED_TO_OFFICE_DATA JOIN OFFICE_CODES；每人物上限 30 条）

注意：CBDB 数据为**繁体中文**（長安/洛陽/籍貫），人名多为简繁同形。
**幂等**：--all-dynasties 清 figures 全表（CASCADE 清地址/关系/仕历）再插；
        单朝代模式清该朝代。
schema 迁移也幂等（figures 加列 try/except + figure_offices CREATE IF NOT EXISTS）。

性能（全量 ~66 万人关键）：导入期 synchronous=OFF + 大 cache + 关外键 + 删二级索引 →
分块 executemany（每 5 万行 commit）→ 重建索引 + PRAGMA optimize。

用法：
    # 全库一次导入（推荐）
    python scripts/import_cbdb_figures.py --cbdb backend/data/cbdb_20260627.sqlite3 --all-dynasties
    # 旧单朝代
    python scripts/import_cbdb_figures.py --cbdb ... --dynasty 唐 --limit 2000
"""
import argparse
import sqlite3
import sys
import time
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / 'backend' / 'data' / 'app.db'

MAX_OFFICES_PER_PERSON = 30   # 每人物仕历条数上限，防爆库
NOTES_MAX_LEN = 500           # 仕历 notes 截断长度（CBDB notes 含长引文）
CHUNK = 50000                 # executemany 分块提交粒度（控制 WAL 与容错）

# 项目 14 朝代区间（半开 [start, end)，公元前负数）。
# 【跨语言契约】必须与 src/timeline.js 的 DYNASTIES / src/map.js 的 DYNASTY_BANDS 逐段一致。
DYNASTIES = [
    (-763, -221, '先秦'), (-221, -206, '秦'), (-206, 220, '汉'),
    (220, 280, '三国'), (280, 420, '晋'), (420, 589, '南北朝'),
    (589, 618, '隋'), (618, 907, '唐'), (907, 960, '五代'),
    (960, 1127, '北宋'), (1127, 1271, '南宋'), (1271, 1368, '元'),
    (1368, 1644, '明'), (1644, 1912, '清'),
]


def era_of_year(year):
    """年份 → 项目朝代名；落在区间外（如脏数据 18961）返回 None。"""
    if year is None:
        return None
    for s, e, name in DYNASTIES:
        if s <= year < e:
            return name
    return None


# CBDB c_dy → 项目 14 朝代 兜底映射（仅当 index_year/birth_year 都无法归类时用）。
# 用 c_dy 数值（比中文名可靠）。辽/金/民国/朝鲜半岛等无对应项目朝代的不映射 → None。
CBDB_DY_TO_ERA = {
    6: '唐', 19: '明', 20: '清', 18: '元', 5: '隋',
    # 汉系（秦漢/西漢/東漢/新）
    2: '汉', 29: '汉', 25: '汉', 46: '汉',
    # 三国
    3: '三国', 26: '三国', 42: '三国', 53: '三国',
    # 晋
    23: '晋', 27: '晋',
    # 南北朝（南北各政权粗归；有年份的已在前一步正确分到晋/南北朝）
    4: '南北朝', 28: '南北朝', 30: '南北朝', 31: '南北朝', 32: '南北朝',
    35: '南北朝', 40: '南北朝', 41: '南北朝', 44: '南北朝', 24: '南北朝',
    # 五代十国
    7: '五代', 8: '五代', 9: '五代', 10: '五代', 11: '五代', 12: '五代', 13: '五代',
    47: '五代', 48: '五代', 49: '五代', 52: '五代', 66: '五代', 75: '五代', 34: '五代',
    # 先秦 / 秦（周/漢前/贏秦）
    77: '先秦', 1: '先秦', 61: '秦',
}


def figure_dynasty(index_year, birth_year, c_dy):
    """归类优先级：index_year → birth_year（落区间）→ c_dy 兜底 → None。"""
    era = era_of_year(index_year) or era_of_year(birth_year)
    if era:
        return era
    try:
        return CBDB_DY_TO_ERA.get(int(c_dy)) if c_dy is not None else None
    except (ValueError, TypeError):
        return None


# 二级索引：导入前 DROP（带索引导入是大头开销），导入后 CREATE IF NOT EXISTS 重建。
# cbdb_pid 的 UNIQUE 索引是约束一部分，不删；id 主键不删。
DROP_INDEXES = [
    'idx_figures_dynasty', 'idx_figures_name', 'idx_figures_dynasty_yr_name',
    'idx_figure_addresses_figure', 'idx_figure_relations_from', 'idx_figure_relations_to',
    'idx_figure_offices_figure',
]
CREATE_INDEXES = [
    'CREATE INDEX IF NOT EXISTS idx_figures_dynasty ON figures(dynasty)',
    'CREATE INDEX IF NOT EXISTS idx_figures_name ON figures(name)',
    'CREATE INDEX IF NOT EXISTS idx_figures_dynasty_yr_name ON figures(dynasty, index_year, name)',
    'CREATE INDEX IF NOT EXISTS idx_figure_addresses_figure ON figure_addresses(figure_id)',
    'CREATE INDEX IF NOT EXISTS idx_figure_relations_from ON figure_relations(from_id)',
    'CREATE INDEX IF NOT EXISTS idx_figure_relations_to ON figure_relations(to_id)',
    'CREATE INDEX IF NOT EXISTS idx_figure_offices_figure ON figure_offices(figure_id)',
]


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


def chunked_insert(conn, sql, rows, label):
    """executemany 分块提交：每 CHUNK 行 commit 一次（平衡速度与容错，控 WAL 体积）。"""
    rows = list(rows)
    total = len(rows)
    for i in range(0, total, CHUNK):
        conn.executemany(sql, rows[i:i + CHUNK])
        conn.commit()
        done = min(i + CHUNK, total)
        if done % (CHUNK * 4) == 0 or done == total:
            print(f'  [{label}] {done:,}/{total:,}')
    return total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cbdb', required=True, help='CBDB .sqlite3 文件路径')
    ap.add_argument('--all-dynasties', action='store_true',
                    help='全库一次导入（推荐）：不按 c_dy 过滤，dynasty 按 index_year/c_dy 归 14 朝代')
    ap.add_argument('--dynasty', default='唐', help='单朝代模式：CBDB c_dynasty_chn（默认唐）')
    ap.add_argument('--dy-id', default=None, help='单朝代模式：直接指定 CBDB c_dy')
    ap.add_argument('--limit', type=int, default=None, help='最多导入人物数（测试用）')
    ap.add_argument('--no-kin', action='store_true', help='不导入亲属关系（KIN_DATA 很大）')
    ap.add_argument('--no-offices', action='store_true', help='不导入仕历官职（POSTED_TO_OFFICE_DATA 很大）')
    ap.add_argument('--vacuum', action='store_true', help='导入后 VACUUM 收缩库（慢，全量建议）')
    args = ap.parse_args()

    if not DB_PATH.exists():
        sys.exit(f'找不到 app.db {DB_PATH}，请先启动一次后端建库。')
    cbdb = sqlite3.connect(f'file:{args.cbdb}?mode=ro', uri=True)
    cbdb.row_factory = sqlite3.Row

    t0 = time.time()
    mode = '全库' if args.all_dynasties else f'单朝代({args.dynasty})'

    # 1) 人物（含性别 c_female、c_dy）
    if args.all_dynasties:
        sql = ("SELECT c_personid, c_name_chn, c_birthyear, c_deathyear, c_index_year, c_female, c_dy "
               "FROM BIOG_MAIN")
        dy_ids = None
    else:
        if args.dy_id:
            dy_ids = {int(args.dy_id)}
        else:
            rows = cbdb.execute("SELECT c_dy FROM DYNASTIES WHERE c_dynasty_chn = ?", (args.dynasty,)).fetchall()
            dy_ids = {r['c_dy'] for r in rows}
            if not dy_ids:
                sys.exit(f'DYNASTIES 里找不到 c_dynasty_chn="{args.dynasty}"，用 --dy-id 指定。')
        print(f'[cbdb] 朝代 {args.dynasty} → c_dy={sorted(dy_ids)}')
        sql = ("SELECT c_personid, c_name_chn, c_birthyear, c_deathyear, c_index_year, c_female, c_dy "
               "FROM BIOG_MAIN WHERE c_dy IN (%s)") % ','.join('?' * len(dy_ids))
    if args.limit:
        sql += f' LIMIT {int(args.limit)}'

    people = {}
    for r in cbdb.execute(sql, tuple(dy_ids) if dy_ids else ()):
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
            'c_dy': r['c_dy'],
        }
    print(f'[cbdb] {mode} 命中 {len(people):,} 人物  ({time.time() - t0:.1f}s)')
    if not people:
        sys.exit('无人物，终止。')

    pids = set(people)

    # 2) 地址码表 + 坐标
    addr_coord = {}  # addr_id -> (x,y,name)
    for r in cbdb.execute("SELECT c_addr_id, c_name_chn, x_coord, y_coord FROM ADDR_CODES"):
        x, y = to_float(r['x_coord']), to_float(r['y_coord'])
        if x is not None and y is not None:
            addr_coord[r['c_addr_id']] = (x, y, (r['c_name_chn'] or '').strip())
    addr_type_map = {r['c_addr_type']: (r['c_addr_desc_chn'] or '').strip()
                     for r in cbdb.execute("SELECT c_addr_type, c_addr_desc_chn FROM BIOG_ADDR_CODES")}

    # 3) 人物↔地址：流式扫 BIOG_ADDR_DATA，Python 按 pids 过滤（避免超 IN 参数上限）
    fig_addrs = {}
    n = 0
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
        n += 1
        if n % 200000 == 0:
            print(f'  [BIOG_ADDR_DATA] 扫描 {n:,} 行…')
    acount = sum(len(v) for v in fig_addrs.values())
    print(f'[cbdb] 轨迹点（有坐标）{acount:,}，覆盖 {len(fig_addrs):,} 人  ({time.time() - t0:.1f}s)')

    # 4) 关系：流式扫 ASSOC_DATA / KIN_DATA，Python 按双端 in pids 过滤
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
    print(f'[cbdb] 社会关系（ASSOC，双端均在集）{len(relations):,} 条')

    if not args.no_kin:
        kin_map = {r['c_kincode']: (r['c_kinrel_chn'] or '').strip()
                   for r in cbdb.execute("SELECT c_kincode, c_kinrel_chn FROM KINSHIP_CODES")}
        kcount = 0
        n = 0
        for r in cbdb.execute("SELECT c_kin_code, c_personid, c_kin_id FROM KIN_DATA"):
            a, b = r['c_personid'], r['c_kin_id']
            n += 1
            if n % 200000 == 0:
                print(f'  [KIN_DATA] 扫描 {n:,} 行，命中 {kcount:,}…')
            if a not in pids or b not in pids:
                continue
            t = kin_map.get(r['c_kin_code'], '親屬') or '親屬'
            relations.append((a, b, t, None))
            kcount += 1
        print(f'[cbdb] 亲属关系（KIN，双端均在集）{kcount:,} 条  ({time.time() - t0:.1f}s)')

    # 5) 入仕方式：流式扫 ENTRY_DATA，取每人 c_sequence 最小一条 → ENTRY_CODES 中文名
    entry_map = {r['c_entry_code']: (r['c_entry_desc_chn'] or '').strip()
                 for r in cbdb.execute("SELECT c_entry_code, c_entry_desc_chn FROM ENTRY_CODES")}
    fig_entry = {}  # pid -> (entry_chn, year, seq)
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
    print(f'[cbdb] 入仕方式（ENTRY_DATA）{len(fig_entry):,} 人')

    # 6) 仕历：流式扫 POSTED_TO_OFFICE_DATA → OFFICE_CODES 中文名 + 起止年
    office_map = {r['c_office_id']: (r['c_office_chn'] or '').strip()
                  for r in cbdb.execute("SELECT c_office_id, c_office_chn FROM OFFICE_CODES")}
    fig_offices = {}  # pid -> [(name, first, last, notes, seq)]
    if not args.no_offices:
        n = 0
        for r in cbdb.execute("SELECT c_personid, c_office_id, c_firstyear, c_lastyear, c_sequence, c_notes "
                              "FROM POSTED_TO_OFFICE_DATA"):
            pid = r['c_personid']
            n += 1
            if n % 200000 == 0:
                print(f'  [POSTED_TO_OFFICE_DATA] 扫描 {n:,} 行…')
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
        print(f'[cbdb] 仕历官职（POSTED_TO_OFFICE_DATA）{ocount:,} 条，覆盖 {len(fig_offices):,} 人  ({time.time() - t0:.1f}s)')

    # 7) 写库
    conn = sqlite3.connect(DB_PATH)
    conn.execute('PRAGMA journal_mode = WAL')
    # 清理阶段：外键 ON，靠 CASCADE 清子表
    conn.execute('PRAGMA foreign_keys = ON')
    migrate_schema(conn)
    if args.all_dynasties:
        conn.execute('DELETE FROM figures')   # CASCADE 清 figure_addresses/relations/offices
        cur_count = conn.execute('SELECT changes()').fetchone()[0]
        print(f'[cbdb] 清理旧全量数据 {cur_count:,} 人')
    else:
        conn.execute('DELETE FROM figures WHERE dynasty = ?', (args.dynasty,))
        cur_count = conn.execute('SELECT changes()').fetchone()[0]
        print(f'[cbdb] 清理旧 {args.dynasty} 数据 {cur_count:,} 人')
    conn.commit()

    # 切换到导入优化模式：关外键 + synchronous=OFF + 大 cache + 删二级索引
    conn.execute('PRAGMA foreign_keys = OFF')
    conn.executescript('PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -262144;')
    for idx in DROP_INDEXES:
        conn.execute(f'DROP INDEX IF EXISTS {idx}')
    print(f'[cbdb] 开始批量写入（synchronous=OFF / 关外键 / 已删二级索引）…')

    tw = time.time()

    # 7a) figures
    rows = [(p['cbdb_pid'], p['name'], p['birth'], p['death'], p['index'],
             figure_dynasty(p['index'], p['birth'], p['c_dy']), p['gender'],
             fig_entry.get(pid, ('',))[0] or None, fig_entry.get(pid, (None, 0))[1])
            for pid, p in people.items()]
    chunked_insert(conn,
        "INSERT INTO figures (cbdb_pid, name, birth_year, death_year, index_year, dynasty, gender, entry, entry_year) "
        "VALUES (?,?,?,?,?,?,?,?,?)", rows, 'figures')

    # 取回 cbdb_pid → 本地 id 映射（cbdb_pid 走 UNIQUE 索引，快）
    pid_to_local = {r[0]: r[1] for r in conn.execute("SELECT cbdb_pid, id FROM figures WHERE cbdb_pid IS NOT NULL")}

    # 7b) addresses
    arows = []
    for pid, pts in fig_addrs.items():
        fid = pid_to_local.get(pid)
        if not fid:
            continue
        for i, (aname, x, y, atype, year) in enumerate(
                sorted(pts, key=lambda p: (p[4] is None, p[4] or 0))):
            arows.append((fid, aname, x, y, atype, year, i + 1))
    chunked_insert(conn,
        "INSERT INTO figure_addresses (figure_id, addr_name, lng, lat, addr_type, year, seq) "
        "VALUES (?,?,?,?,?,?,?)", arows, 'addresses')

    # 7c) relations
    rrows = [(pid_to_local.get(a), pid_to_local.get(b), t, y) for (a, b, t, y) in relations
             if pid_to_local.get(a) and pid_to_local.get(b)]
    chunked_insert(conn,
        "INSERT INTO figure_relations (from_id, to_id, relation_type, year) VALUES (?,?,?,?)",
        rrows, 'relations')

    # 7d) offices（按 first_year 排序，每人物上限 MAX_OFFICES_PER_PERSON）
    orows = []
    for pid, offs in fig_offices.items():
        fid = pid_to_local.get(pid)
        if not fid:
            continue
        ordered = sorted(offs, key=lambda o: (o[1] is None, o[1] or 0))[:MAX_OFFICES_PER_PERSON]
        for i, (name, fy, ly, notes, seq) in enumerate(ordered):
            orows.append((fid, name, fy, ly, notes, i + 1))
    chunked_insert(conn,
        "INSERT INTO figure_offices (figure_id, office_name, first_year, last_year, notes, seq) "
        "VALUES (?,?,?,?,?,?)", orows, 'offices')

    # 重建索引 + 恢复外键 + optimize
    for sql in CREATE_INDEXES:
        conn.execute(sql)
    conn.execute('PRAGMA foreign_keys = ON')
    conn.commit()
    conn.execute('PRAGMA optimize')
    if args.vacuum:
        print('[cbdb] VACUUM 收缩库…')
        conn.execute('PRAGMA foreign_keys = OFF')
        conn.execute('VACUUM')
    conn.close()
    cbdb.close()

    # 8) 朝代分布
    conn = sqlite3.connect(DB_PATH)
    dist = conn.execute("SELECT dynasty, COUNT(*) FROM figures GROUP BY dynasty ORDER BY 2 DESC").fetchall()
    conn.close()
    print(f'[cbdb] 朝代分布：')
    for dy, n in dist:
        print(f'         {dy or "(未归类)":<6} {n:>8,}')

    print(f'\n[cbdb] ✅ 写入完成：{len(people):,} 人物 / {len(arows):,} 轨迹点 / '
          f'{len(rrows):,} 关系 / {len(orows):,} 仕历')
    print(f'         写入耗时 {time.time() - tw:.1f}s，总耗时 {time.time() - t0:.1f}s → {DB_PATH}')


if __name__ == '__main__':
    main()
