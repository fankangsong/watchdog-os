#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PWA 图标生成器 —— 把 Platinum 狗头 LOGO 的 SVG 像素画输出为各尺寸 PNG。

LOGO 的唯一真相是 web/assets/icons/watchdog-logo.svg（由 tools/pixel-icon.py
的 build_p_logo() 生成）。本脚本回读那份 SVG 的网格、铺上满底色，再输出 PWA
各尺寸；这样矢量 LOGO 与桌面 PWA 位图永远是同一张画，不会各改各的。

PWA 要求满底色（无透明区）——Android 启动器与 iOS 会按各自遮罩裁剪，
透明角会露出 background_color 形成补丁。底色取蓝紫 ramp 的 #6666cc，
与狗头的米色 ramp 形成对比，也接住旧版「蓝底品牌」的观感。

产物（相对项目根）：
  pwa/icons/icon-192.png           192x192  常规（any）
  pwa/icons/icon-512.png           512x512  常规（any）
  pwa/icons/icon-maskable-512.png  512x512  常规（maskable，图案在安全圆内）
  pwa/icons/apple-touch-icon.png   180x180  iOS
  favicon.png                      32x32    浏览器标签（index.html 引用）

用法：python3 tools/gen-pwa-icons.py [--ascii]
"""

import importlib.util
import os
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, 'tools')
OUT_DIR = os.path.join(ROOT, 'pwa', 'icons')
LOGO_SVG = os.path.join(ROOT, 'web', 'assets', 'icons', 'watchdog-logo.svg')

# 复用 pixel-icon.py 的 Platinum 调色板与 SVG 回读，避免两套颜色/像素画漂移。
_spec = importlib.util.spec_from_file_location(
    '_pixel_icon', os.path.join(TOOLS, 'pixel-icon.py'))
_pi = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_pi)
_pi.switch_palette('platinum')

BG = 'g'  # 蓝紫 ramp #6666cc：满底色
PALETTE = {}
for _k, _v in _pi.PLATINUM.items():
    if _v:
        PALETTE[_k] = (int(_v[1:3], 16), int(_v[3:5], 16), int(_v[5:7], 16))
PALETTE['.'] = PALETTE[BG]


def load_logo():
    """从 watchdog-logo.svg 回读 32x32 网格，透明处铺满底色。"""
    src = _pi.parse_svg_grid(LOGO_SVG)
    return [[BG if c == '.' else c for c in row] for row in src]


def downsample(g, target):
    """多数表决降采样（maskable 用）。"""
    n = len(g)
    ratio = n / target
    out = []
    for ty in range(target):
        row = []
        for tx in range(target):
            y0, y1 = int(ty * ratio), max(int((ty + 1) * ratio), int(ty * ratio) + 1)
            x0, x1 = int(tx * ratio), max(int((tx + 1) * ratio), int(tx * ratio) + 1)
            counts = {}
            for y in range(y0, min(y1, n)):
                for x in range(x0, min(x1, n)):
                    counts[g[y][x]] = counts.get(g[y][x], 0) + 1
            row.append(max(counts, key=counts.get))
        out.append(row)
    return out


def pad_center(g, size, ch=BG):
    """把网格居中补到 size（maskable 用：图案收缩后四周留安全边）。"""
    n = len(g)
    off = (size - n) // 2
    return [[ch] * size for _ in range(off)] + [
        [ch] * off + row + [ch] * (size - n - off) for row in g
    ] + [[ch] * size for _ in range(size - n - off)]


def upscale(g, size):
    """最近邻放大到 size（像素画保持硬边）。"""
    n = len(g)
    px = []
    for y in range(size):
        sy = min(y * n // size, n - 1)
        row = []
        for x in range(size):
            sx = min(x * n // size, n - 1)
            r, gg, b = PALETTE[g[sy][sx]]
            row.append((r, gg, b, 255))
        px.append(row)
    return px


def write_png(path, pixels, w, h):
    raw = bytearray()
    for y in range(h):
        raw.append(0)  # filter: None
        for x in range(w):
            raw += bytes(pixels[y][x])

    def chunk(typ, data):
        return (
            struct.pack('>I', len(data))
            + typ
            + data
            + struct.pack('>I', zlib.crc32(typ + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)  # 8bit RGBA
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', ihdr))
        f.write(chunk(b'IDAT', zlib.compress(bytes(raw), 9)))
        f.write(chunk(b'IEND', b''))


def ascii_dump(g, title):
    print('--- %s (%dx%d) ---' % (title, len(g[0]), len(g)))
    for row in g:
        print(''.join(row))


def main():
    show = '--ascii' in sys.argv
    os.makedirs(OUT_DIR, exist_ok=True)

    regular = load_logo()                              # 32x32 Platinum 狗头 + 满底
    # maskable：收缩到 20 档（约 62%）再居中补回 32，保证图案全在中心 80% 安全圆内
    maskable = pad_center(downsample(regular, 20), 32)

    if show:
        ascii_dump(regular, 'regular 32')
        ascii_dump(maskable, 'maskable 32')

    jobs = [
        ('icon-192.png', regular, 192),
        ('icon-512.png', regular, 512),
        ('icon-maskable-512.png', maskable, 512),
        ('apple-touch-icon.png', regular, 180),
    ]
    for name, grid, size in jobs:
        path = os.path.join(OUT_DIR, name)
        write_png(path, upscale(grid, size), size, size)
        print('wrote %s (%dx%d)' % (path, size, size))

    # 浏览器标签 favicon：与 PWA 同一张狗头，32x32。
    favicon = os.path.join(ROOT, 'favicon.png')
    write_png(favicon, upscale(regular, 32), 32, 32)
    print('wrote %s (32x32)' % favicon)


if __name__ == '__main__':
    main()
