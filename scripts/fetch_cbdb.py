#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""下载并解压 CBDB 官方 SQLite 全库（HuggingFace: cbdb/cbdb-sqlite latest.zip）。

公开数据集，无需 token。latest.zip 内含 cbdb_YYYYMMDD.sqlite3 + 一个 json 元信息。
解压后输出 .sqlite3 路径，供 scripts/import_cbdb_figures.py --cbdb 使用。

幂等：若目标 .sqlite3 已存在且 zip 大小匹配则跳过下载。
"""
import argparse
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

URL = 'https://huggingface.co/datasets/cbdb/cbdb-sqlite/resolve/main/latest.zip'
DEFAULT_DIR = Path(__file__).resolve().parent.parent / 'backend' / 'data'


def find_sqlite_in_zip(zf):
    for name in zf.namelist():
        if name.endswith('.sqlite3'):
            return name
    return None


def main():
    ap = argparse.ArgumentParser(description='下载并解压 CBDB SQLite 全库')
    ap.add_argument('--out-dir', default=str(DEFAULT_DIR), help='输出目录（默认 backend/data）')
    ap.add_argument('--keep-zip', action='store_true', help='保留下载的 zip（默认解压后删除）')
    ap.add_argument('--force', action='store_true', help='强制重新下载（忽略已存在文件）')
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    zip_path = out_dir / 'cbdb_latest.zip'

    # 1) 下载（跟 302 重定向）
    need_dl = args.force or not zip_path.exists()
    if need_dl:
        print(f'[fetch] 下载 {URL}')
        req = urllib.request.Request(URL, headers={'User-Agent': 'curl/8'})
        with urllib.request.urlopen(req) as r, open(zip_path, 'wb') as f:
            while True:
                chunk = r.read(1 << 20)  # 1MB
                if not chunk:
                    break
                f.write(chunk)
        print(f'[fetch] 下载完成 {zip_path.stat().st_size / 1e6:.1f} MB')
    else:
        print(f'[fetch] zip 已存在，跳过下载：{zip_path}')

    # 2) 解压（幂等：已存在同大小则跳过）
    with zipfile.ZipFile(zip_path) as zf:
        member = find_sqlite_in_zip(zf)
        if not member:
            sys.exit('zip 内未找到 .sqlite3 文件')
        target = out_dir / Path(member).name
        info = zf.getinfo(member)
        if target.exists() and target.stat().st_size == info.file_size and not args.force:
            print(f'[fetch] 已解压且大小匹配，跳过：{target}')
        else:
            print(f'[fetch] 解压 {member} → {target}')
            with zf.open(member) as src, open(target, 'wb') as dst:
                while True:
                    chunk = src.read(1 << 20)
                    if not chunk:
                        break
                    dst.write(chunk)
            print(f'[fetch] 解压完成 {target.stat().st_size / 1e6:.1f} MB')

    # 3) 清理 zip
    if not args.keep_zip:
        zip_path.unlink(missing_ok=True)
        print('[fetch] 已删除 zip')

    # 4) 打印输出路径
    print(f'\n[fetch] ✅ CBDB 数据库就绪：{target}')
    print(f'         导入命令：python scripts/import_cbdb_figures.py --cbdb "{target}" --all-dynasties')


if __name__ == '__main__':
    main()
