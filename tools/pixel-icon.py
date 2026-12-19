#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
像素图标生成器 —— 按 skills/pixelart 技能的 ≤48px 规范工作。

流程：语义调色板 + 32x32 字符网格 -> 贪心最大同色矩形合并 -> 单色 <path> SVG
      同时输出 8x PNG 预览（含棋盘格透明底），用于自检迭代。

产物：
  web/assets/icons/chat.svg       32x32, viewBox="0 0 32 32", crispEdges, 仅 <path>
  web/assets/icons/docker.svg     同上
  web/assets/icons/runner.svg     同上（窗口 + 绿色圆形播放徽章 + 日志行 + 进度条）
  web/assets/icons/blog.svg       同上（窗口 + 白纸文本行 + 铅笔）
  web/assets/icons/audit.svg      同上（窗口 + 日志纸 + 结果标记 + 放大镜）
  web/assets/icons/disk.svg       同上（无外框，独立盒式磁带：黑壳 + 白标签 + 左右两个绿色磁带卷 + 驱动孔 / 螺丝）
  web/assets/icons/converter.svg  同上（无外框，参考 Chat：蓝 → / 琥珀 ← 两个大箭头前后叠放）
  web/assets/icons/files.svg      同上（无外框，参考 macOS 经典打开文件夹：橙黄 tab + 浅黄大圆角面板）
  web/assets/icons/editor.svg     同上（无外框，白纸文稿 + 右上折角 + 灰色占位文本行）
  web/assets/icons/watchdog.svg   同上（独立 8 齿钢灰齿轮 + 中心绿运行灯；登录页/手机首页复用）
  web/assets/icons/ledger.svg     同上（独立金币：厚度 + 16 齿滚花 + ¥ 压印；Ledger 账本）
  web/assets/icons/shortcuts.svg  同上（白卡 + 灰脚本行 + 绿色命令提示符 + 绿色运行三角）
  web/assets/icons/fm-back.svg    16x16, viewBox="0 0 16 16"（窗口操作按钮带内嵌图标）
  web/assets/icons/fm-up.svg      同上
  web/assets/icons/fm-fav.svg     同上
  web/assets/icons/fm-zoom-in.svg  同上（图片预览缩放条：加号 / 横杠 / 窗口框+小画面 / 实心方块）
  web/assets/icons/fm-zoom-out.svg 同上
  web/assets/icons/fm-fit.svg      同上
  web/assets/icons/fm-actual.svg   同上
  tools/preview/*.png             预览（非交付物，可删）
  tools/files-icon-redesign.html  Files 图标设计稿（新/旧网格对照，自包含，随脚本重生成）
  tools/icons-redesign.html       5 应用图标集设计稿（新/旧 32px + 16px 对照，同上）
  tools/ledger-icon-design.html  Ledger 三案设计稿（金币 ¥ / 一叠币 / 方孔钱，32px + 16px 对照）
  tools/preview/ledger-{stack,cash}.svg   Ledger 两个备选方案的可直接换用 SVG

  单独重生成 Ledger（不动其它已验收图标）：
      python tools/pixel-icon.py --ledger

重设计记录（2026-11-09）：
  Files —— 旧版「平蓝板 + 两条孤立横纹 + 4 行白纸」在 16px 缩略下糊成带黑点的
     蓝抽屉。新版回到一整块经典文件夹：靠 tab 缺口认形、靠整圈浮雕高光/暗边
     交代立体、折痕用亮暗成对（缩略后并回蓝面）。中途试过「后片 + 白纸 + 前片」
     三层，白纸把蓝色切成左右两块、16px 下只剩三条蓝横杠，已否决。
  Editor / WatchDog OS —— 原本用 classicy 内置图标（simpletext / systemProfiler），
     与自绘像素体系不统一；改为自绘，并让登录页品牌图标复用 watchdog.svg。
  Converter / Runner / Disks —— 旧网格语义偏弱（两张一样的照片 / 裸三角 / 单盘），
     重做主体。三者旧网格（build_*_legacy()）曾供对照与一键回滚，现已清理。
  第三轮（同日，用户指定具象符号风格）—— WatchDog OS 齿轮 / Editor 笔记本封面 /
     Converter 字母 / Disks 存储盘，Runner 与 Files 保持不动：
       · watchdog 改为独立齿轮主体，不套窗口（主应用 + 登录页/手机首页小尺寸 logo
         要占满画布才读得出；chat / docker 已有独立主体先例）。
       · converter 的 HEIC / JPG 用 SKILL.md 的 3×5 像素字体逐字照抄，禁止近似。
       · 上一轮 4 个网格 build_{editor,converter,disk,watchdog}_v2() 中，仅
         build_watchdog_v2() 仍作设计稿「旧版」对照保留，其余与 *_legacy() 均已清理。
  第四轮（同日，Converter 单点）—— 用户要求「交换箭头」创意：字母版
     build_converter_v3() 已清理，新版用上琥珀 → / 下蓝色 ← 两条镜像立体粗箭头，尾部各挂
     一个 4x4 格式块。踩坑：outline 会把两条箭头中间的 2px 缝也补成深色，⇄ 糊成
     一整块，故只用 bevel 不上外框。
  第五轮（同日，Converter 单点）—— 用户要求「参考 Chat，去掉外边框，2 个大箭头
     相互交换」：带窗口外框的平行箭头版保留为 build_converter_v4()，新版改成
     build_chat() 式前后叠放：无窗口、透明底，后箭头蓝 → 偏左上 / 前箭头琥珀 ←
     偏右下，由同一 14 行轮廓水平镜像 + 下移 8 行生成。这里与第四轮相反，
     **必须用 outline** —— 前层的整圈深色描边正是把自己从后层「切」出来的层次线。
  第六轮（同日，Editor 单点）—— 用户「参考这个风格」= 第五轮 Converter 的 Chat 式
     无外框叠放。带窗口的单本封面版保留为 build_editor_v3()，新版改成后本深蓝偏
     左上（x2..21 / y2..18）/ 前本琥珀偏右下（x10..29 / y10..26）、重叠 10 行。
     实现要点：前层先铺一圈**实心 K 描边框**（x9..30 / y9..27）再铺封面内容，
     两层才不会在同一处糊成一片。
  第七轮（同日，Files 单点）—— 用户「去掉外边框，保留文件夹样式即可」：带窗口
     版 build_files_windowed() 已清理，新版只做减法，文件夹放大到占满画布
     （tab x4..14 / y4..9，主体 x2..29 / y9..27），tab 凸角 / bevel 浮雕 /
     N 外框 / 亮暗成对折痕一律保留；outline 顺带勾出的 tab 右缘与主体顶边正好
     是经典文件夹缺口。至此 watchdog / converter / editor / files 四个独立主体，
     两份设计稿（Files 专用稿 + 图标集总览）都补上了本轮新/旧对照。
  第八轮（同日，Files 单点）—— 用户「文件夹改成被打开的样子」：闭合独立大文件夹
     版 build_files_closed() 已清理，新版拆成两层：后片 tab + 立着的背板压暗成
     m/N 留在敞口阴影里（刻意比前片窄），前片是 y15 起上窄下宽
     （x9..22 / 14px → x2..29 / 28px）的梯形盖（亮蓝 b + h 高光 / m 暗部），
     盖住后片下部。靠明度差 + 梯形斜边 + outline 勾出的敞口横线交代「打开」。
     两处迭代：① 第一版梯形只扩 6px，读作上下两个方块；② 后片与前片等宽时
     16px 缩略仍糊成上下两色块，把后片收窄到 20px 后才留住「上窄下宽」。
     仍不放白纸（第一轮三层方案在 26×19 小内容区会把蓝块切碎，虽已换成大
     画布也不重踩）。两份设计稿对照改为「打开 vs 闭合」。
  第九轮（同日，Files 单点）—— 用户给参考图（macOS 经典打开文件夹）：蓝色
     梯形打开版保留为 build_files_open_blue()，新版改成小圆角橙黄 tab 在后
     （x2..16 / y3..13，下部被盖住只露 y3..7）+ 大圆角浅黄渐变面板在前
     （x1..30 / y8..29，占约 80%），顶部 W 高光敞口线、底部 y→Y 逐行压深，
     外框用暖色 o 不用 K/N 硬黑边。调色板新增 J (#ffc233) / V (#ffeaa8)。
     ⚠️ 桌面语义由「蓝 = Files」变为「暖黄 = Files」；与 Editor 琥珀笔记本靠
     形状区分（纯色块 + 圆角 vs 书脊 / 绑带 / 书签带）。两份设计稿对照改为
     「参考图风格 vs 蓝梯形打开版」。
     第十轮（同日，Disks 单点）—— 用户「去掉外容器，只用内部磁带当整体图标，放大后
       补上缺失的细节」，并确认：磁带卷沿用现有绿色、外壳黑色、不做立体感、细节全要。
       带窗口版保留为 build_disk_windowed()，新版画成整块盒式磁带（x2..29 / y7..24，
       28×18 宽高比 1.56，对齐真实盒带 100.4×63.8mm 的 1.57）：黑壳 + 白标签（两条
       文字线、四角切圆角）+ 深色窗口里左右两个 7×7 绿色磁带卷（左满 / 右快空，沿用
       原图标「绿 = 已用」的语义）+ 两卷之间的带基 + 底部两个驱动孔与中间定位孔 +
       四角螺丝。
       ⚠️ 先走了两版弯路，都被否决：① 独立金属盘片（银白盘面 + 容量量表 + 镜面反光），
       16px 下读成「眼睛」，且用户本意不是盘片；② 深色磁介质盘面 + 三颗盘面铆钉，
       中心亮轴座读成「瞳孔」、1px 同心刻痕碎成脏点。原因是 32px 上同心圆结构天然
       像瞳孔，而盒带的「横向长条 + 两个并排圆」才是不可混淆的剪影。



  Ledger（2026-11-15）—— 用户「为 ledger 设计一个钱币的图标」。旧 ledger.svg 是单色
     简笔账本 + 柱状图，与桌面彩色像素体系不同源，也没纳入本脚本；本轮一并补齐。
     三案共用 _coin_face()（后层深铜厚度 + 16 齿滚花外缘 + 内凸缘 + K 外框 + 左上
     metal 高光），差异只在中心：A 压印 8x10 的 ¥、C 挖 6x6 透明方孔；B 不共用它，
     改成 4 个扁椭圆自下而上叠压的侧视币堆，走纯横向剪影。
     ⚠️ 三个踩坑：① 像素圆顶点会留一颗 4 邻域无同伴的孤立 K，远看像币顶长了天线，
     在 _coin_face 里统一清掉；② 一叠币最初用「矩形横条 + 每 3px 一道滚花」拼侧壁，
     16px 读成砖墙 / 百叶窗，第二版换椭圆亮顶面又读成抽屉把手，第三版才改成扁椭圆
     叠压，靠后一枚的整圈描边在前一枚内部压出下弯的弧形层界；③ 同心圆在 32px 上
     天然像瞳孔（Disks 盘片已被否决过），所以中心一律不放圆点，改用 ¥ 横杠 / 方孔 /
     横向层叠破形。A 已落地，B/C 的 SVG 留在 tools/preview/ 供换用。

统一可读性约定：关键元素 ≥2px、对齐偶数坐标，保证 2×2 多数票降采样到 16px 后
仍是清晰色块；1px 细节只允许作为 32px 专属（如旧的 watchdog 点状网格）。
禁用 <text>/<font>：所有字形与箭头一律像素网格，不是字体。

约束（docs/design-spec.md 7.4）：
  - 32 档：viewBox 0 0 32 32，与 classicy 内置桌面/标题栏图标同档（实测 32x32 PNG）
  - 16 档：viewBox 0 0 16 16，工具栏图标档（按钮内嵌图标 1:1 渲染，见 icon-pipeline.md §1.2）
  - 禁用 <text>/<font>，字符一律 <path>
  - 靠浮雕高光（顶/左）与暗边（下/右）做 Mac OS 9 的 3D 感，不加投影
  - 体积 < 4 KB，便于 Vite 内联为 data URI

零依赖：PNG 编码器用标准库 zlib + struct 手写。
"""

import math
import os
import re
import struct
import sys
import zlib

W = H = 32


def set_size(n):
    """切换网格尺寸：32 = 桌面/标题栏档；16 = 工具栏按钮内嵌图标档（icon-pipeline.md §1.2）。

    所有绘制/输出函数均在调用时读取全局 W/H，故构建前调用一次即可。
    """
    global W, H
    W = H = n
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, 'web', 'assets', 'icons')
PREVIEW_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'preview')

# ---------------------------------------------------------------- 调色板
# 沿用现有 chat.svg 的取色，保证换图后桌面整体色调不跳。
PALETTE = {
    '.': None,          # 透明
    # --- 终端 ---
    'K': '#3a3a44',     # 窗口描边（Platinum 黑边）
    'D': '#6f6f7c',     # 暗边
    'M': '#a0a0ab',     # 中间调
    'L': '#d8d8de',     # 面板基色
    'W': '#ffffff',     # 高光（光源：左上）
    'S': '#282830',     # 屏幕外圈
    'B': '#111116',     # 屏幕底色
    'T': '#f6f6f8',     # 终端文字
    # --- 对话 ---
    'O': '#2b2b33',     # 前气泡描边
    'N': '#1b3d72',     # 后气泡描边
    'h': '#a8cff5',     # 蓝高光
    'b': '#4a86d8',     # 蓝基色
    'm': '#2a62b2',     # 蓝暗部
    'w': '#f4f4f8',     # 白气泡基色
    'd': '#dcdde7',     # 白气泡暗部
    'g': '#71717f',     # 灰文本线
    # --- Runner（播放键，绿）---
    'G': '#2c6e31',     # 播放键暗部
    'P': '#46a049',     # 播放键基色
    'p': '#7cc47f',     # 播放键高光
    # --- Blog（铅笔：橡皮高光/橡皮/杆身高光/基色/暗部/木杆/木杆暗部）---
    'e': '#d98a8a',     # 橡皮高光
    'E': '#c46a6a',     # 橡皮
    'y': '#f2d488',     # 铅笔杆高光
    'Y': '#e8b84b',     # 铅笔杆基色
    'o': '#c09434',     # 铅笔杆暗部
    'A': '#d8a878',     # 木杆
    'a': '#b08050',     # 木杆暗部
    # --- Audit（登录审计：成功点复用 Runner 的 P 绿，失败点用红）---
    'r': '#cf3b2f',     # 失败标记（登录失败的行首小方块）
    # --- Files（参考图：macOS 经典打开文件夹的暖黄渐变）---
    'J': '#ffc233',     # tab 橙黄基色（比 Y 更亮、更贴参考图）
    'V': '#ffeaa8',     # 前片顶部浅黄高光
    # 前片主体用 y (#f2d488)，底部渐变压回 Y / o，外框用 o（暖色，不用 K 硬黑边）
    # --- Ledger（钱币：复用 Blog 铅笔那支琥珀 y/Y/o，补一深一浅两档做金属反光）---
    'Q': '#8a6520',     # 深铜：币厚侧面 / 币缘齿纹 / 压印字（比 o 再压暗一档）
    'j': '#fff2c0',     # 币面高光：左上反光点（比 y 更亮，只作 32px 专属细节）
    # --- 按钮内嵌图标（16 档工具栏字形，双色：N 深蓝描边 + b 蓝面）---
    'C': 'currentColor',  # 跟随宿主元素文字色（本组图标不用它，保留给将来的单色字形）
    # 本组取 'N' + 'b'（与对话气泡同一支蓝）：固定色，不随按钮文字变化。
    # 白面不可行——工具栏按钮启用态背景就是白色，白面会与底色融合成一色；
    # 固定色带来的三态缺口由 styles.css 的 filter 补（按下反白 / 禁用压灰）。
}

# ---------------------------------------------------------------- Platinum 调色板
# docs/platinum-ui/platinum.md「Icons」：纯黑描边、纯白高光、灰阶、米色 ramp、
# 文件夹蓝紫 ramp、一个强调色一个语义；图标自身不带投影。
# 用独立键名与 PAL 字典承载，不改上面已验收的 PALETTE。
PLATINUM = {
    '.': None,
    '0': '#000000',     # 描边：纯黑
    '1': '#444444',     # 深灰：次级线
    '2': '#777777',     # 中灰：可略过的字/线
    '3': '#888888',     # 中浅灰：关闭的控件（本组不用）
    '4': '#aaaaaa',     # 浅灰：暗面
    '5': '#cccccc',     # 浅灰：面
    '6': '#eeeeee',     # 近白：面
    '7': '#ffffff',     # 高光：纯白
    # 米色 ramp（金属/木/纸的壳）
    'b': '#55524b', 'B': '#6e6a61', 'c': '#8b867b', 'C': '#b7b2a7',
    'd': '#c8c3b8', 'D': '#dad5ca', 'e': '#edeae2',
    # 文件夹蓝紫 ramp
    'f': '#222244', 'F': '#444488', 'g': '#6666cc', 'G': '#9999ff',
    'h': '#ccccff', 'H': '#ececfd',
    # 单一语义强调色
    'v': '#7fd67f',     # VM screen green（保留）
    'p': '#1f9e33',     # 绿：运行/通过
    'r': '#cc3333',     # 红：警报/失败
    'y': '#ffcc00',     # 金黄：钱/提示
    'o': '#ff9900',     # 橙：文档强调
    'u': '#b36b00',     # 琥珀暗部（币缘/杆身暗面）
    'i': '#fff2c0',     # 琥珀高光
}

# to_svg / parse_svg_grid / 预览需要一份「当前调色板」映射。
# 默认仍指向旧 PALETTE；生成 Platinum 图标时由 switch_palette() 切换。
ACTIVE = PALETTE
ACTIVE_RGB = None  # 延迟构建


def switch_palette(which):
    """切换当前调色板：'legacy'（默认）或 'platinum'。"""
    global PALETTE, RGB, ACTIVE, ACTIVE_RGB
    if which == 'platinum':
        PALETTE = PLATINUM
    else:
        PALETTE = LEGACY_PALETTE
    ACTIVE = PALETTE
    _build_rgb()
    return PALETTE


LEGACY_PALETTE = dict(PALETTE)


def _build_rgb():
    """从当前 PALETTE 重建 RGB（预览用）。"""
    global RGB, ACTIVE_RGB
    rgb = {}
    for k, v in PALETTE.items():
        if v is None or v == 'currentColor':
            rgb[k] = (0, 0, 0, 255 if v == 'currentColor' else 0)
        else:
            rgb[k] = (int(v[1:3], 16), int(v[3:5], 16), int(v[5:7], 16), 255)
    RGB.clear()
    RGB.update(rgb)
    ACTIVE_RGB = rgb


# 换算成 RGB
RGB = {}
for _k, _v in PALETTE.items():
    if _v is None:
        RGB[_k] = (0, 0, 0, 0)
    elif _v == 'currentColor':
        RGB[_k] = (0, 0, 0, 255)   # 预览按黑色画；真实颜色由浏览器上下文决定
    else:
        RGB[_k] = (int(_v[1:3], 16), int(_v[3:5], 16), int(_v[5:7], 16), 255)


# ---------------------------------------------------------------- 网格工具
def blank():
    return [['.'] * W for _ in range(H)]


def fill(g, x, y, w, h, c):
    for j in range(y, y + h):
        if not (0 <= j < H):
            continue
        for i in range(x, x + w):
            if 0 <= i < W:
                g[j][i] = c


def hline(g, x, y, w, c):
    fill(g, x, y, w, 1, c)


def vline(g, x, y, h, c):
    fill(g, x, y, 1, h, c)


def roundbox(g, x, y, w, h, c, r=2):
    """填充圆角（切角）矩形。"""
    fill(g, x, y, w, h, c)
    for k in range(r):
        for i in range(r - k):
            for (yy, xx) in ((y + i, x + k - i), (y + i, x + w - 1 - k + i),
                             (y + h - 1 - i, x + k - i), (y + h - 1 - i, x + w - 1 - k + i)):
                if 0 <= yy < H and 0 <= xx < W:
                    g[yy][xx] = '.'


def blit(g, rows, x, y):
    for j, row in enumerate(rows):
        for i, c in enumerate(row):
            if 0 <= y + j < H and 0 <= x + i < W and c != '.':
                g[y + j][x + i] = c
    return g


# ---------------------------------------------------------------- 剪影工具
def sil_rect(sil, x0, y0, x1, y1):
    """把 [x0..x1] x [y0..y1]（闭区间）标进剪影。"""
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            if 0 <= x < W and 0 <= y < H:
                sil[y][x] = True


def bevel(g, sil, base, hi, lo):
    """按左上光源给剪影上色：顶/左 -> hi，底/右 -> lo，内部 -> base。"""
    for y in range(H):
        for x in range(W):
            if not sil[y][x]:
                continue
            up = y > 0 and sil[y - 1][x]
            down = y < H - 1 and sil[y + 1][x]
            left = x > 0 and sil[y][x - 1]
            if not up or not left:
                g[y][x] = hi
            elif not down or (x < W - 1 and not sil[y][x + 1]):
                g[y][x] = lo
            else:
                g[y][x] = base


def outline(g, sil, c):
    """给剪影描 1px 外框（4 邻域在剪影内即描）。"""
    for y in range(H):
        for x in range(W):
            if sil[y][x]:
                continue
            if ((y > 0 and sil[y - 1][x]) or (y < H - 1 and sil[y + 1][x]) or
                    (x > 0 and sil[y][x - 1]) or (x < W - 1 and sil[y][x + 1])):
                g[y][x] = c


def face(g, edge='C', fill='W', thickness=1, min_area=3, core=None):
    """双色上色：剪影（非 '.' 像素）外侧 thickness 圈刷 edge，更内部刷 fill。

    16 档工具栏图标走这条路：先按纯剪影画（全 'K'），再统一换成双色观感
    （icon-pipeline.md §1.2）。厚度用 4 邻域 BFS 距离变换算，因此最细处
    （1~2px 的臂、尖角）自然保持实心，不会出现 1px 白点把形状打碎。
    剪影里写 'X' 的像素强制保持描边色，用于「这里必须实心」的细部（如星腿）。

    core=(x0, y0, x1, y1) 只允许该闭区间内出面，用于把双色收进图形中央，
    避免尖角/横臂末端出现零碎小灰点；min_area 再把小块并回描边色。
    """
    sil = [[c != '.' for c in row] for row in g]
    force = [[c == 'X' for c in row] for row in g]
    dist = [[0] * W for _ in range(H)]
    frontier = []
    for y in range(H):
        for x in range(W):
            if sil[y][x] and any(not (0 <= i < W and 0 <= j < H) or not sil[j][i]
                                 for i, j in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                dist[y][x] = 1
                frontier.append((x, y))
    d = 1
    while d < thickness and frontier:
        nxt = []
        for (x, y) in frontier:
            for i, j in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= i < W and 0 <= j < H and sil[j][i] and dist[j][i] == 0:
                    dist[j][i] = d + 1
                    nxt.append((i, j))
        frontier = nxt
        d += 1
    for y in range(H):
        for x in range(W):
            if sil[y][x]:
                solid = force[y][x] or 1 <= dist[y][x] <= thickness
                if not solid and core and not (core[0] <= x <= core[2] and core[1] <= y <= core[3]):
                    solid = True
                g[y][x] = edge if solid else fill

    seen = [[False] * W for _ in range(H)]
    for y in range(H):
        for x in range(W):
            if g[y][x] != fill or seen[y][x]:
                continue
            blob, stack = [], [(x, y)]
            seen[y][x] = True
            while stack:
                cx, cy = stack.pop()
                blob.append((cx, cy))
                for i, j in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= i < W and 0 <= j < H and not seen[j][i] and g[j][i] == fill:
                        seen[j][i] = True
                        stack.append((i, j))
            if len(blob) < min_area:
                for (cx, cy) in blob:
                    g[cy][cx] = edge
    return g


# ---------------------------------------------------------------- Platinum 绘图原语
def psil(x0, y0, x1, y1):
    """32 档 Platinum 剪影（闭区间）。"""
    s = [[False] * W for _ in range(H)]
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            if 0 <= x < W and 0 <= y < H:
                s[y][x] = True
    return s


def pshade(g, sil, base, hi=None, lo=None, edge='0', hix=3, hiy=3):
    """Platinum 上色：纯黑外描边 + 左上高光 + 右下暗面 + 中间基色。

    与 bevel() 的区别：允许指定高光只落在左上角前 hix*hiy 个像素内，
    避免整条左边/上边都变成纯白（Platinum 图标的高光是角上的一小片）。
    """
    outline(g, sil, edge)
    for y in range(H):
        for x in range(W):
            if not sil[y][x]:
                continue
            up = y > 0 and sil[y - 1][x]
            down = y < H - 1 and sil[y + 1][x]
            left = x > 0 and sil[y][x - 1]
            right = x < W - 1 and sil[y][x + 1]
            if hi and x <= hix and y <= hiy and (not up or not left):
                g[y][x] = hi
            elif lo and (not down or not right):
                g[y][x] = lo
            else:
                g[y][x] = base


def pdark(g, x, y, w, h, c='4'):
    """在已有色块上压一条暗线（用于分隔两片同色形体）。"""
    fill(g, x, y, w, h, c)


# ---------------------------------------------------------------- Platinum 图标（32 档）
def build_p_chat():
    """Platinum 对话气泡：后蓝紫 + 前白，层叠两枚。"""
    g = blank()
    rear = psil(4, 5, 21, 18)
    sil_rect(rear, 6, 19, 8, 21)
    pshade(g, rear, 'g', hi='h', lo='F', hix=8, hiy=7)
    front = psil(10, 12, 27, 25)
    sil_rect(front, 20, 26, 22, 28)
    pshade(g, front, '6', hi='7', lo='4', hix=13, hiy=15)
    hline(g, 13, 16, 9, '2')
    hline(g, 13, 19, 6, '2')
    return g


def build_p_converter():
    """Platinum 转换：上下两条反向粗箭头（蓝紫 → / 琥珀 ←）。"""
    g = blank()
    upper = psil(3, 8, 21, 12)
    for yy in range(5, 16):
        d = min(abs(yy - 10), 5)
        sil_rect(upper, 21, yy, 21 + (5 - d), yy)
    pshade(g, upper, 'g', hi='h', lo='F', hix=9, hiy=10)
    lower = psil(11, 19, 29, 23)
    for yy in range(16, 27):
        d = min(abs(yy - 21), 5)
        sil_rect(lower, 11 - (5 - d), yy, 11, yy)
    pshade(g, lower, 'y', hi='i', lo='u', hix=12, hiy=19)
    return g


def build_p_editor():
    """Platinum 编辑器：白纸（左上折角）+ 斜压在右下的铅笔。"""
    g = blank()
    paper = psil(3, 2, 21, 26)
    for i in range(5):
        for j in range(5 - i):
            paper[2 + j][21 - i] = False
    pshade(g, paper, '7', hi='7', lo='5', hix=8, hiy=6)
    hline(g, 6, 8, 10, '2')
    hline(g, 6, 11, 11, '2')
    hline(g, 6, 14, 8, '2')
    # 铅笔斜置：从右上往左下，笔尖落在纸右下角外侧，不压到文本行
    pen = [[False] * W for _ in range(H)]
    for k in range(14):
        sil_rect(pen, 11 + k, 12 + k // 2, 15 + k, 15 + k // 2)
    pshade(g, pen, 'y', hi='i', lo='u', hix=13, hiy=14)
    fill(g, 25, 22, 4, 4, 'r')       # 橡皮（右上端）
    fill(g, 12, 27, 3, 2, '0')       # 笔尖
    return g


def build_p_files():
    """Platinum 文件夹：蓝紫 ramp，tab + 上窄下宽梯形主体。"""
    g = blank()
    tab = psil(3, 6, 14, 10)
    pshade(g, tab, 'g', hi='h', lo='F', hix=5, hiy=6)
    body = psil(2, 11, 29, 26)
    for y in range(11, 15):
        inset = 14 - y
        for x in range(2, 2 + inset):
            body[y][x] = False
        for x in range(29 - inset, 30):
            body[y][x] = False
    pshade(g, body, 'g', hi='h', lo='f', hix=8, hiy=12)
    hline(g, 3, 12, 24, 'H')
    return g


def build_p_ledger():
    """Platinum 账本：金币 ¥，琥珀 ramp + 纯黑描边 + 白高光。"""
    g = blank()
    disc = [[False] * W for _ in range(H)]
    cx, cy, r = 16, 16, 12
    for y in range(H):
        for x in range(W):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                disc[y][x] = True
    pshade(g, disc, 'y', hi='i', lo='u', hix=10, hiy=9)
    yen = 'u'
    vline(g, 16, 9, 15, yen)
    hline(g, 11, 12, 10, yen)
    hline(g, 11, 15, 10, yen)
    for i in range(4):
        g[8 + i][12 + i] = yen
        g[8 + i][20 - i] = yen
    return g


def build_p_watchdog():
    """Platinum WatchDog OS：经典 Mac 机器（米色机身 + 屏幕绿色运行灯）。"""
    g = blank()
    case = psil(5, 4, 26, 24)
    pshade(g, case, 'd', hi='e', lo='B', hix=10, hiy=8)
    scr = psil(8, 7, 23, 18)
    pshade(g, scr, '1', hi='0', lo='0', hix=0, hiy=0)
    fill(g, 10, 10, 4, 4, 'p')
    fill(g, 11, 11, 2, 2, 'v')
    hline(g, 16, 11, 5, '5')
    hline(g, 16, 14, 4, '5')
    base = psil(9, 25, 22, 27)
    pshade(g, base, 'C', hi='e', lo='B', hix=11, hiy=25)
    return g


def build_p_printer():
    """Platinum 打印机：米色机身 + 出纸口 + 纸张 + 绿灯。"""
    g = blank()
    paper = psil(9, 3, 22, 9)
    pshade(g, paper, '7', hi='7', lo='5', hix=12, hiy=4)
    body = psil(4, 9, 27, 24)
    pshade(g, body, 'd', hi='e', lo='B', hix=9, hiy=10)
    fill(g, 7, 12, 18, 2, '1')
    hline(g, 7, 14, 18, '0')
    fill(g, 9, 17, 14, 5, '6')
    fill(g, 23, 20, 2, 2, 'p')
    return g


def build_p_logo():
    """WatchDog OS LOGO：正面狗头（垂耳 + 口鼻 + 绿眼），品牌用。"""
    g = blank()
    # 下垂尖耳：上宽下窄
    ear_l = psil(4, 5, 10, 14)
    ear_r = psil(21, 5, 27, 14)
    for k in range(5):
        sil_rect(ear_l, 7 + k // 2, 14 + k, 8 + k // 2, 14 + k)
        sil_rect(ear_r, 22 + k // 2, 14 + k, 23 + k // 2, 14 + k)
    pshade(g, ear_l, 'B', hi='d', lo='b', hix=6, hiy=6)
    pshade(g, ear_r, 'B', hi='d', lo='b', hix=22, hiy=6)
    # 头
    head = psil(7, 9, 24, 22)
    pshade(g, head, 'd', hi='e', lo='B', hix=11, hiy=11)
    # 口鼻（突出一块浅色）
    muzzle = psil(11, 19, 20, 25)
    pshade(g, muzzle, 'e', hi='7', lo='B', hix=12, hiy=20)
    # 眼
    fill(g, 10, 14, 3, 3, '0')
    fill(g, 11, 15, 2, 2, 'p')
    fill(g, 19, 14, 3, 3, '0')
    fill(g, 20, 15, 2, 2, 'p')
    # 鼻 + 嘴
    fill(g, 14, 20, 4, 3, '0')
    hline(g, 15, 24, 2, '0')
    return g


def build_p_terminal():
    """Platinum 终端：Mac OS 9 窗口 + 条纹标题栏 + 深色屏幕 + 白色 > 与绿色光标。"""
    g = blank()
    # 机身：米色 ramp，纯黑描边，左上白高光、右下暗面
    case = psil(2, 3, 29, 28)
    pshade(g, case, 'd', hi='7', lo='B', hix=6, hiy=5)
    # 标题栏 y3..8：白顶线 + 两条灰条纹 + 左侧三个小窗盒
    fill(g, 3, 3, 26, 1, '7')
    fill(g, 3, 4, 26, 4, '6')
    hline(g, 3, 6, 26, '4')
    hline(g, 3, 8, 26, '4')
    for bx in (4, 8, 12):
        fill(g, bx, 4, 3, 3, '0')
        fill(g, bx + 1, 5, 1, 1, '7')
    # 屏幕凹井 x4..27 y10..25：黑框 + 上/左暗、下/亮两 L + 深灰屏面
    fill(g, 4, 10, 24, 16, '0')
    fill(g, 5, 11, 22, 14, '1')
    hline(g, 5, 11, 22, '0')
    vline(g, 5, 11, 14, '0')
    hline(g, 5, 24, 22, '5')
    vline(g, 26, 11, 14, '5')
    # 白色 '>' 提示符 6x7 @ (7,13)（2px 笔画，缩到 16px 仍成形）与绿色块光标
    blit(g, ['77....', '.77...', '..77..', '...77.', '..77..', '.77...', '77....'], 7, 13)
    fill(g, 13, 13, 3, 7, 'p')
    # 两行淡输出：16px 下仍读成终端
    hline(g, 7, 21, 12, '5')
    hline(g, 7, 23, 7, '5')
    return g


def build_p_shortcuts():
    """Platinum 快捷指令：白卡 + 脚本行 + 绿色命令提示符 + 绿色运行三角。"""
    g = blank()
    # 快捷卡：白面 + 纯黑描边 + 左上白高光 + 右下暗面（与 terminal 的窗口壳同源观感）
    card = psil(4, 4, 27, 27)
    pshade(g, card, '7', hi='7', lo='5', hix=8, hiy=6)
    # 两行脚本 + 一行输出：2px 高的灰线让白卡读成「脚本卡」，而不是空白方块
    hline(g, 8, 8, 15, '2')
    hline(g, 8, 11, 13, '2')
    hline(g, 8, 24, 15, '2')
    # 绿色 `>` 命令提示符：2px 笔画，16px 缩略仍成形
    blit(g, [
        'pp....',
        '.pp...',
        '..pp..',
        '...pp.',
        '..pp..',
        '.pp...',
        'pp....',
    ], 8, 15)
    # 绿色运行三角：指向右，与 `>` 对角呼应「选中即运行」
    blit(g, [
        'p.......',
        'pp......',
        'ppp.....',
        'pppp....',
        'ppp.....',
        'pp......',
        'p.......',
    ], 18, 15)
    return g


PLATINUM_BUILDS = [
    (build_p_chat, 'chat'),
    (build_p_converter, 'converter'),
    (build_p_editor, 'editor'),
    (build_p_files, 'files'),
    (build_p_ledger, 'ledger'),
    (build_p_watchdog, 'watchdog'),
    (build_p_printer, 'printer'),
    (build_p_terminal, 'terminal'),
    (build_p_shortcuts, 'shortcuts'),
    (build_p_logo, 'watchdog-logo'),
]


# ---------------------------------------------------------------- 图形
def build_terminal():
    """Mac OS 9 终端窗口：条纹标题栏 + 深色屏幕 + '>' 提示符与光标。"""
    g = blank()

    # 窗口外框 x2..x29 / y2..y29
    fill(g, 2, 2, 28, 28, 'L')
    hline(g, 2, 2, 28, 'K')
    hline(g, 2, 29, 28, 'K')
    vline(g, 2, 2, 28, 'K')
    vline(g, 29, 2, 28, 'K')

    # 标题栏 y3..y8：顶高光 -> 基色(+短横) -> 条纹 -> 基色 -> 底暗边
    fill(g, 3, 3, 26, 6, 'L')
    fill(g, 3, 3, 26, 1, 'W')
    fill(g, 3, 5, 26, 1, 'M')
    fill(g, 3, 8, 26, 1, 'D')
    fill(g, 13, 4, 5, 1, 'M')          # 标题居中短横

    # 内容区：右侧与底部压暗边（光源左上）
    fill(g, 3, 9, 26, 19, 'L')
    fill(g, 28, 9, 1, 19, 'M')
    fill(g, 3, 27, 26, 1, 'M')
    fill(g, 3, 28, 26, 1, 'D')
    fill(g, 28, 26, 1, 2, 'D')

    # 屏幕 x4..x27 / y10..y25
    fill(g, 4, 10, 24, 16, 'B')
    hline(g, 4, 10, 24, 'S')
    hline(g, 4, 25, 24, 'S')
    vline(g, 4, 10, 16, 'S')
    vline(g, 27, 10, 16, 'S')

    # 提示符 '>' 5x7 @ (7,13)
    blit(g, ['T....',
             '.T...',
             '..T..',
             '...T.',
             '..T..',
             '.T...',
             'T....'], 7, 13)
    # 光标 4x1
    fill(g, 13, 18, 4, 1, 'T')
    return g


def build_chat():
    """双气泡对话：后蓝气泡 + 前白气泡（带尾）。"""
    g = blank()

    # 后气泡（蓝）x2..x19 / y3..y16
    roundbox(g, 2, 3, 18, 14, 'N', r=1)
    fill(g, 3, 4, 16, 12, 'b')
    fill(g, 4, 4, 14, 1, 'h')          # 顶高光
    fill(g, 4, 15, 14, 1, 'm')         # 底暗部
    fill(g, 6, 8, 9, 1, 'W')           # 白文本线
    fill(g, 6, 11, 6, 1, 'W')

    # 前气泡（白）x11..x29 / y13..y26
    roundbox(g, 11, 13, 19, 14, 'O', r=1)
    fill(g, 12, 14, 17, 12, 'w')
    fill(g, 13, 14, 15, 1, 'W')        # 顶高光
    fill(g, 13, 25, 15, 1, 'd')        # 底暗部
    fill(g, 15, 18, 10, 1, 'g')        # 灰文本线
    fill(g, 15, 21, 6, 1, 'g')

    # 气泡尾（指向左下）
    fill(g, 11, 27, 1, 1, 'O')
    fill(g, 12, 27, 3, 1, 'w')
    fill(g, 12, 28, 2, 1, 'w')
    return g


def build_docker():
    """Docker：蓝鲸驮三只白色集装箱（对齐 Docker Logo 构图）。"""
    g = blank()

    # 鲸体剪影（头左尾右，尾鳍上扬）：y13..y22 为主体，y10..y17 右侧为尾鳍
    sil = [[False] * W for _ in range(H)]
    sil_rect(sil, 5, 13, 24, 13)      # 背（右上接尾柄）
    sil_rect(sil, 4, 14, 23, 14)
    sil_rect(sil, 4, 15, 23, 15)
    sil_rect(sil, 3, 16, 23, 16)      # 头部前缘最左
    sil_rect(sil, 3, 17, 23, 17)
    sil_rect(sil, 3, 18, 22, 18)
    sil_rect(sil, 3, 19, 22, 19)
    sil_rect(sil, 4, 20, 21, 20)
    sil_rect(sil, 5, 21, 20, 21)
    sil_rect(sil, 7, 22, 18, 22)      # 腹部底线
    sil_rect(sil, 23, 10, 26, 10)     # 上尾鳍
    sil_rect(sil, 22, 11, 26, 12)
    sil_rect(sil, 22, 15, 26, 15)     # 下尾鳍
    sil_rect(sil, 22, 16, 25, 16)
    sil_rect(sil, 23, 17, 25, 17)

    # 立体色（顶/左 h，底/右 m，内部 b）+ 深蓝外框 N
    bevel(g, sil, 'b', 'h', 'm')
    outline(g, sil, 'N')
    # 眼睛 1px（白）
    g[16][5] = 'T'

    # 三只集装箱 5x4 @ y9..y12：顶高光 W、中 w、底暗 d（盖在鲸背轮廓上）
    for x0 in (5, 11, 17):
        fill(g, x0, 9, 5, 1, 'W')
        fill(g, x0, 10, 5, 2, 'w')
        fill(g, x0, 12, 5, 1, 'd')
    return g


def build_blog():
    """Blog：Mac OS 9 窗口 + 白纸文本行 + 斜放铅笔（橡皮右上、尖左下）。

    与 terminal/runner 同构的窗口外框保证桌面观感统一；纸面承接灰色文本行，
    铅笔后画盖在纸面上——「写」即博客。铅笔 3px 宽、左上光源：每行
    高光 y / 基色 Y / 暗部 o，木杆 A/a，笔尖收为 2px K。
    """
    g = blank()

    # 窗口外框 x2..x29 / y2..y29（与 terminal/runner 同构，保持桌面观感统一）
    fill(g, 2, 2, 28, 28, 'L')
    hline(g, 2, 2, 28, 'K')
    hline(g, 2, 29, 28, 'K')
    vline(g, 2, 2, 28, 'K')
    vline(g, 29, 2, 28, 'K')

    # 标题栏 y3..y8：顶高光 -> 基色(+标题短横) -> 条纹 -> 底暗边
    fill(g, 3, 3, 26, 6, 'L')
    fill(g, 3, 3, 26, 1, 'W')
    fill(g, 3, 5, 26, 1, 'M')
    fill(g, 3, 8, 26, 1, 'D')
    fill(g, 13, 4, 5, 1, 'M')          # 标题居中短横

    # 内容区：右侧与底部压暗边（光源左上）
    fill(g, 3, 9, 26, 19, 'L')
    fill(g, 28, 9, 1, 19, 'M')
    fill(g, 3, 27, 26, 1, 'M')
    fill(g, 3, 28, 26, 1, 'D')
    fill(g, 28, 26, 1, 2, 'D')

    # 白纸 x4..x19 / y11..y23：底/右压暗边，纸面 W
    fill(g, 4, 11, 16, 13, 'W')
    fill(g, 4, 23, 16, 1, 'd')         # 纸底暗部
    fill(g, 19, 11, 1, 13, 'd')        # 纸右暗部

    # 纸面文本行（灰，递减宽度，像被截断的段落）
    hline(g, 6, 13, 12, 'g')
    hline(g, 6, 15, 11, 'g')
    hline(g, 6, 17, 12, 'g')
    hline(g, 6, 19, 8, 'g')
    hline(g, 6, 21, 6, 'g')

    # 铅笔（斜放，后画盖在纸面上）：橡皮在右上、尖在左下
    fill(g, 24, 11, 3, 1, 'e')         # 橡皮（顶行压亮，左上光源）
    fill(g, 24, 12, 3, 1, 'E')
    for x, y in ((23, 13), (22, 14), (21, 15), (20, 16), (19, 17), (18, 18)):
        g[y][x] = 'y'                  # 杆身高光（左上光源）
        g[y][x + 1] = 'Y'
        g[y][x + 2] = 'o'              # 杆身暗部
    for x, y in ((17, 19), (16, 20)):  # 木杆
        g[y][x] = 'A'
        g[y][x + 1] = 'A'
        g[y][x + 2] = 'a'
    fill(g, 16, 21, 2, 1, 'K')         # 笔尖（收尖）
    fill(g, 15, 22, 2, 1, 'K')
    return g


def build_audit():
    """Audit Log：Mac OS 9 窗口 + 日志纸（绿/红行首标记 = 登录成功/失败）+ 放大镜（审查与分析）。

    与 terminal / runner / blog 同构的窗口外框保证桌面观感统一；纸面承接记录行，
    放大镜后画并压在纸面右下角——「把日志逐条看清」即审查。行首 2px 彩色标记是
    本图标相对 blog（纸 + 铅笔）的语义区分点：审计关心的是每条记录的**结果**。
    """
    g = blank()

    # 窗口外框 x2..x29 / y2..y29（与 terminal/runner/blog 同构）
    fill(g, 2, 2, 28, 28, 'L')
    hline(g, 2, 2, 28, 'K')
    hline(g, 2, 29, 28, 'K')
    vline(g, 2, 2, 28, 'K')
    vline(g, 29, 2, 28, 'K')

    # 标题栏 y3..y8：顶高光 -> 基色(+标题短横) -> 条纹 -> 底暗边
    fill(g, 3, 3, 26, 6, 'L')
    fill(g, 3, 3, 26, 1, 'W')
    fill(g, 3, 5, 26, 1, 'M')
    fill(g, 3, 8, 26, 1, 'D')
    fill(g, 13, 4, 5, 1, 'M')          # 标题居中短横

    # 内容区：右侧与底部压暗边（光源左上）
    fill(g, 3, 9, 26, 19, 'L')
    fill(g, 28, 9, 1, 19, 'M')
    fill(g, 3, 27, 26, 1, 'M')
    fill(g, 3, 28, 26, 1, 'D')
    fill(g, 28, 26, 1, 2, 'D')

    # 日志纸 x4..x16 / y11..y26：底/右压暗边，纸面 W
    fill(g, 4, 11, 13, 16, 'W')
    fill(g, 4, 26, 13, 1, 'd')         # 纸底暗部
    fill(g, 16, 11, 1, 16, 'd')        # 纸右暗部

    # 记录行：行首 2px 结果标记（P 成功 / r 失败）+ 灰文本线（宽度递减，像被截断）
    for y, dot, w in ((13, 'P', 7), (16, 'r', 6), (19, 'P', 7), (22, 'r', 5), (25, 'P', 6)):
        fill(g, 5, y, 2, 1, dot)
        hline(g, 8, y, w, 'g')

    # 放大镜：镜片 9x9（外圈 K + 玻璃 h + 左上 W 高光），压在纸面右下角
    cx, cy = 20.5, 17.5   # 镜片中心（以像素中心计）
    for y in range(12, 24):
        for x in range(15, 27):
            d = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) ** 0.5
            if d <= 3.2:
                g[y][x] = 'h'          # 玻璃
            elif d <= 4.4:
                g[y][x] = 'K'          # 镜圈
    g[15][18] = 'W'                    # 高光（左上光源）
    g[16][18] = 'W'
    g[15][19] = 'W'

    # 镜柄：45° 向右下，2px 宽（外 K 内 M，保持立体感）
    for i in range(4):
        x, y = 24 + i, 21 + i
        g[y][x] = 'K'
        g[y][x + 1] = 'M'
    return g


def window_chrome():
    """返回一张画好 Mac OS 9 同构窗口外框的空白网格：黑边 + 条纹标题栏 + 内容区。

    terminal / runner / blog / audit / disk / converter / files 共用的那套底色。
    抽出来给 Files 重设计复用；既有 build_* 保持原样，不改动已验收的像素。
    """
    g = blank()
    fill(g, 2, 2, 28, 28, 'L')
    hline(g, 2, 2, 28, 'K')
    hline(g, 2, 29, 28, 'K')
    vline(g, 2, 2, 28, 'K')
    vline(g, 29, 2, 28, 'K')
    fill(g, 3, 3, 26, 6, 'L')
    fill(g, 3, 3, 26, 1, 'W')
    fill(g, 3, 5, 26, 1, 'M')
    fill(g, 3, 8, 26, 1, 'D')
    fill(g, 13, 4, 5, 1, 'M')
    fill(g, 3, 9, 26, 19, 'L')
    fill(g, 28, 9, 1, 19, 'M')
    fill(g, 3, 27, 26, 1, 'M')
    fill(g, 3, 28, 26, 1, 'D')
    fill(g, 28, 26, 1, 2, 'D')
    return g


def build_runner():
    """Runner（脚本任务）：窗口 + 绿色圆形播放徽章 + 任务日志行 + 底部进度条。

    旧版是灰窗口里一个裸绿三角 + 两条灰线，缩略后像一个孤零零的箭头。新版给
    播放键套上立体圆徽章（G 外圈 / P 面 / p 左上高光 / K 描边），右侧三条日志行
    与底部绿进度条一起交代「任务正在跑、有输出、有进度」。全部横条 2px 高。
    """
    g = window_chrome()

    # 圆形徽章，圆心 (10.5, 16.5)
    cx, cy = 10.5, 16.5
    for y in range(10, 23):
        for x in range(4, 17):
            d = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) ** 0.5
            if d <= 5.8:
                g[y][x] = 'G' if d > 4.7 else ('p' if (x < cx and y < cy) else 'P')
            elif d <= 6.7:
                g[y][x] = 'K'

    # 白色播放三角：纯色实心、加大到 6x7。bevel 的明暗分块会在 2×2 降采样后
    # 把三角打成十字形，这里宁可少一层立体感也要保住 16px 的「▶」。
    for i, w in enumerate((2, 3, 4, 5, 6, 5, 4, 3, 2)):
        hline(g, 8, 12 + i, w, 'W')

    # 任务日志行（长度递减）
    fill(g, 18, 12, 9, 2, 'g')
    fill(g, 18, 16, 7, 2, 'g')
    fill(g, 18, 20, 5, 2, 'g')
    # 进度条：M 轨道 + P 已执行
    fill(g, 5, 23, 22, 2, 'M')
    fill(g, 5, 23, 13, 2, 'P')
    return g


def build_watchdog_v2():
    """【上一轮，保留作设计稿对照 / 回滚】WatchDog OS：窗口 + 实时曲线 + 三色灯。

    原来同样用 classicy 内置图标（systemProfiler）。作为产品主应用改自绘：内容区
    是一条 2px 粗的阶梯折线（CPU / 流量实时曲线，p 上沿高光），底下三颗状态灯
    （P 绿 / Y 琥珀 / r 红 = CPU / 内存 / 温度）。点状仪表网格是 32px 专属细节，
    1px 散点在 2×2 多数票降采样后会被 L 底吃掉，不会污染 16px 观感。
    登录页品牌图标也复用本图标，桌面与登录页保持一致。
    """
    g = window_chrome()

    # 仪表网格（点状虚线，仅大尺寸可见）
    for y in (13, 18, 23):
        for x in range(5, 27, 3):
            g[y][x] = 'M'

    # 实时曲线：水平段 2px 粗 + 竖直连接段，p 为上沿高光
    segs = [(5, 9, 20), (9, 13, 16), (13, 16, 18),
            (16, 19, 11), (19, 23, 17), (23, 26, 14)]
    for (x0, x1, y) in segs:
        fill(g, x0, y, x1 - x0 + 1, 2, 'P')
        hline(g, x0, y, x1 - x0 + 1, 'p')
    for i in range(len(segs) - 1):
        x = segs[i][1]
        y0, y1 = segs[i][2], segs[i + 1][2]
        lo, hi = min(y0, y1), max(y0, y1)
        fill(g, x, lo, 2, hi - lo + 2, 'P')
        vline(g, x, lo, hi - lo + 2, 'p')

    # 三色状态灯
    fill(g, 5, 24, 3, 2, 'P')
    fill(g, 9, 24, 3, 2, 'Y')
    fill(g, 13, 24, 3, 2, 'r')
    return g


def build_watchdog():
    """WatchDog OS：独立 8 齿钢灰齿轮 + 中心绿运行灯（主应用 / 品牌 logo）。

    本轮「齿轮风格」：系统引擎的具象符号。刻意不套窗口外框 —— 齿轮要占满画布
    才撑得住 16px 缩略与登录页的小尺寸 logo，chat / docker 已有独立主体先例。
    齿 = 半径 10 的圆盘 + 8 根沿 45° 方向伸到半径 13、宽 5px 的方头齿；不用
    正弦波形，像素画里方齿才立得住。bevel 给左上 W 高光 / 右下 M 暗部，outline
    补 1px K 外框；中心深色轴孔里一颗 2x2 P 绿点 = 看门狗正在运行。
    """
    g = blank()
    cx = cy = 15.5
    gear = [[False] * W for _ in range(H)]
    for y in range(H):
        for x in range(W):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            r = math.hypot(dx, dy)
            if r <= 10.0:
                gear[y][x] = True
                continue
            for k in range(8):
                a = k * math.pi / 4
                ca, sa = math.cos(a), math.sin(a)
                p = dx * ca + dy * sa
                q = -dx * sa + dy * ca
                if 9.0 <= p <= 13.0 and abs(q) <= 2.4:
                    gear[y][x] = True
                    break
    bevel(g, gear, 'L', 'W', 'M')
    outline(g, gear, 'K')

    # 中心运行灯：整颗绿盘 P + 深色轴座 D。2x2 小绿点会在 2×2 降采样里被
    # 深色孔吃掉，改成直径 5px 的绿盘后 16px 仍是明显的绿心。
    for y in range(H):
        for x in range(W):
            if not gear[y][x]:
                continue
            r = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if r <= 2.6:
                g[y][x] = 'P'
            elif r <= 3.6:
                g[y][x] = 'D'
    g[14][14] = 'p'                    # 左上高光（32px 细节）
    g[14][15] = 'p'
    return g


def build_editor_v3():
    """【上一版，保留作设计稿对照 / 回滚】Editor：窗口 + 合上的琥珀笔记本封面。

    「笔记本封面风格」：一本合上的皮面本子正视，不画打开的内页（那是 Blog 的白纸）。
    书脊（左深棕 + 一道亮棱）、弹性绑带（右深色竖条）、两道压印标题线、底沿垂出的
    红书签带，四处细节凑出 Moleskine 质感；暖琥珀封面在满桌蓝灰图标里也独一份。
    压印线与书签带均 ≥2px，16px 缩略不会消失。
    """
    g = window_chrome()

    # 封面 x6..25 / y9..23：K 外框 + 琥珀皮面（左上 y 高光、右下 o 暗部）
    fill(g, 6, 9, 20, 15, 'K')
    fill(g, 7, 10, 18, 13, 'Y')
    hline(g, 7, 10, 18, 'y')
    hline(g, 7, 22, 18, 'o')
    vline(g, 24, 10, 13, 'o')

    # 书脊 x7..9（深棕 a/o）+ 右侧一道亮棱 x10
    fill(g, 7, 10, 3, 13, 'a')
    vline(g, 7, 10, 13, 'o')
    vline(g, 10, 10, 13, 'y')

    # 弹性绑带 x21..22 + 底部小扣
    fill(g, 21, 10, 2, 13, 'K')
    fill(g, 21, 20, 2, 2, 'D')

    # 封面压印标题（两条 2px 暗线，不写文字）
    fill(g, 13, 14, 7, 2, 'o')
    fill(g, 13, 18, 5, 2, 'o')

    # 书签带从封面底沿垂出（红 r + 末端暗红 E）
    fill(g, 17, 24, 3, 3, 'r')
    hline(g, 17, 26, 3, 'E')
    return g


def build_disk_windowed():
    """【上一版，保留作设计稿对照 / 回滚】Disks：窗口 + 大圆形存储盘。

    「存储盘风格」= 一眼看得出是「盘」：占满内容区的大圆盘，外圈一圈 P 绿 / M 灰
    容量弧（绿弧约 65% 已用，呼应 DiskPanel 的挂载点使用率），中心 S 深色主轴 +
    W 高光。盘面按左上 W / 右下 M 做金属反光；比上一轮三条横带更像存储介质，
    也不会和 audit 的放大镜（蓝玻璃圆 + 斜柄）撞。
    """
    g = window_chrome()
    cx, cy, R = 15.5, 17.5, 8.5
    for y in range(9, 27):
        for x in range(3, 29):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            r = math.hypot(dx, dy)
            if r > R:
                continue
            if r > R - 1:
                g[y][x] = 'K'                     # 盘缘外框
                continue
            if r >= 6.0:                         # 环形容量弧
                ang = math.atan2(dx, -dy)
                if ang < 0:
                    ang += 2 * math.pi
                g[y][x] = 'P' if ang <= 2 * math.pi * 0.65 else 'M'
                continue
            # 金属反光：左上亮、右下暗；高光收窄，否则浅色底上像圆盘缺了一角
            s = dx + dy
            g[y][x] = 'W' if s < -6 else ('M' if s > 5 else 'L')

    # 中心主轴（S 深色 + D 环）+ 2x2 高光
    for y in range(9, 27):
        for x in range(3, 29):
            r = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if r <= 2.3:
                g[y][x] = 'S'
            elif r <= 3.2:
                g[y][x] = 'D'
    fill(g, 14, 16, 2, 2, 'W')
    return g


def build_disk():
    """Disks：去掉窗口外框，独立盒式磁带 —— 黑壳 + 两个绿色磁带卷（满 / 空）。

    用户要求「去掉外容器，只留内部磁带当整体图标，放大后补上缺失的细节」，
    并指定：磁带卷沿用现有绿色、外壳用黑色、不做立体感（纯正视）、细节全要。
    于是不再画 Mac OS 9 窗口（chat / docker / watchdog / converter / editor /
    files 都是独立主体），盒带从内容区里 17px 的黑色小圆放大成 28×18 的整块外壳
    （x2..29 / y7..24，宽高比 1.56，对齐真实盒带 100.4×63.8mm 的 1.57），
    四周留 3 行透明边。结构自上而下：
      壳顶   y8 一条 D 高光＝塑料斜面；顶/底边各缩进 1px 做切角
      标签   x5..26 / y9..14：W 顶边 + L 贴纸面 + 两条 M 文字线（y11 / y13），
             四角切 1px 变成圆角贴纸
      窗口   x5..26 / y15..21：B 深色窗口，透出左右两个磁带卷
      卷盘   圆心 (10.5,18.5) / (21.5,18.5)、半径 3.4 ＝ 7×7 像素圆；左卷缠满
             （外圈 G 磁带边 + 内部 P）、右卷快空（只剩 1px P 磁带圈 + B 窗口底），
             中心 4px 轮毂 L（左上 1px W 高光）——「左满右空」沿用原图标的用量语义
      带基   两卷之间 y21 一条 8px P 跨接：真实盒带的磁带就是沿窗口底部穿过去的
      驱动   y22..23：左 / 中 / 右三个 2×2 B 孔（两个驱动孔 + 中间定位孔）
      螺丝   四角 2×2 D，压在外壳两侧 2px 的边条上
    黑壳 S(#282830) 与窗口/孔 B(#111116) 只差一档明度，二者在 16px 缩略后会并成
    一整块深色 —— 认形靠「浅色标签 + 两个绿圆」，2×2 多数票降采样不会花。纯正视、
    不画 3/4 侧视的厚度面，避免小尺寸多出一条糊边。
    """
    g = blank()

    # 外壳 x2..29 / y7..24：顶/底边缩进 1px 做切角
    fill(g, 3, 7, 26, 1, 'B')           # 顶边
    fill(g, 3, 24, 26, 1, 'B')          # 底边
    vline(g, 2, 8, 16, 'B')             # 左边
    vline(g, 29, 8, 16, 'B')            # 右边
    fill(g, 3, 8, 26, 16, 'S')          # 黑壳面
    fill(g, 3, 8, 26, 1, 'D')           # 壳顶高光

    # 标签贴纸 x5..26 / y9..14：白面 + 两条文字线，四角切 1px 做圆角
    fill(g, 5, 9, 22, 6, 'L')
    hline(g, 5, 9, 22, 'W')
    hline(g, 8, 11, 14, 'M')
    hline(g, 8, 13, 10, 'M')
    for lx, ly in ((5, 9), (26, 9), (5, 14), (26, 14)):
        g[ly][lx] = 'S'

    # 透明窗口 x5..26 / y15..21：深色底，随后被两个卷盘盖住
    fill(g, 5, 15, 22, 7, 'B')

    # 底部三个孔：左右驱动孔 + 中间定位孔
    for x0 in (8, 15, 21):
        fill(g, x0, 22, 2, 2, 'B')

    # 四角螺丝：压在外壳两侧 2px 边条上
    for sx, sy in ((3, 9), (27, 9), (3, 22), (27, 22)):
        fill(g, sx, sy, 2, 2, 'D')

    # 两个磁带卷：左满（G 边 + P 面）/ 右快空（1px P 圈 + B 窗口底）
    for cx, full in ((10.5, True), (21.5, False)):
        for y in range(15, 22):
            for x in range(5, 27):
                dx, dy = x + 0.5 - cx, y + 0.5 - 18.5
                d = math.hypot(dx, dy)
                if d > 3.4:                     # 7×7 圆外
                    continue
                if d <= 1.5 and dx <= 0 and dy <= 0:
                    g[y][x] = 'W' if dx < -0.5 and dy < -0.5 else 'L'   # 轮毂
                elif d > 2.4:
                    g[y][x] = 'G' if full else 'P'                      # 磁带外沿
                else:
                    g[y][x] = 'P' if full else 'B'                      # 卷内 / 窗口底

    # 两卷之间的磁带：沿窗口底部跨接（真实盒带的带基就从这个高度穿过去）
    hline(g, 12, 21, 8, 'P')
    return g


def build_converter_v4():
    """【上一版，保留作设计稿对照 / 回滚】Converter：带窗口外框的平行 ⇄ 双箭头。

    用户指定「交换箭头」：不再用字母标签，改为上排琥珀右向箭头、下排蓝色左向箭头，
    两条粗箭头首尾反向，一眼就是「互换」。各自尾部挂一个 4x4 格式块（左端浅蓝 h /
    右端浅绿 p，沿用上一版 HEIC / JPG 标签条的取色），把「两个格式对调」的意思补齐，
    而不只是抽象的刷新符号。

    两条箭头由同一个 7 行轮廓左右镜像生成：3px 窄柄 + 7px 高的三角头，柄与头的
    高度差必须够大，否则整枚箭头读作一根粗横条（第一版就踩了）。bevel 给左上
    高光 / 右下暗部。**刻意不用 outline**：outline 会把两条箭头之间那 2px 空隙
    也当成「剪影外且相邻有剪影」补上深色，⇄ 糊成一整块；只用 bevel 才保得住缝。
    两条各占 7 行（y10..16 / y19..25），16px 缩略仍是两条完整的彩色箭头带。
    """
    g = window_chrome()

    # 右向箭头的 7 行轮廓 (x0, x1)：3px 窄柄（y2..y4）+ 7px 高的三角头，
    # 尖在 x26 / 中心行。柄与头的高度差必须够大，否则整枚箭头读作一根粗横条。
    rows = [(19, 20), (19, 22), (5, 24), (5, 26),
            (5, 24), (19, 22), (19, 20)]

    def arrow(y0, mirrored, base, hi, lo):
        sil = [[False] * W for _ in range(H)]
        for i, (a, b) in enumerate(rows):
            if mirrored:
                a, b = 31 - b, 31 - a
            sil_rect(sil, a, y0 + i, b, y0 + i)
        bevel(g, sil, base, hi, lo)

    arrow(10, False, 'Y', 'y', 'o')     # 上：→ 琥珀（y10..16）
    arrow(19, True, 'b', 'h', 'm')      # 下：← 蓝（y19..25）

    # 两端格式块（4x4 深色框 + 2x2 亮面）：上箭头尾部 / 下箭头尾部
    fill(g, 5, 11, 4, 4, 'N')
    fill(g, 6, 12, 2, 2, 'h')
    fill(g, 23, 20, 4, 4, 'G')
    fill(g, 24, 21, 2, 2, 'p')
    return g


def build_converter():
    """Converter：无窗口外框，参考 Chat 双气泡构图 —— 两个大箭头前后叠放相互交换。

    用户要求「参考 Chat，去掉外边框，2 个大箭头相互交换」：不再画 Mac OS 9 窗口，
    主体直接落在透明底上（chat / docker / watchdog 齿轮已有先例）。构图照抄
    build_chat() 的前后关系 —— 后箭头偏左上、前箭头偏右下、错开叠压，前层用整圈
    描边把自己从后层上「切」出来，和 Chat 前白气泡压后蓝气泡是同一套手法。

    一枚箭头 14 行：6px 柄 + 14px 高的三角头，尖占 2 行。两条由同一轮廓
    水平镜像（x -> 31-x）+ 下移 8 行生成，所以一个朝右、一个朝左，头分别落在
    右上与左下，绕着中心互相交换。后箭头用 Chat 后气泡那支蓝（N/b/h/m），
    前箭头用琥珀（K/Y/y/o），亮暖色在前更醒目；柄上各两条 1px 文本线是
    32px 专属细节，呼应 Chat 气泡里的文字线。
    """
    g = blank()

    # 右向箭头的 14 行轮廓 (x0, x1)：柄 x2.. / 三角头 x18..24，尖在 x24
    rows = [
        (18, 18), (18, 19), (18, 20), (18, 21),
        (2, 22), (2, 23), (2, 24), (2, 24),
        (2, 23), (2, 22), (18, 21), (18, 20), (18, 19), (18, 18),
    ]

    def arrow(y0, mirrored, base, hi, lo, edge):
        sil = [[False] * W for _ in range(H)]
        for i, (a, b) in enumerate(rows):
            if mirrored:
                a, b = 31 - b, 31 - a
            sil_rect(sil, a, y0 + i, b, y0 + i)
        bevel(g, sil, base, hi, lo)
        outline(g, sil, edge)

    # 下移 8 行（不是 12）：两枚箭头重叠 6 行，才读作「前后叠压」而非上下排列
    arrow(5, False, 'b', 'h', 'm', 'N')     # 后：→ 蓝，左上（y5..18）
    arrow(13, True, 'Y', 'y', 'o', 'K')     # 前：← 琥珀，右下（y13..26）

    # 柄上的文本线（32px 专属细节，呼应 Chat 气泡里的文字线）
    hline(g, 5, 10, 9, 'W')
    hline(g, 5, 12, 6, 'W')
    hline(g, 17, 18, 9, 'o')
    hline(g, 17, 20, 6, 'o')
    return g


def build_editor():
    """Editor：白纸文稿 + 右上折角 + 灰色占位文本行（无外框，透明底）。

    第十一轮（用户给了参考图并明确「去掉图标中蓝色的部分，形式上参考图片的方式：
    文稿 + 占位文字」）：整页只留一张纸，等于把上一版的「后本深蓝 + 前本琥珀笔记本」
    两个主体一起砍掉，只保留「文稿」这一个语义。蓝、琥珀两色系一律不再出现 ——
    参考图里的浅蓝只是截图底色，不是图标内容。旧版保留为 build_editor_v3()。

    几何：纸面 x5..26 / y3..28（22×26，比例 0.85，接近参考图的竖版 A 系）；
    右上角切 5px 斜角，斜边是 5 个逐行右移 1px 的 K 像素（x22..26 / y4..8）；
    折角本体是斜边左下方的 L 三角（逐行 1..5px 宽），读作「折回纸面的一角」，
    与斜边一起构成参考图里那种「纸角翻起」的观感。

    文本行统一 1px 高、隔行一条，左起 x8、右止 x23，共 8 行；第 4、7、8 行短一截，
    像段落收尾而不是条形码。

    ⚠️ 文本行必须落在**奇数行**（y11/13/…/25）。preview() 的 16px 档是 2×2 多数票
    降采样，平票时取 2×2 里左上角那颗像素：行落在偶数 y 时，每个 2×2 块的上半行
    就是文本行，平票后判成 M —— 16px 下整张纸糊成一坨灰面（实测就是这个效果）。
    落在奇数 y 时上半行恒为白，平票判白，16px 只剩干净的空白纸 + 折角缺口。
    """
    g = blank()

    # 纸面：W 铺底（y4..8 让出折角所在的右缘，y9 起铺满）
    fill(g, 6, 4, 15, 5, 'W')
    fill(g, 6, 9, 20, 19, 'W')

    # 折角：斜边左下的 L 三角，逐行加宽 1px
    for i in range(5):
        hline(g, 21, 4 + i, i + 1, 'L')

    # 占位文本行（短行模拟段落收尾；奇数行，见 docstring 的 16px 降采样说明）
    for i, w in enumerate((16, 16, 16, 12, 16, 16, 14, 9)):
        hline(g, 8, 11 + i * 2, w, 'M')

    # 纸边 + 折角斜边：K 最后画，压在最上层
    hline(g, 5, 3, 17, 'K')            # 顶边 x5..21
    vline(g, 5, 4, 25, 'K')            # 左边 y4..28
    hline(g, 5, 28, 22, 'K')           # 底边 x5..26
    vline(g, 26, 9, 20, 'K')           # 右边 y9..28
    for i in range(5):
        fill(g, 22 + i, 4 + i, 1, 1, 'K')      # 斜边阶梯
    return g


def build_files_open_blue():
    """【上一版，保留作设计稿对照 / 回滚】Files：蓝色梯形前片的打开文件夹。

    用户要求「文件夹改成被打开的样子」：从一整块闭合蓝板拆成两层 ——
      后片：tab（x7..17 / y4..8）+ 立着的背板（x6..25 / y8..17），压暗成 m/N
            留在敞口阴影里；**刻意比前片窄一截**，两端在 y15..17 仍露出来，
            2×2 降采样后才留得住「上窄下宽」的打开形（等宽会糊成上下两个方块）；
      前片：从 y15 向下张开的梯形盖（上沿 x9..22 / 14px → 下沿 x2..29 / 28px，
            每 1~2 行左右各扩 1px），亮蓝 b + h 高光 / m 暗部，盖住后片下部。
    两层靠明度差 + 梯形斜边 + outline 勾出的敞口横线交代「打开」。不放白纸 ——
    第一轮在 26×19 的小内容区试过后片/白纸/前片三层，白纸把蓝块切成左右两块、
    16px 下只剩三条蓝横杠，这个坑不再踩。四周留 1~3px 透明边。
    """
    g = blank()

    # 后片（暗）：tab + 立着的背板。比前片窄，左右两端在 y15..17 仍露出来，
    # 才能读作「后面还有一块板」而不是上下平分的两半。
    back = [[False] * W for _ in range(H)]
    sil_rect(back, 7, 4, 17, 8)
    sil_rect(back, 6, 8, 25, 17)
    bevel(g, back, 'm', 'b', 'N')
    outline(g, back, 'N')

    # 前片（亮）：向前翻开的梯形，上沿 14px → 下沿 28px。后片刻意比前片窄一截，
    # 2×2 降采样后才留得住「上窄下宽」的打开形（等宽会糊成上下两个方块）。
    front = [[False] * W for _ in range(H)]
    rows = [(9, 22), (8, 23), (8, 23), (7, 24), (6, 25), (5, 26),
            (4, 27), (3, 28), (2, 29), (2, 29), (2, 29), (2, 29),
            (2, 29), (2, 29)]
    for i, (a, b) in enumerate(rows):
        sil_rect(front, a, 15 + i, b, 15 + i)
    bevel(g, front, 'b', 'h', 'm')
    outline(g, front, 'N')          # 顺带在 y14 勾出一条深色敞口线
    return g


def build_files():
    """Files：参考 macOS 经典打开文件夹 —— 小圆角 tab 在后 + 大圆角浅黄面板在前。

    用户给的参考图：橙黄小 tab 只露出上沿，前面是一整块大圆角浅黄渐变面板，
    两层之间一条亮敞口线，没有硬黑描边。按这个造型重做，与上一版「暗蓝后片 +
    亮蓝梯形前片」的透视画法完全不同：
      · 后片只画 tab（x2..16 / y3..13 的圆角块），下部被前片盖住，仅露 y3..7；
      · 前片是 x1..30 / y8..29 的大圆角面板，占约 80% 面积，顶部 W 高光带、
        中部 V 浅黄、底部 y→Y 渐变压深；外框用暖色 o 而非 K 硬黑边。
    配色随参考图改为暖黄（新增 J / V 两色），桌面语义从「蓝 = Files」变成
    「暖黄 = Files」；与 Editor 的琥珀笔记本靠形状区分（本版是纯色块 + 圆角，
    没有书脊 / 绑带 / 书签带）。
    """
    g = blank()

    # 后片 tab（橙黄，圆角；下部被前片盖住，只露顶部 5 行）
    roundbox(g, 2, 3, 15, 11, 'o', r=3)
    roundbox(g, 3, 4, 13, 9, 'J', r=2)
    hline(g, 6, 4, 7, 'y')

    # 前片：大圆角浅黄面板（参考图的主体）
    roundbox(g, 1, 8, 30, 22, 'o', r=3)
    roundbox(g, 2, 9, 28, 20, 'V', r=2)
    hline(g, 5, 9, 22, 'W')                 # 上沿亮高光 = 敞口线
    for yy, x0, w in ((24, 3, 26), (25, 3, 26), (26, 4, 24), (27, 5, 22)):
        hline(g, x0, yy, w, 'y')            # 底部渐变，逐行收窄呼应圆角
    hline(g, 6, 28, 20, 'Y')
    return g


# ---------------------------------------------------------------- Ledger（钱币，32 档）
# 账本应用的语义是「人民币 / 记账」，桌面上其它图标都不是圆形，一枚金币的剪影独一份。
# 但 32px 上的同心圆极易读成「瞳孔」（build_disk 的盘片就是这么被否决的），所以三案
# 一律避开「深色盘面 + 中心圆点」：A 用横跨币面的 ¥ 两道横杠、B 用横向层叠剪影、
# C 用中央方孔，都靠非圆形的中心特征破掉瞳孔感。配色复用 Blog 铅笔那支琥珀 y/Y/o，
# 只补 Q（深铜侧边 / 齿纹 / 压印）与 j（左上 metal 高光）两档，桌面暖色不跳。
def _coin_face(g, cx, cy, r, hole=False):
    """画一枚正面金币：后层深铜厚度 -> 前层币面 -> 齿纹外缘 -> 内凸缘 -> K 外框。

    返回前层剪影，供调用方继续在币面中心压字 / 开孔。左侧受光 j/y、右下 o 暗部，
    外缘 r-1.5 一圈按 16 等分做滚花齿纹（Q），是它在 16px 下仍读作「硬币」的关键。
    """
    # 后层：下移 2.5px 的深铜圆，只在底部露出一条弧 = 币厚
    for y in range(H):
        for x in range(W):
            if math.hypot(x + 0.5 - cx, y + 0.5 - (cy + 2.5)) <= r:
                g[y][x] = 'Q'

    sil = [[False] * W for _ in range(H)]
    for y in range(H):
        for x in range(W):
            if math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r:
                sil[y][x] = True

    for y in range(H):
        for x in range(W):
            if not sil[y][x]:
                continue
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            d, s = math.hypot(dx, dy), dx + dy
            if d > r - 1.5:                       # 外缘 2px：暗铜 + 16 齿滚花
                # 试过把齿改成亮 y：32px 上碎成一片闪点、16px 反而把描边衬得更跳，
                # 已否决。暗齿与 o 环同色系，读作连续的滚花币缘，是最终版。
                g[y][x] = 'Q' if abs(math.sin(math.atan2(dy, dx) * 8)) > 0.90 else 'o'
            elif d > r - 2.6:                     # 内凸缘 1px：亮黄
                g[y][x] = 'y'
            elif s < -8:                          # 左上 metal 高光（刻意收窄，避免浅色桌面上过曝成缺角）
                g[y][x] = 'j'
            elif s < -4:
                g[y][x] = 'y'
            elif s > 4:                           # 右下背光
                g[y][x] = 'o'
            else:
                g[y][x] = 'Y'
    outline(g, sil, 'K')                          # 顺带把前 / 后层「切」开
    # 像素圆的顶点只会落在一颗像素上，outline 会在它正上方留一颗四周无同伴的 K，
    # 远看像币顶长了根小天线。把这种孤立描边点清掉（连续的环不受影响）。
    for y in range(1, H - 1):
        for x in range(1, W - 1):
            if g[y][x] == 'K' and all(g[y + dy][x + dx] != 'K'
                                      for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1))):
                g[y][x] = '.'
    return sil


def build_ledger():
    """Ledger（推荐 · 金币 ¥）：带厚度的正面金币，币面压印人民币符号。

    中心 ¥ 用 8x10 像素网格手写（禁用 <text>/<font>，见 7.4），从偶数坐标 (12,10)
    起，中心正好落在币心 (15.5, 14.5)。两道横杠是刻意加粗的：它们把中心从「圆点」
    变成「字」，是避开瞳孔读感的第一道保险；16px 缩略后仍留有 2~3px 横向笔画。
    """
    g = blank()
    _coin_face(g, 15.5, 14.5, 12.0)

    yen = [
        '##....##',
        '.##..##.',
        '..####..',
        '...##...',
        '...##...',
        '.######.',
        '...##...',
        '.######.',
        '...##...',
        '...##...',
    ]
    blit(g, [row.replace('#', 'Q') for row in yen], 12, 10)
    return g


def build_clock():
    """Clock：白面圆表盘 + 10:10 黑指针 + 红色秒针（精确到秒的语义符号）。

    与 Ledger 金币同为圆形，但靠「白面 + 放射状指针 + 红色秒针」破掉瞳孔读感；
    指针与整点刻度都做成 >=2px，2x2 降采样到 16px 仍能读出「钟」。
    """
    g = blank()
    cx, cy = 15.5, 15.5

    def pt(r, deg):
        a = math.radians(deg)
        # 像素 (x,y) 的中心是 (x+0.5,y+0.5)，故索引 = 坐标 - 0.5 = 15 + r*cos
        return (int(round(15 + r * math.cos(a))), int(round(15 + r * math.sin(a))))

    def segment(x0, y0, x1, y1, width, color):
        """按点到线段距离画粗线（像素中心坐标），width 为半宽。"""
        ax, ay = x0 + 0.5, y0 + 0.5
        bx, by = x1 + 0.5, y1 + 0.5
        dx, dy = bx - ax, by - ay
        den = dx * dx + dy * dy
        for y in range(H):
            for x in range(W):
                px, py = x + 0.5, y + 0.5
                t = 0.0 if den == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den))
                d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
                if d <= width:
                    g[y][x] = color

    # 表壳：半径 12.5 的圆，左上高光 / 右下暗边 + K 外框
    shell = [[math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= 12.5 for x in range(W)] for y in range(H)]
    bevel(g, shell, 'M', 'L', 'D')
    outline(g, shell, 'K')
    # 清掉圆顶点上四周无同伴的孤立描边点（同 Ledger 的「天线」问题）
    for y in range(1, H - 1):
        for x in range(1, W - 1):
            if g[y][x] == 'K' and all(g[y + dy][x + dx] != 'K'
                                      for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1))):
                g[y][x] = '.'

    # 表盘：半径 9.5 的白面，右下微暗；外缘一圈 M 做内凸缘
    dial = [[math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= 9.5 for x in range(W)] for y in range(H)]
    for y in range(H):
        for x in range(W):
            if dial[y][x]:
                g[y][x] = 'd' if ((x + 0.5 - cx) + (y + 0.5 - cy) > 7) else 'W'
    outline(g, dial, 'M')

    # 12 个整点刻度：12/3/6/9 加粗成 2px（16px 缩略后仍可辨）
    for i in range(12):
        deg = i * 30 - 90
        x, y = pt(7.7, deg)
        if i % 3 == 0:
            fill(g, x, y, 2, 2, 'K')
        else:
            g[y][x] = 'K'

    # 指针：时针 10 点、分针 2 点（经典 10:10 构图），秒针指向 6 点（红色）
    hx, hy = pt(6.0, -150)
    mx, my = pt(8.6, -30)
    sx, sy = pt(9.0, 90)
    segment(15, 15, hx, hy, 1.3, 'B')
    segment(15, 15, mx, my, 1.1, 'B')
    # 秒针尾端反向一小截，强化「秒针」读感
    tx, ty = pt(2.2, -90)
    segment(tx, ty, sx, sy, 0.8, 'r')
    fill(g, 15, 15, 2, 2, 'B')
    return g


def build_ledger_stack():
    """Ledger 备选 · 一叠侧视金币：4 个扁椭圆自下而上叠压。

    不再用「矩形横条 + 滚花」拼侧壁 —— 前两版分别读成砖墙和抽屉把手。改成真实
    硬币堆的画法：每枚币本身就是一个 rx=11.5 / ry=3.6 的扁椭圆，从最下一枚开始
    逐枚向上画，后一枚的整圈 K 描边压在前一枚内部，自然形成下弯的弧形层界。
    4 枚圆心 y=22.5/18/13.5/9，间距 4.5px，每枚露出约 4px，2x2 降采样后仍是
    4 条完整弧带。语义偏「储蓄 / 账目累计」，与 A 的正面单币靠剪影区分。
    """
    g = blank()
    for cy in (22.5, 18.0, 13.5, 9.0):          # 自下而上
        sil = [[False] * W for _ in range(H)]
        for y in range(H):
            for x in range(W):
                if ((x + 0.5 - 15.5) / 11.5) ** 2 + ((y + 0.5 - cy) / 3.6) ** 2 <= 1.0:
                    sil[y][x] = True
        # 不用 bevel：它会把「左缘」也刷成高光，叠压后在左侧留下一串孤立浅色点。
        # 改成只按 y 做水平分层（顶 y / 中 Y / 底 o），层界靠 outline 的 K 弧线承担。
        for y in range(H):
            for x in range(W):
                if sil[y][x]:
                    dy = y + 0.5 - cy
                    g[y][x] = 'y' if dy < -1.6 else ('o' if dy > 1.6 else 'Y')
        outline(g, sil, 'K')
    # 最上一枚的顶面压印（32px 专属细节，2x2 降采样会并回币面）
    hline(g, 12, 9, 8, 'o')
    return g


def build_ledger_cash():
    """Ledger 备选 · 方孔钱：外圆内方，中式古钱剪影。

    中央 8x8 的方孔直接挖成透明（不是深色圆点），是三案里 16px 缩略最稳的一个：
    圆 + 中央方洞的剪影不会与任何桌面图标混淆。孔沿按左上 y 高光 / 右下 Q 暗边
    做冲压倒角，外圈沿用 _coin_face 的同一套齿纹与厚度，保证三案像同一套图标。
    """
    g = blank()
    _coin_face(g, 15.5, 14.5, 12.0)

    # 方孔：8x8 K 框 + 6x6 透明，中心 (15.5,15.5)
    fill(g, 12, 12, 8, 8, 'K')
    fill(g, 13, 13, 6, 6, '.')
    hline(g, 12, 12, 8, 'y')                     # 孔上沿 / 左沿受光
    vline(g, 12, 12, 8, 'y')
    hline(g, 12, 19, 8, 'Q')                     # 孔下沿 / 右沿背光
    vline(g, 19, 12, 8, 'Q')
    return g


# ---------------------------------------------------------------- 16 档：窗口操作按钮带内嵌图标
# 规格见 docs/icon-pipeline.md §1.2：16x16 网格 1:1 渲染（.sp-tb-icon）。
# 双色：'N'（#1b3d72 深蓝描边）+ 'b'（#4a86d8 蓝面）——沿用水泡图标的同一支蓝。
# 固定色（不走 currentColor），三态由 web/styles.css 的 filter 补：按下反白、禁用压灰。
# 三个字形统一光源（左上）、描边厚度与留白，视觉上是一套：Back 左向、Up 上向、Favorites 五角星。
def build_fm_back(edge='N', tone='b', thickness=1):
    """Back：左向箭头（尖三角 + 矩形柄），12x11，四周 ≥2px 透明边。

    三角形按 45° 张开（每列上下各扩 1px），尖在 x=2 / y=7，基边 x=7；
    柄 x=7..13 / y=5..9，高度取三角中段。剪影完成后交给 face() 上双色。
    """
    g = blank()
    for x in range(2, 8):
        for y in range(7 - (x - 2), 7 + (x - 2) + 1):
            g[y][x] = 'K'
    fill(g, 7, 5, 7, 5, 'K')
    # core 收在三角中段与柄内：尖端只留 1px 的角，出不了面
    return face(g, edge=edge, fill=tone, thickness=thickness, core=(5, 5, 13, 9))


def build_fm_up(edge='N', tone='b', thickness=1):
    """Up：上向箭头（尖三角 + 矩形柄），11x11，与 Back 同参数旋转 90°。"""
    g = blank()
    for y in range(2, 8):
        for x in range(7 - (y - 2), 7 + (y - 2) + 1):
            g[y][x] = 'K'
    fill(g, 5, 7, 5, 6, 'K')
    # core 收在三角中段与柄内：尖端只留 1px 的角，出不了面
    return face(g, edge=edge, fill=tone, thickness=thickness, core=(5, 4, 10, 11))


def build_fm_fav(edge='N', tone='b', thickness=1):
    """Favorites：五角星（12x11，上尖 + 双臂 + 张开的双腿）。"""
    g = blank()
    blit(g, [
        '.....KK.....',
        '....KKKK....',
        '....KKKK....',
        '...KKKKKK...',
        'KKKKKKKKKKKK',
        'KKKKKKKKKKKK',
        '.KKKKKKKKKK.',
        '..KKKKKKKK..',
        '..KKKKKKKK..',
        '..XXX..XXX..',
        '.XXX....XXX.',
        '.XX......XX.',
    ], 2, 2)
    return face(g, edge=edge, fill=tone, thickness=thickness, core=(4, 5, 11, 8))


def build_fm_zoom_in(edge='N', tone='b', thickness=1):
    """Zoom In：加号（横竖各 10x4，臂厚 4px），与 Zoom Out 同一支蓝/同一臂厚。

    尺寸一律取偶数（10x4）并让 bbox 落在 3..12（中心 7.5 = 画布中心）：奇数尺寸
    （11x5 从 2 起）中心落在 7，相对画布偏 0.5px，缩放条里两枚图标并排时看着不齐。
    臂厚 4 而非 5：face() 只把「与非剪影像素相邻」的外圈刷成描边色，4px 臂留 2px
    蓝芯；再细到 3px 只剩 1px 蓝芯，深蓝描边会占满整条臂，读作黑杠。
    """
    g = blank()
    fill(g, 3, 6, 10, 4, 'K')      # 横臂 x3..12 / y6..9
    fill(g, 6, 3, 4, 10, 'K')      # 竖臂 x6..9 / y3..12
    return face(g, edge=edge, fill=tone, thickness=thickness)


def build_fm_zoom_out(edge='N', tone='b', thickness=1):
    """Zoom Out：横杠（10x4），与 Zoom In 同尺寸同中心（7.5/7.5），只少一条竖臂。"""
    g = blank()
    fill(g, 3, 6, 10, 4, 'K')
    return face(g, edge=edge, fill=tone, thickness=thickness)


def build_fm_fit(edge='N', tone='b', thickness=1):
    """Fit to Window：窗口框（1px 环，12x12）+ 居中的蓝色画面（8x8，与框留 1px 透明缝）。

    16px 1:1 下「画面」必须够大才认得出：6x6 只剩 4x4 蓝芯，读作框里一个小点；
    放到 8x8 后蓝面 6x6，与框只隔 1px 亮缝，才看得出「画面贴着窗口内缘」。
    """
    g = blank()
    fill(g, 2, 2, 12, 1, 'K')      # 上框
    fill(g, 2, 13, 12, 1, 'K')     # 下框
    fill(g, 2, 2, 1, 12, 'K')      # 左框
    fill(g, 13, 2, 1, 12, 'K')     # 右框
    fill(g, 4, 4, 8, 8, 'K')       # 中央画面（x4..11 / y4..11，贴着框留 1px 缝）
    return face(g, edge=edge, fill=tone, thickness=thickness)


def build_fm_actual(edge='N', tone='b', thickness=1):
    """Actual Size：实心方块（10x10，中心 7.5/7.5），不加窗口框。

    与 Fit 图标成对：Fit 是「窗口框 + 缩进的小画面」（画面比窗口小），
    Actual 是「画面本身」——去掉框、整块铺满，表示按原始像素 1:1 显示。
    16px 下不塞任何内部细节，靠「有框 / 无框」区分，缩略后也不糊。
    """
    g = blank()
    fill(g, 3, 3, 10, 10, 'K')     # x3..12 / y3..12，四周各留 3px 透明边
    return face(g, edge=edge, fill=tone, thickness=thickness)


def build_home(edge='N', tone='b', thickness=1):
    """Home：小屋（斜屋顶 + 屋檐 + 屋身 + 门洞），14x13，四周 ≥1px 透明边。

    手机端「返回首页」悬浮键的图标（16 档 1:1）：屋顶压成三角、屋檐比屋身宽 2px
    形成投影感、门洞挖空（透明）作为唯一细节——16px 上再多细节就糊成一团。
    门洞两侧的屋身仍有 ≥4px 宽度，face() 的距离场不会把它切成零碎面点。
    """
    g = blank()
    blit(g, [
        '................',
        '.......KK.......',
        '......KKKK......',
        '.....KKKKKK.....',
        '....KKKKKKKK....',
        '...KKKKKKKKKK...',
        '..KKKKKKKKKKKK..',
        '.KKKKKKKKKKKKKK.',
        '..KKKKKKKKKKKK..',
        '..KKKKKKKKKKKK..',
        '..KKKKK..KKKKK..',
        '..KKKKK..KKKKK..',
        '..KKKKK..KKKKK..',
        '................',
    ], 0, 0)
    # core 只放屋身：屋顶每行都很薄，出面会碎；门洞把屋身分成左右两半，各自仍够宽
    return face(g, edge=edge, fill=tone, thickness=thickness, core=(3, 8, 12, 12))


# ---------------------------------------------------------------- 16 档：Editor 工具栏图标按钮
# 五枚图标与 fm-* 同一支蓝（'N' 深蓝描边 + 'b' 蓝面），网格 1:1 渲染到 .pt-editor-tool 的 16×16 img。
# 双色网格直接落盘（不走 face()，描边在网格里已画好），改图后重跑 `--editor-icons` 即可。
def _editor_tool_grid(rows):
    g = blank()
    blit(g, rows, 0, 0)
    return g


def build_ed_open():
    """Open…：打开的文件夹（蓝面 + 深蓝描边）。"""
    return _editor_tool_grid([
        '................',
        '..NNNNN.........',
        '.NbbbbbNN.......',
        '.NbbbbbbbbNNNNN.',
        '.NbbbbbbbbbbbN..',
        '.NbbbbbbbbbbbN..',
        '.NbbbbbbbbbbbN..',
        '.NbbbbbbbbbbbN..',
        '..NNNNNNNNNNNN..',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
    ])


def build_ed_save():
    """Save：软盘（外框 + 顶部标签 + 底部写保护口）。"""
    return _editor_tool_grid([
        '................',
        '..NNNNNNNNNN....',
        '.NbbbbbbbbbbN...',
        '.NbNNNNNNNNbN...',
        '.NbNbbbbbbNbN...',
        '.NbNbbbbbbNbN...',
        '.NbNNNNNNNNbN...',
        '.NbbbbbbbbbbN...',
        '.NbbbNNNNbbbN...',
        '.NbbbNNNNbbbN...',
        '.NbbbbbbbbbbN...',
        '..NNNNNNNNNN....',
        '................',
        '................',
        '................',
        '................',
    ])


def build_ed_undo():
    """Undo：左向弯箭头（箭头在左，柄向右）。"""
    return _editor_tool_grid([
        '................',
        '......NN........',
        '.....NbbN.......',
        '....NbbbbN......',
        'NNNNNbbbbNNNNNN.',
        'NNNNNbbbbNNNNNN.',
        '....NbbbbN......',
        '.....NbbN.......',
        '......NN........',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
    ])


def build_ed_redo():
    """Redo：右向弯箭头（Undo 的水平镜像）。"""
    return _editor_tool_grid([
        '................',
        '........NN......',
        '.......NbbN.....',
        '......NbbbbN....',
        '.NNNNNNbbbbNNNNN',
        '.NNNNNNbbbbNNNNN',
        '......NbbbbN....',
        '.......NbbN.....',
        '........NN......',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
    ])


def build_ed_find():
    """Find…：放大镜（圆镜片 + 斜柄）。"""
    return _editor_tool_grid([
        '................',
        '..NNNNNN........',
        '.NbbbbbbN.......',
        '.Nb....bN.......',
        '.Nb....bN.......',
        '.Nb....bN.......',
        '.NbbbbbbN.......',
        '..NNNNNN........',
        '.....NNN........',
        '......NNN.......',
        '.......NNN......',
        '........NNN.....',
        '................',
        '................',
        '................',
        '................',
    ])


EDITOR_TOOL_BUILDS = [
    (build_ed_open, 'ed-open'),
    (build_ed_save, 'ed-save'),
    (build_ed_undo, 'ed-undo'),
    (build_ed_redo, 'ed-redo'),
    (build_ed_find, 'ed-find'),
]


# ---------------------------------------------------------------- 16 档：系统菜单项图标
# Apple 菜单的 Sign Out：门框 + 向右伸出的箭头（离开会话）。与工具栏字形同一支蓝，
# 1:1 渲染到 Classicy 的 15px 菜单图标槽位（--menu-item-icon-size = controlSize × 1.25）。
def build_sign_out():
    """Sign Out：门框里向右伸出的箭头，读作「走出 / 登出」。"""
    return _editor_tool_grid([
        '................',
        '..NNNNN.........',
        '..NbbbN.........',
        '..NbbbN.........',
        '..NbbbN..NN.....',
        '..NbbbN..NbbN...',
        '..NbbbN..NbbbbN.',
        '..NbbbNbbbbbbbN.',
        '..NbbbNbbbbbbbN.',
        '..NbbbN..NbbbbN.',
        '..NbbbN..NbbN...',
        '..NbbbN..NN.....',
        '..NbbbN.........',
        '..NNNNN.........',
        '................',
        '................',
    ])


MENU_ITEM_BUILDS = [
    (build_sign_out, 'sign-out'),
]


# ---------------------------------------------------------------- SVG 输出
def merge_rects(g):
    """贪心最大同色矩形合并，返回 [(x, y, w, h, ch)]。"""
    used = [[False] * W for _ in range(H)]
    out = []
    for y in range(H):
        for x in range(W):
            c = g[y][x]
            if c == '.' or used[y][x]:
                continue
            w = 1
            while x + w < W and g[y][x + w] == c and not used[y][x + w]:
                w += 1
            h = 1
            while y + h < H and all(g[y + h][x + i] == c and not used[y + h][x + i]
                                    for i in range(w)):
                h += 1
            for j in range(h):
                for i in range(w):
                    used[y + j][x + i] = True
            out.append((x, y, w, h, c))
    return out


def to_svg(g, name):
    rects = merge_rects(g)
    by_color = {}
    for (x, y, w, h, c) in rects:
        by_color.setdefault(c, []).append((x, y, w, h))

    # 浅色先画、深色后画：让描边压在上层，相邻像素即便出现抗锯齿缝也不发灰。
    # verify() 已断言矩形互不重叠，故此顺序只影响接缝观感，不影响正确性。
    order = sorted(by_color, key=lambda c: -sum(RGB[c][i] for i in range(3)))

    parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" '
             'width="%d" height="%d" shape-rendering="crispEdges">' % (W, H, W, H)]
    for c in order:
        d = ''.join('M%d %dh%dv%dh-%dz' % (x, y, w, h, w) for (x, y, w, h) in by_color[c])
        parts.append('<path fill="%s" d="%s"/>' % (PALETTE[c], d))
    parts.append('</svg>')
    return '\n'.join(parts) + '\n', len(rects)


def parse_svg_grid(path):
    """解析已写出的 SVG 还原字符网格。只认本脚本生成的 `M x y h w v h h -w z` 语法。

    这是防回归的关键：to_svg() 里的矩形合并必须真正落进文件，
    预览也必须来自本函数而非内存中的 rects，否则「预览正常、文件残缺」会被掩盖。
    """
    svg = open(path, encoding='utf-8').read()
    rev = {v: k for k, v in PALETTE.items() if v}
    grid = [['.'] * W for _ in range(H)]
    for fill_hex, d in re.findall(r'<path fill="([^"]+)" d="([^"]+)"/>', svg):
        ch = rev.get(fill_hex)
        if ch is None:
            raise ValueError('未知颜色 %s' % fill_hex)
        for mx, my, mw, mh, _mw2 in re.findall(
                r'M(\d+) (\d+)h(\d+)v(\d+)h-(\d+)z', d):
            x, y, w, h = int(mx), int(my), int(mw), int(mh)
            for j in range(y, y + h):
                for i in range(x, x + w):
                    if 0 <= i < W and 0 <= j < H:
                        grid[j][i] = ch
    return grid


# ---------------------------------------------------------------- PNG 输出
def _chunk(tag, data):
    body = tag + data
    return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xffffffff)


def write_png(path, rgba, w, h):
    raw = b''.join(b'\x00' + bytes(v for px in row for v in px) for row in rgba)
    png = b'\x89PNG\r\n\x1a\n'
    png += _chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    png += _chunk(b'IDAT', zlib.compress(raw, 9))
    png += _chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def rasterize(rects):
    """从合并后的矩形（= SVG 的真实几何）还原 32x32 RGBA 缓冲。"""
    buf = [[(0, 0, 0, 0)] * W for _ in range(H)]
    for (x, y, w, h, c) in rects:
        for j in range(y, y + h):
            for i in range(x, x + w):
                buf[j][i] = RGB[c]
    return buf


def upscale(buf, scale, checker=True):
    """整数倍放大；checker=True 时用棋盘格铺底，便于观察透明区。"""
    h, w = len(buf), len(buf[0])
    out = []
    for y in range(h):
        row = []
        for x in range(w):
            r, g, b, a = buf[y][x]
            if a == 0 and checker:
                t = 0xC8 if ((x // 4) + (y // 4)) % 2 == 0 else 0xE8
                r = g = b = t
                a = 255
            row += [(r, g, b, a)] * scale
        for _ in range(scale):
            out.append(list(row))
    return out


def shrink(buf, f):
    """多数票降采样：模拟小尺寸档（16px）的实际观感。"""
    h, w = len(buf), len(buf[0])
    out = []
    for y in range(0, h, f):
        row = []
        for x in range(0, w, f):
            cnt = {}
            for dy in range(f):
                for dx in range(f):
                    c = buf[y + dy][x + dx]
                    cnt[c] = cnt.get(c, 0) + 1
            row.append(max(cnt, key=lambda c: (cnt[c], c[3])))
        out.append(row)
    return out


def preview(g, name):
    """预览一律从 SVG 几何光栅化，保证「预览所见 = SVG 所得」。"""
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    buf = rasterize(merge_rects(g))
    write_png(os.path.join(PREVIEW_DIR, '%s-8x.png' % name), upscale(buf, 8), W * 8, H * 8)
    if H >= 32:
        # 仅 32 档输出 16px 缩略观感（16 档本身就是工具栏目标尺寸，无需再缩）
        small = shrink(buf, 2)                     # 32 -> 16
        write_png(os.path.join(PREVIEW_DIR, '%s-16px-8x.png' % name),
                  upscale(small, 8), len(small[0]) * 8, len(small) * 8)


def verify(g, svg):
    """回读校验：design-spec 7.4 硬约束 + 矩形不重叠。"""
    problems = []
    if '<text' in svg or '<font' in svg:
        problems.append('SVG 含 <text>/<font>（7.4 禁止）')
    if 'viewBox="0 0 %d %d"' % (W, H) not in svg:
        problems.append('viewBox 非 0 0 %d %d' % (W, H))
    if 'shape-rendering="crispEdges"' not in svg:
        problems.append('缺 shape-rendering=crispEdges（缩放会糊）')
    covered = set()
    for (x, y, w, h, c) in merge_rects(g):
        for j in range(y, y + h):
            for i in range(x, x + w):
                if (i, j) in covered:
                    problems.append('矩形重叠于 (%d,%d)' % (i, j))
                covered.add((i, j))
    return problems


def lint_imports():
    """扫描 web 下所有图标 import，强制带 `?no-inline`。

    为什么需要机器来守：Vite 内联 SVG 时产出的 data URI 含单引号，会让 classicy
    注入的 CSS 自定义属性被浏览器**静默丢弃**（style 属性整个消失，页面不报错、
    控制台无输出），纯靠人 review 极易漏掉。这里把 SOP §6.2 变成硬失败。
    """
    problems = []
    src = os.path.join(ROOT, 'web')
    pattern = re.compile(
        r"""from\s+['"](?P<path>[^'"]*assets/icons/(?P<name>[^'"?]+)\.svg)(?P<query>\?[^'"]*)?['"]""")
    seen = 0
    for dirpath, _dirs, files in os.walk(src):
        for fn in sorted(files):
            if not fn.endswith(('.tsx', '.ts')):
                continue
            path = os.path.join(dirpath, fn)
            with open(path, encoding='utf-8') as f:
                text = f.read()
            for m in pattern.finditer(text):
                seen += 1
                query = m.group('query') or ''
                if 'no-inline' not in query:
                    problems.append('%s → import %s 缺少 ?no-inline（当前 %s）'
                                    % (os.path.relpath(path, ROOT).replace('\\', '/'),
                                       m.group('path'), query or '(无查询串)'))
    if seen == 0:
        problems.append('未扫描到任何图标 import，检查 web 目录是否正确')
    return seen, problems


# ---------------------------------------------------------------- 设计稿（pixelart 技能输出）
# 单文件、零依赖：ART 为技能规定的「字符串数组 + 语义调色板」结构，CSS Grid 逐像素渲染。
# 32 档和 16px 降采样档都由本脚本直接 dump，JS 只负责铺格子 —— 设计稿与落盘 SVG 同源。
def shrink_chars(rows, f=2):
    """字符网格的多数票降采样，近似 preview() 里 shrink(buf, 2) 的 16px 观感。"""
    out = []
    for y in range(0, len(rows), f):
        line = ''
        for x in range(0, len(rows[0]), f):
            cnt = {}
            for dy in range(f):
                for dx in range(f):
                    c = rows[y + dy][x + dx]
                    cnt[c] = cnt.get(c, 0) + 1
            def weight(c):
                lum = sum(RGB[c][:3]) if c != '.' else 0
                return (cnt[c], c != '.', lum)
            line += max(cnt, key=weight)
        out.append(line)
    return out


DESIGN_SHEET_TMPL = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Files · 图标重设计 · Pixel Art</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    min-height: 100vh; padding: 40px 24px 64px;
    background: #e9e9ee; color: #23232b;
    font: 13px/1.7 ui-monospace, "SFMono-Regular", Consolas, "Microsoft YaHei", monospace;
  }
  .sheet { max-width: 940px; margin: 0 auto; }
  header { border-bottom: 2px solid #23232b; padding-bottom: 14px; margin-bottom: 26px; }
  h1 { font-size: 22px; letter-spacing: .04em; }
  .sub { color: #6a6a78; margin-top: 4px; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  .card { background: #fafafd; border: 1px solid #c3c3cf; padding: 18px; }
  .card.pick { border: 2px solid #2a62b2; padding: 17px; }
  h2 { font-size: 14px; display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
  .badge { background: #2a62b2; color: #fff; font-size: 10px; padding: 1px 7px; letter-spacing: .06em; }
  .card p.desc { color: #6a6a78; font-size: 12px; min-height: 40px; }
  .stage-row { display: flex; gap: 18px; align-items: flex-end; margin-top: 14px; }
  .stage-box { text-align: center; }
  .stage { display: grid; image-rendering: pixelated; background: #fff;
    background-image: conic-gradient(#c0c0ca 0 25%, #e2e2ea 0 50%, #c0c0ca 0 75%, #e2e2ea 0);
    background-size: 16px 16px; border: 1px solid #c3c3cf; }
  .stage i { display: block; }
  .cap { color: #6a6a78; font-size: 11px; margin-top: 6px; }
  section.notes { margin-top: 30px; background: #fafafd; border: 1px solid #c3c3cf; padding: 20px 24px; }
  section.notes h3 { font-size: 13px; margin-bottom: 10px; }
  ol { padding-left: 20px; }
  li { margin-bottom: 7px; }
  .rules { margin-top: 18px; border-top: 1px dashed #c3c3cf; padding-top: 14px; color: #50505e; font-size: 12px; }
  code { background: #e6e6ee; padding: 1px 5px; }
  footer { margin-top: 22px; color: #6a6a78; font-size: 11px; }
  @media (max-width: 720px) { .cards { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="sheet">
  <header>
    <h1>Files · 图标重设计</h1>
    <div class="sub">32×32 · string-array pixel art · Mac OS 9 / Platinum · 生成自 tools/pixel-icon.py</div>
  </header>

  <div class="cards">
    <figure class="card pick">
      <h2>新版：经典 macOS 打开文件夹 <span class="badge">已落地</span></h2>
      <p class="desc">小圆角橙黄 tab 只露上沿，大圆角浅黄渐变面板在前；柔和暖色外框，无硬黑边。</p>
      <div class="stage-row">
        <div class="stage-box"><div class="stage" id="new-8x"></div><div class="cap">32px · 8× 放大</div></div>
        <div class="stage-box"><div class="stage" id="new-16"></div><div class="cap">16px 缩略 · 8×</div></div>
      </div>
    </figure>
    <figure class="card">
      <h2>上一版：蓝色梯形打开文件夹</h2>
      <p class="desc">暗蓝后片 + 亮蓝梯形前片的透视画法，靠明度差与敞口线交代「打开」。</p>
      <div class="stage-row">
        <div class="stage-box"><div class="stage" id="old-8x"></div><div class="cap">32px · 8× 放大</div></div>
        <div class="stage-box"><div class="stage" id="old-16"></div><div class="cap">16px 缩略 · 8×</div></div>
      </div>
    </figure>
  </div>

  <section class="notes">
    <h3>改动理由</h3>
    <ol>
      <li><b>按参考图换造型（本轮）</b>：不再用蓝梯形透视，改成小圆角橙黄 tab 在<b>后</b>（<code>x2..16 / y3..13</code>，下部被盖住只露 <code>y3..7</code>）+ 大圆角浅黄面板在<b>前</b>（<code>x1..30 / y8..29</code>，占约 80% 面积）。tab 宽约为面板一半、露出高度约 18%，比例对齐参考图。</li>
      <li><b>柔和渐变代替深色描边</b>：新增 <code>J</code>（#ffc233 橙黄）/ <code>V</code>（#ffeaa8 浅黄）两色；前片顶部一条 <code>W</code> 亮高光 = 敞口线，中部 <code>V</code> 浅黄，底部 <code>y → Y</code> 逐行收窄压深；外框改用暖色 <code>o</code> 而非 <code>K</code> / <code>N</code> 硬黑边。</li>
      <li><b>配色随参考图改为暖黄</b>：桌面语义由「蓝 = Files」变为「暖黄 = Files」。与 Editor 的琥珀笔记本靠形状区分 —— 本版是纯色块 + 圆角，没有书脊 / 绑带 / 书签带。</li>
      <li><b>保留独立主体，无窗口外框</b>：仍不画条纹标题栏与 1px 黑边，文件夹占满画布、四周留 1~3px 透明边，与 watchdog / converter / editor 一致；16px 缩略下「小 tab + 大面板」依旧清楚。</li>
    </ol>
    <div class="rules">
      规范约束（docs/design-spec.md §7.4）：<code>viewBox 0 0 32 32</code>、仅 <code>&lt;path&gt;</code> 无 <code>&lt;text&gt;/&lt;font&gt;</code>、
      <code>shape-rendering="crispEdges"</code>、体积 &lt; 4 KB、光源左上（高光 + 暗边，不加投影）、
      import 必须带 <code>?no-inline</code>。本版按参考图改为暖黄渐变 + 圆角，独立主体无外框。
    </div>
  </section>

  <footer>本页零外部依赖：像素数据内联为 ART（name / width / height / palette / pixels），CSS Grid 逐格渲染。换图标后老用户需清 <code>localStorage.classicyDesktopState</code> 才能看到新图标。</footer>
</div>
<script>
/*__ART__*/
function render(id, art, scale) {
  const el = document.getElementById(id);
  el.style.gridTemplateColumns = 'repeat(' + art.width + ', ' + scale + 'px)';
  el.style.gridAutoRows = scale + 'px';
  const frag = document.createDocumentFragment();
  art.pixels.forEach(function (row) {
    for (const ch of row) {
      const px = document.createElement('i');
      px.style.background = art.palette[ch] || 'transparent';
      frag.appendChild(px);
    }
  });
  el.appendChild(frag);
}
render('new-8x', ART.new32, 8);
render('new-16', ART.new16, 8);
render('old-8x', ART.old32, 8);
render('old-16', ART.old16, 8);
</script>
</body>
</html>
'''


def write_design_sheet(new_g, old_g):
    """把新/旧网格写成自包含 HTML 设计稿（技能 Mode 1 的 ≤48px 输出格式）。"""
    import json
    palette = {k: v for k, v in PALETTE.items() if v and v != 'currentColor'}

    def art(name, rows):
        return {'name': name, 'width': W, 'height': H,
                'palette': palette, 'pixels': rows}

    new_rows = [''.join(r) for r in new_g]
    old_rows = [''.join(r) for r in old_g]
    data = {
        'new32': art('Files · 新版 32x32', new_rows),
        'new16': art('Files · 新版 16px', shrink_chars(new_rows)),
        'old32': art('Files · 旧版 32x32', old_rows),
        'old16': art('Files · 旧版 16px', shrink_chars(old_rows)),
    }
    # 16px 档的 width/height 是 16，渲染器按它铺格子
    data['new16']['width'] = data['new16']['height'] = 16
    data['old16']['width'] = data['old16']['height'] = 16

    html = DESIGN_SHEET_TMPL.replace(
        '/*__ART__*/', 'const ART = ' + json.dumps(data, ensure_ascii=False, indent=2) + ';')
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'files-icon-redesign.html')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(html)
    return path, len(html)


ICON_SET_TMPL = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>桌面图标重设计 · 5 个应用 · Pixel Art</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { min-height: 100vh; padding: 40px 24px 64px; background: #e9e9ee; color: #23232b;
         font: 13px/1.7 ui-monospace, "SFMono-Regular", Consolas, "Microsoft YaHei", monospace; }
  .sheet { max-width: 1000px; margin: 0 auto; }
  header { border-bottom: 2px solid #23232b; padding-bottom: 14px; margin-bottom: 24px; }
  h1 { font-size: 22px; letter-spacing: .04em; }
  .sub { color: #6a6a78; margin-top: 4px; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  .card { background: #fafafd; border: 1px solid #c3c3cf; padding: 16px; }
  h2 { font-size: 14px; display: flex; align-items: center; gap: 8px; }
  .badge { background: #2a62b2; color: #fff; font-size: 10px; padding: 1px 7px; letter-spacing: .06em; }
  p.desc { color: #50505e; font-size: 12px; margin-top: 4px; }
  .stage-row { display: flex; gap: 14px; align-items: flex-end; margin-top: 12px; }
  .stage-row.old { margin-top: 8px; padding-top: 8px; border-top: 1px dashed #c3c3cf; }
  .stage-box { text-align: center; }
  .stage { display: grid; image-rendering: pixelated; background: #fff;
           background-image: conic-gradient(#c0c0ca 0 25%, #e2e2ea 0 50%, #c0c0ca 0 75%, #e2e2ea 0);
           background-size: 16px 16px; border: 1px solid #c3c3cf; }
  .stage i { display: block; }
  .cap { color: #6a6a78; font-size: 10px; margin-top: 5px; }
  .reason { margin-top: 12px; padding-top: 10px; border-top: 1px dashed #c3c3cf; font-size: 11px; color: #50505e; }
  .oldtext { margin-top: 8px; font-size: 11px; color: #6a6a78; }
  section.rules { margin-top: 26px; background: #fafafd; border: 1px solid #c3c3cf; padding: 18px 22px; }
  section.rules h3 { font-size: 13px; margin-bottom: 8px; }
  section.rules p { font-size: 12px; color: #50505e; }
  code { background: #e6e6ee; padding: 1px 5px; }
  footer { margin-top: 20px; color: #6a6a78; font-size: 11px; }
  @media (max-width: 780px) { .cards { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="sheet">
  <header>
    <h1>桌面图标重设计 · 当前图标集</h1>
    <div class="sub">32×32 · 齿轮 / 笔记本 / 交换箭头 / 文件夹 / 存储盘 / 播放徽章 · Mac OS 9 / Platinum · 生成自 tools/pixel-icon.py</div>
  </header>
  <div class="cards" id="cards"></div>
  <section class="rules">
    <h3>统一规范</h3>
    <p>WatchDog OS（齿轮）、Converter（交换箭头）、Editor（笔记本封面）与 Files（文件夹）用独立主体直接落在透明底上，其余共用同构 Mac OS 9 窗口外框（条纹标题栏 + 1px 黑边 + 右下暗边），
       光源统一左上。关键元素按 2px 栅格对齐偶数坐标，保证 2×2 多数票降采样到 16px 后不糊。
       Converter 的双箭头由同一轮廓镜像叠压，前层整圈描边做前后分层。
       <code>viewBox 0 0 32 32</code>、仅 <code>&lt;path&gt;</code>、
       <code>shape-rendering="crispEdges"</code>、&lt; 4 KB、import 带 <code>?no-inline</code>（docs/design-spec.md §7.4）。</p>
  </section>
  <footer>本页零外部依赖：像素数据内联为 ART（name / width / height / palette / pixels），CSS Grid 逐格渲染。
    换图标后老用户需清 <code>localStorage.classicyDesktopState</code> 才能看到新图标。</footer>
</div>
<script>
/*__ART__*/
function makeStage(art, scale) {
  const el = document.createElement('div');
  el.className = 'stage';
  el.style.gridTemplateColumns = 'repeat(' + art.width + ', ' + scale + 'px)';
  el.style.gridAutoRows = scale + 'px';
  const frag = document.createDocumentFragment();
  art.pixels.forEach(function (row) {
    for (const ch of row) {
      const px = document.createElement('i');
      px.style.background = art.palette[ch] || 'transparent';
      frag.appendChild(px);
    }
  });
  el.appendChild(frag);
  return el;
}
function figure(art, scale, cap) {
  const box = document.createElement('div');
  box.className = 'stage-box';
  box.appendChild(makeStage(art, scale));
  const c = document.createElement('div');
  c.className = 'cap'; c.textContent = cap;
  box.appendChild(c);
  return box;
}
ART.apps.forEach(function (app) {
  const card = document.createElement('figure');
  card.className = 'card';
  const h = document.createElement('h2');
  h.innerHTML = app.name + ' <span class="badge">已落地</span>';
  card.appendChild(h);
  const p = document.createElement('p');
  p.className = 'desc'; p.textContent = app.desc;
  card.appendChild(p);

  const newRow = document.createElement('div');
  newRow.className = 'stage-row';
  newRow.appendChild(figure(app.new32, 6, '新版 32px · 6×'));
  newRow.appendChild(figure(app.new16, 8, '新版 16px · 8×'));
  card.appendChild(newRow);

  if (app.old32) {
    const oldRow = document.createElement('div');
    oldRow.className = 'stage-row old';
    oldRow.appendChild(figure(app.old32, 3, '旧版 32px · 3×'));
    oldRow.appendChild(figure(app.old16, 6, '旧版 16px · 6×'));
    card.appendChild(oldRow);
  } else {
    const t = document.createElement('div');
    t.className = 'oldtext'; t.textContent = '旧版：' + app.old;
    card.appendChild(t);
  }

  const r = document.createElement('div');
  r.className = 'reason'; r.textContent = app.reason;
  card.appendChild(r);
  document.getElementById('cards').appendChild(card);
});
</script>
</body>
</html>
'''


