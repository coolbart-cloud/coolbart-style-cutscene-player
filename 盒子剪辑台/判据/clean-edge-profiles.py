#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
清理 判据/edge-* 临时浏览器 profile 目录。

背景：sixway-lib.cjs 的 boot() 每次调用都会新建一个 Edge user-data-dir 且从不清理，
      本项目多轮密集验证后堆积 2257 个目录、约 18GB，把 D 盘撑到 100% 满，
      导致 cut-player.html 一度被写成 0 字节。必须清理。

特点：
  · 只删 判据/ 下名字以 edge- 开头的目录，不碰任何其他文件
  · 跳过删除失败（被占用的），最后汇总报告，不中断
  · 每 200 个打印一次进度
"""
import os
import sys
import shutil
import time

TARGET_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '判据')
TARGET_DIR = os.path.normpath(TARGET_DIR)


def dir_size_mb(path):
    total = 0
    for root, dirs, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total / (1024 * 1024)


def main():
    if not os.path.isdir(TARGET_DIR):
        print('[FATAL] 目录不存在:', TARGET_DIR)
        return 2

    candidates = [n for n in os.listdir(TARGET_DIR) if n.startswith('edge-')]
    if not candidates:
        print('[clean] 无 edge-* 目录，无需清理')
        return 0

    print(f'[clean] 待清理 {len(candidates)} 个 profile 目录')
    print(f'[clean] 目标根: {TARGET_DIR}')

    ok = 0
    failed = []
    freed_mb = 0.0
    t0 = time.time()

    for i, name in enumerate(candidates, 1):
        p = os.path.join(TARGET_DIR, name)
        if not os.path.isdir(p):
            continue
        try:
            sz = dir_size_mb(p)
        except OSError:
            sz = 0.0
        try:
            shutil.rmtree(p, onerror=lambda f, e, _t: None)  # onerror 吞掉只读文件
            if os.path.isdir(p):
                # 还剩内容（被占用）—— 再试一次强制
                try:
                    for root, dirs, files in os.walk(p, topdown=False):
                        for f in files:
                            try:
                                os.chmod(os.path.join(root, f), 0o666)
                                os.remove(os.path.join(root, f))
                            except OSError:
                                pass
                        for d in dirs:
                            try:
                                os.rmdir(os.path.join(root, d))
                            except OSError:
                                pass
                    os.rmdir(p)
                except OSError:
                    pass
            if os.path.isdir(p):
                failed.append(name)
            else:
                ok += 1
                freed_mb += sz
        except Exception as e:
            failed.append(f'{name} ({type(e).__name__})')

        if i % 200 == 0:
            print(f'  ... 已处理 {i}/{len(candidates)}，已释放 {freed_mb:.0f}MB')

    dt = time.time() - t0
    print(f'[clean] 完成：成功 {ok} 个，失败 {len(failed)} 个')
    print(f'[clean] 释放约 {freed_mb/1024:.2f} GB，耗时 {dt:.0f}s')
    if failed:
        print(f'[clean] 失败清单（前 15 个，被占用通常需先关 Edge）:')
        for x in failed[:15]:
            print('   -', x)
        print(f'[clean] 失败共 {len(failed)} 个 —— 重启机器或关掉 Edge 后可再跑一次本脚本')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