def write_icon_set_sheet(apps):
    """5 个应用的新/旧 32px + 16px 对照总览（单文件、零依赖）。"""
    import json
    palette = {k: v for k, v in PALETTE.items() if v and v != 'currentColor'}

    def art(name, rows, w, h):
        return {'name': name, 'width': w, 'height': h,
                'palette': palette, 'pixels': rows}

    out = []
    for a in apps:
        new_rows = [''.join(r) for r in a['new']]
        item = {
            'name': a['name'], 'key': a['key'], 'desc': a['desc'],
            'old': a['old'], 'reason': a['reason'],
            'new32': art(a['name'] + ' 新版32', new_rows, W, H),
            'new16': art(a['name'] + ' 新版16', shrink_chars(new_rows), 16, 16),
            'old32': None, 'old16': None,
        }
        if a['legacy'] is not None:
            old_rows = [''.join(r) for r in a['legacy']]
            item['old32'] = art(a['name'] + ' 旧版32', old_rows, W, H)
            item['old16'] = art(a['name'] + ' 旧版16', shrink_chars(old_rows), 16, 16)
        out.append(item)

    html = ICON_SET_TMPL.replace(
        '/*__ART__*/',
        'const ART = ' + json.dumps({'apps': out}, ensure_ascii=False) + ';')
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'icons-redesign.html')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(html)
    return path, len(html)


# ---------------------------------------------------------------- Ledger 设计稿
# 与 skills/pixelart Mode 1 一致：字符串数组 + 语义调色板，CSS Grid 逐像素渲染，
# 单文件零依赖。32px 8x / 16px 缩略 8x / 32px 原尺寸三档同源，都从落盘 SVG 的
# 字符网格 dump，改图标后重跑 `--ledger` 即可刷新，不需要手改 HTML。
LEDGER_SHEET_TMPL = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Ledger · 钱币图标设计 · Pixel Art</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { min-height: 100vh; padding: 40px 24px 60px; background: #e9e9ee; color: #23232b;
    font: 13px/1.7 ui-monospace, "SFMono-Regular", Consolas, "Microsoft YaHei", monospace; }
  .sheet { max-width: 1020px; margin: 0 auto; }
  header { border-bottom: 2px solid #23232b; padding-bottom: 14px; margin-bottom: 24px; }
  h1 { font-size: 22px; letter-spacing: .04em; }
  .sub { color: #6a6a78; margin-top: 4px; }
  .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
  .card { background: #fafafd; border: 1px solid #c3c3cf; padding: 16px; }
  .card.pick { border: 2px solid #2a62b2; padding: 15px; }
  h2 { font-size: 14px; display: flex; align-items: center; gap: 8px; }
  .badge { background: #2a62b2; color: #fff; font-size: 10px; padding: 1px 7px; }
  .desc { color: #6a6a78; font-size: 12px; margin-top: 6px; min-height: 76px; }
  .stage-row { display: flex; gap: 14px; align-items: flex-end; margin-top: 12px; flex-wrap: wrap; }
  .stage-box { text-align: center; }
  .stage { display: grid; image-rendering: pixelated; border: 1px solid #c3c3cf;
    background: #fff; background-image: conic-gradient(#c0c0ca 0 25%, #e2e2ea 0 50%, #c0c0ca 0 75%, #e2e2ea 0);
    background-size: 16px 16px; }
  .stage i { display: block; }
  .cap { color: #6a6a78; font-size: 10px; margin-top: 5px; }
  section.notes { margin-top: 26px; background: #fafafd; border: 1px solid #c3c3cf; padding: 18px 22px; }
  section.notes h3 { font-size: 13px; margin-bottom: 8px; }
  ol { padding-left: 20px; } li { margin-bottom: 6px; font-size: 12px; color: #50505e; }
  .rules { margin-top: 14px; border-top: 1px dashed #c3c3cf; padding-top: 12px; font-size: 12px; color: #50505e; }
  code { background: #e6e6ee; padding: 1px 5px; }
  footer { margin-top: 18px; color: #6a6a78; font-size: 11px; }
  @media (max-width: 860px) { .cards { grid-template-columns: 1fr; } .desc { min-height: 0; } }
</style>
</head>
<body>
<div class="sheet">
  <header>
    <h1>Ledger · 钱币图标设计</h1>
    <div class="sub">32×32 · string-array pixel art · Mac OS 9 / Platinum · 生成自 tools/pixel-icon.py --ledger</div>
  </header>
  <div class="cards">
    <figure class="card pick" data-key="coin">
      <h2>A · 金币 ¥ <span class="badge">已落地</span></h2>
      <p class="desc">正面金币 + 底部 2px 深铜厚度，16 齿滚花外缘、内凸缘、左上 metal 高光；中心压印 8×10 像素「¥」。两道横杠把中心从圆点变成字，避开同心圆的瞳孔读感。</p>
      <div class="stage-row">
        <div class="stage-box"><div class="stage s32"></div><div class="cap">32px · 8× 放大</div></div>
        <div class="stage-box"><div class="stage s16"></div><div class="cap">16px 缩略 · 8×</div></div>
        <div class="stage-box"><div class="stage s1"></div><div class="cap">桌面原尺寸</div></div>
      </div>
    </figure>
    <figure class="card" data-key="stack">
      <h2>B · 一叠金币</h2>
      <p class="desc">4 个扁椭圆自下而上叠压，后一枚的整圈描边压在前一枚内部，自然形成下弯的弧形层界。纯横向剪影，根本不会读成眼睛；语义偏「储蓄 / 账目累计」。</p>
      <div class="stage-row">
        <div class="stage-box"><div class="stage s32"></div><div class="cap">32px · 8× 放大</div></div>
        <div class="stage-box"><div class="stage s16"></div><div class="cap">16px 缩略 · 8×</div></div>
        <div class="stage-box"><div class="stage s1"></div><div class="cap">桌面原尺寸</div></div>
      </div>
    </figure>
    <figure class="card" data-key="cash">
      <h2>C · 方孔钱</h2>
      <p class="desc">外圆内方，中央 6×6 直接挖成透明孔，孔沿做左上亮 / 右下暗的冲压倒角。中式古钱剪影独一份，16px 缩略最稳；外圈齿纹与厚度与 A 同源。</p>
      <div class="stage-row">
        <div class="stage-box"><div class="stage s32"></div><div class="cap">32px · 8× 放大</div></div>
        <div class="stage-box"><div class="stage s16"></div><div class="cap">16px 缩略 · 8×</div></div>
        <div class="stage-box"><div class="stage s1"></div><div class="cap">桌面原尺寸</div></div>
      </div>
    </figure>
  </div>
  <section class="notes">
    <h3>设计约束与取舍</h3>
    <ol>
      <li><b>避开瞳孔</b>：32px 上的同心圆极易读成眼睛（Disks 的盘面就是这么被否决的）。三案分别用 ¥ 横杠 / 横向层叠 / 中央方孔破掉「深色盘面 + 中心圆点」。</li>
      <li><b>配色不跳</b>：复用 Blog 铅笔、Converter 箭头那支琥珀 <code>y / Y / o</code>，只新增 <code>Q</code> #8a6520（深铜侧边 / 齿纹 / 压印）与 <code>j</code> #fff2c0（左上高光）两档。与 Files 的暖黄文件夹靠形状（圆 / 层叠 / 方孔）而非色相区分。</li>
      <li><b>2px 栅格</b>：关键元素 ≥2px、起点对齐偶数坐标；¥ 从 (12,10) 起、方孔从 (12,12) 起，2×2 多数票降采样到 16px 后仍是清晰色块。齿纹、压印线是 32px 专属，缩略后并回币面。</li>
      <li><b>光源左上</b>：高光在顶/左、暗边在底/右，不加投影；外框 1px <code>K</code> 同时把币面与厚度层「切」开，和 Chat 前气泡压后气泡同一手法。</li>
    </ol>
    <div class="rules">规范（docs/design-spec.md §7.4）：<code>viewBox 0 0 32 32</code>、仅 <code>&lt;path&gt;</code> 无 <code>&lt;text&gt;/&lt;font&gt;</code>、<code>shape-rendering="crispEdges"</code>、体积 &lt; 4 KB；import 必须带 <code>?no-inline</code>。</div>
  </section>
  <footer>换图标后老用户需清 <code>localStorage.classicyDesktopState</code> 才能看到新图标。备选方案 SVG 见 tools/preview/ledger-stack.svg 与 ledger-cash.svg。</footer>
</div>
<script>
/*__ART__*/
function render(el, art, scale) {
  el.style.gridTemplateColumns = 'repeat(' + art.width + ', ' + scale + 'px)';
  el.style.gridAutoRows = scale + 'px';
  const frag = document.createDocumentFragment();
  art.pixels.forEach(function (row) {
    for (const ch of row) {
      const px = document.createElement('i');
      px.style.background = art.palette[ch] || 'transparent';
      frag.appendChild(px);
    }
  });
  el.appendChild(frag);
}
ART.forEach(function (a) {
  const card = document.querySelector('[data-key="' + a.key + '"]');
  render(card.querySelector('.s32'), a.p32, 8);
  render(card.querySelector('.s16'), a.p16, 8);
  render(card.querySelector('.s1'), a.p32, 1);
});
</script>
</body>
</html>
'''


def write_ledger_sheet(designs):
    """三案对照设计稿（自包含 HTML，技能 Mode 1 输出格式）。"""
    import json
    palette = {k: v for k, v in PALETTE.items() if v and v != 'currentColor'}
    out = []
    for key, grid in designs:
        rows = [''.join(r) for r in grid]
        out.append({
            'key': key,
            'p32': {'width': W, 'height': H, 'palette': palette, 'pixels': rows},
            'p16': {'width': 16, 'height': 16, 'palette': palette,
                    'pixels': shrink_chars(rows)},
        })
    html = LEDGER_SHEET_TMPL.replace(
        '/*__ART__*/', 'const ART = ' + json.dumps(out, ensure_ascii=False) + ';')
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ledger-icon-design.html')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(html)
    return path, len(html)


# ---------------------------------------------------------------- 主流程
def emit(g, name):
    print('=== %s ===' % name)
    print('grid (%dx%d):' % (W, H))
    for row in g:
        print('  ' + ''.join(row))
    colors = sorted({c for row in g for c in row if c != '.'})
    print('colors: %d  ->  %s' % (len(colors), ' '.join(PALETTE[c] for c in colors)))
    xs = [i for i in range(W) if any(g[y][i] != '.' for y in range(H))]
    ys = [j for j in range(H) if any(g[j][i] != '.' for i in range(W))]
    print('bbox: x %d..%d  y %d..%d' % (min(xs), max(xs), min(ys), max(ys)))

    svg, n = to_svg(g, name)
    path = os.path.join(ICON_DIR, name + '.svg')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(svg)
    size = os.path.getsize(path)
    flag = 'OK' if size < 4096 else 'OVER 4KB'
    print('rects: %d   svg: %d bytes [%s] -> %s' % (n, size, flag, path))
    problems = verify(g, svg)
    print('verify: %s' % ('PASS' if not problems else 'FAIL -> ' + '; '.join(problems)))

    # 回读：解析落盘的 SVG 还原网格，与源网格逐像素比对
    rt = parse_svg_grid(path)
    diff = [(x, y) for y in range(H) for x in range(W) if rt[y][x] != g[y][x]]
    if diff:
        print('roundtrip: FAIL %d px differ, e.g. %s' % (len(diff), diff[:6]))
    else:
        print('roundtrip: PASS (SVG 文件与源网格逐像素一致)')

    # 预览一律来自 SVG 文件本身
    preview(rt, name)
    print()


if __name__ == '__main__':
    os.makedirs(ICON_DIR, exist_ok=True)
    # 32 档：桌面/标题栏图标
    set_size(32)
    # Platinum 规范图标：按 docs/platinum-ui/platinum.md 的 Icons 章节重画现有应用 + 品牌 LOGO
    if '--platinum' in sys.argv:
        switch_palette('platinum')
        for builder, name in PLATINUM_BUILDS:
            emit(builder(), name)
        print('platinum icons: %d generated' % len(PLATINUM_BUILDS))
        sys.exit(0)
    # 只重生成 Editor 工具栏 5 枚图标，不动其它已验收图标
    if '--editor-icons' in sys.argv:
        set_size(16)
        for builder, name in EDITOR_TOOL_BUILDS:
            emit(builder(), name)
        print('editor toolbar icons: %d generated' % len(EDITOR_TOOL_BUILDS))
        sys.exit(0)
    # 只重生成系统菜单项图标，不动其它已验收图标
    if '--menu-icons' in sys.argv:
        set_size(16)
        for builder, name in MENU_ITEM_BUILDS:
            emit(builder(), name)
            preview(builder(), name)
        print('menu item icons: %d generated' % len(MENU_ITEM_BUILDS))
        sys.exit(0)
    # 只重生成 Shortcuts 图标，不动其它已验收图标
    if '--shortcuts' in sys.argv:
        switch_palette('platinum')
        emit(build_p_shortcuts(), 'shortcuts')
        seen, problems = lint_imports()
        print('imports: %s（扫描 %d 处）' % ('FAIL' if problems else 'PASS', seen))
        for p in problems:
            print('  - ' + p)
        sys.exit(1 if problems else 0)
    # 只重生成 Ledger 及其三案设计稿，不动其它已验收图标（改设计稿时反复用）
    if '--ledger' in sys.argv:
        os.makedirs(PREVIEW_DIR, exist_ok=True)
        designs = [('coin', build_ledger()),
                   ('stack', build_ledger_stack()),
                   ('cash', build_ledger_cash())]
        emit(designs[0][1], 'ledger')
        for key, grid in designs[1:]:
            svg, _ = to_svg(grid, 'ledger-' + key)
            variant = os.path.join(PREVIEW_DIR, 'ledger-%s.svg' % key)
            with open(variant, 'w', encoding='utf-8', newline='\n') as f:
                f.write(svg)
            print('variant svg: %d bytes -> %s' % (os.path.getsize(variant), variant))
            preview(grid, 'ledger-' + key)
        sheet, sheet_size = write_ledger_sheet(designs)
        print('ledger design sheet: %d bytes -> %s\n' % (sheet_size, sheet))
        seen, problems = lint_imports()
        print('imports: %s（扫描 %d 处）' % ('FAIL' if problems else 'PASS', seen))
        for p in problems:
            print('  - ' + p)
        sys.exit(1 if problems else 0)
    emit(build_terminal(), 'terminal')
    emit(build_chat(), 'chat')
    emit(build_docker(), 'docker')
    emit(build_runner(), 'runner')
    emit(build_blog(), 'blog')
    emit(build_audit(), 'audit')
    emit(build_disk(), 'disk')
    emit(build_converter(), 'converter')
    emit(build_editor(), 'editor')
    emit(build_watchdog(), 'watchdog')
    emit(build_ledger(), 'ledger')
    emit(build_clock(), 'clock')
    files_new = build_files()
    emit(files_new, 'files')
    # 设计稿必须在 32 档下生成（shrink_chars / ART 的 width、height 读全局 W/H）
    sheet, sheet_size = write_design_sheet(files_new, build_files_open_blue())
    print('design sheet: %d bytes -> %s' % (sheet_size, sheet))
    icon_set = [
        dict(name='Editor', key='editor',
             desc='参考图风格：无外框，白纸文稿 + 右上折角 + 灰色占位文本行',
             old='',
             reason='按用户参考图（白纸 + 折角 + 几行灰色占位文字）重做，并按要求去掉图标里的蓝色：整页只留一张纸 —— K 勾纸边、W 铺纸面、L 折角、M 占位文本行，蓝 / 琥珀两色系一律不再出现（参考图的浅蓝只是截图底色）。旧版「后本深蓝 + 前本琥珀笔记本封面」作为对照。',
             new=build_editor(), legacy=build_editor_v3()),
        dict(name='Converter', key='converter',
             desc='参考 Chat：去掉外框，两个大箭头前后叠放相互交换',
             old='',
             reason='参考 Chat 双气泡构图：去掉 Mac OS 9 窗口外框，主体直接落在透明底上。后箭头偏左上（蓝 →）、前箭头偏右下（琥珀 ←）错开叠压，前层用整圈描边把自己从后层上切出来，和 Chat 前白气泡压后蓝气泡同一手法。两条由同一 14 行轮廓水平镜像 + 下移 8 行生成，头分落右上/左下绕中心互换；柄上 1px 文本线呼应 Chat 气泡。',
             new=build_converter(), legacy=build_converter_v4()),
        dict(name='Runner', key='runner',
             desc='绿色圆形播放徽章 + 任务日志行 + 底部进度条',
             old='沿用上一轮设计（本轮未改动）',
             reason='本轮 4 个指定风格不含 Runner，保持上一轮成果，放在这里凑齐全套图标集对照。',
             new=build_runner(), legacy=None),
        dict(name='Disks', key='disk',
             desc='磁带风格：去掉窗口，整块盒式磁带（黑壳 + 白色标签 + 两个绿色磁带卷）',
             old='',
             reason='用户要求去掉外容器、只留内部磁带并放大，指定绿卷 / 黑壳 / 纯正视 / 细节全要：外围画满整块盒带（28×18，比例对齐真实 100.4×63.8mm），黑壳 + 白色圆角标签（两条文字线）+ 深色窗口里左右两个 7×7 绿色磁带卷（左满右空，沿用绿=已用的语义）+ 带基 + 两个驱动孔与定位孔 + 四角螺丝。中途试过独立金属盘片与深色磁介质盘面，16px 下都读成「眼睛」被否决。',
             new=build_disk(), legacy=build_disk_windowed()),
        dict(name='WatchDog OS', key='watchdog',
             desc='齿轮风格：独立 8 齿钢灰齿轮 + 中心绿运行灯',
             old='',
             reason='主应用改用独立齿轮主体，刻意不套窗口 —— 齿轮占满画布才撑得住 16px 与登录页小尺寸 logo（chat / docker 已有先例）。8 根方头齿沿 45° 伸出，bevel 左上高光 / 右下暗部，轴孔里一颗绿点 = 看门狗在运行。',
             new=build_watchdog(), legacy=build_watchdog_v2()),
        dict(name='Files', key='files',
             desc='参考 macOS 经典打开文件夹：小橙黄 tab + 大圆角浅黄面板',
             old='',
             reason='按用户给的参考图重做：不再用蓝梯形透视，改成小圆角橙黄 tab 只露上沿在后、大圆角浅黄渐变面板占约 80% 面积在前，两层之间一条 W 亮敞口线；外框改用暖色 o 而非 K 硬黑边。配色随参考图改为暖黄（新增 J / V 两色），桌面语义由「蓝 = Files」变为「暖黄 = Files」，与 Editor 琥珀笔记本靠形状区分（本版纯色块 + 圆角，无书脊 / 绑带 / 书签带）。',
             new=files_new, legacy=build_files_open_blue()),
    ]
    set_sheet, set_sheet_size = write_icon_set_sheet(icon_set)
    print('icon set sheet: %d bytes -> %s\n' % (set_sheet_size, set_sheet))
    # 16 档：窗口操作按钮带内嵌图标（Back / Up / Favorites，见 icon-pipeline.md §1.2）
    set_size(16)
    emit(build_fm_back(), 'fm-back')
    emit(build_fm_up(), 'fm-up')
    emit(build_fm_fav(), 'fm-fav')
    # 16 档：图片预览缩放条（Zoom In / Zoom Out / Fit to Window）
    emit(build_fm_zoom_in(), 'fm-zoom-in')
    emit(build_fm_zoom_out(), 'fm-zoom-out')
    emit(build_fm_fit(), 'fm-fit')
    emit(build_fm_actual(), 'fm-actual')
    # 16 档：移动外壳「返回首页」悬浮键（手机布局，见 docs/mobile-adaptation.md）
    emit(build_home(), 'home')
    print('preview dir: %s' % PREVIEW_DIR)

    seen, problems = lint_imports()
    print('')
    if problems:
        print('imports: FAIL（扫描 %d 处）' % seen)
        for p in problems:
            print('  - ' + p)
        print('\n图标 import 必须带 ?no-inline，否则 classicy 桌面遮罩会静默失效（见 docs/icon-pipeline.md §6.2）')
        sys.exit(1)
    print('imports: PASS（%d 处图标 import 全部带 ?no-inline）' % seen)
