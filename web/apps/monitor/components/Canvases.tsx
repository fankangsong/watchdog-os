import { useCallback, useEffect, useRef } from 'react';
import {
  LCD_BG,
  LCD_UNLIT,
  RANGE_BY_KEY,
  clamp01,
  heatColor,
  vuColor,
  type HistoryPoint,
  type RangeKey,
} from '../lib';

/**
 * canvas 像素规则（platinum.md「Pixels at every scale」/ demo monitor.js）：
 * 一个 art pixel = 整设备像素的 2 倍（scale = round(2 * dpr)），CSS 尺寸按 1/64px 向上取整，
 * 关闭平滑并设 image-rendering: pixelated；窗口变宽按父容器重算列数，不拉伸位图。
 */
function canvasScale(dpr: number): number {
  return Math.max(1, Math.round(2 * dpr));
}

function cssOf(art: number, scale: number, dpr: number): number {
  return Math.ceil((art * scale) / dpr * 64) / 64;
}

interface PixelMeterProps {
  /** 0~1 占用比例 */
  value: number;
  kind: 'big' | 'meter';
  /** 大表可读名称（小表由旁边的文字读数承担，canvas 本身 aria-hidden） */
  label: string;
}

/** LCD 电平表：2px art 段从左侧点亮，绿 / 60% 后琥珀 / 85% 后红（按段位置取色，与 demo 一致） */
export function PixelMeter({ value, kind, label }: PixelMeterProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  const draw = useCallback(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = canvasScale(dpr);
    let aw: number;
    let ah: number;
    if (kind === 'big') {
      aw = 120;
      ah = 22;
    } else {
      const w = cv.parentElement?.clientWidth || 0;
      if (!w) return; // 隐藏面板（display:none）宽度为 0，等 ResizeObserver 再画
      aw = Math.max(8, Math.floor((w * dpr) / scale));
      ah = 5;
    }
    cv.width = aw * scale;
    cv.height = ah * scale;
    cv.style.width = `${cssOf(aw, scale, dpr)}px`;
    cv.style.height = `${cssOf(ah, scale, dpr)}px`;
    const c = cv.getContext('2d');
    if (!c) return;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = LCD_BG;
    c.fillRect(0, 0, aw, ah);
    const n = Math.max(1, Math.floor((aw - 1) / 3));
    let lit = Math.round(clamp01(value) * n);
    if (value > 0.005 && lit === 0) lit = 1;
    for (let k = 0; k < n; k++) {
      c.fillStyle = k < lit ? vuColor(k / n) : LCD_UNLIT;
      c.fillRect(1 + 3 * k, 1, 2, ah - 2);
    }
  }, [value, kind]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    if (kind !== 'meter') return;
    const parent = ref.current?.parentElement;
    if (!parent) return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => draw());
      ro.observe(parent);
    }
    // dpr 变化（浏览器缩放 / 拖到另一块屏）不一定改变 CSS 尺寸，窗口 resize 时一并重画
    window.addEventListener('resize', draw);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', draw);
    };
  }, [draw, kind]);

  if (kind === 'meter') {
    return <canvas ref={ref} aria-hidden="true" />;
  }
  return <canvas ref={ref} role="img" aria-label={label} />;
}

interface HistoryCanvasProps {
  points: HistoryPoint[];
  range: RangeKey;
  label: string;
  /** >0 表示 points 是「时间桶均值」：每个点覆盖 [t - bucketMs, t]，最右桶铺到 now（1 Hour）；0 = 瞬时采样点 */
  bucketMs?: number;
  /** art 像素高度（默认 40 = 全页 Overview；mini 窗口传 14 对齐 demo desk.js）。仍按 2 CSS px / art px。 */
  height?: number;
}

/**
 * CPU 历史柱状图：每列一个 art px，最右为最新样本，按热力 ramp 上色。
 * 按所选范围的时间窗（60s / 5min / 1h）取每个时间片的真实采样：
 *  - 瞬时采样（Live / 5 Min）：取 time 之前最近一次样本（阶梯保持）；
 *  - 分桶均值（1 Hour，2 分钟一桶）：取覆盖 time 的桶 [t-bucketMs, t]；
 * 第一笔数据之前保持 LCD 底色——启动初期左侧空着，数据积累后逐步铺满，不伪造波形。
 */
export function HistoryCanvas({ points, range, label, bucketMs = 0, height = 40 }: HistoryCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  const draw = useCallback(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = canvasScale(dpr);
    const w = cv.parentElement?.clientWidth || 0;
    if (!w) return;
    const aw = Math.max(8, Math.floor((w * dpr) / scale));
    const ah = Math.max(1, Math.floor(height));
    cv.width = aw * scale;
    cv.height = ah * scale;
    cv.style.width = `${cssOf(aw, scale, dpr)}px`;
    cv.style.height = `${cssOf(ah, scale, dpr)}px`;
    const c = cv.getContext('2d');
    if (!c) return;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = LCD_BG;
    c.fillRect(0, 0, aw, ah);
    if (points.length === 0) return;

    const windowMs = RANGE_BY_KEY[range].windowMs;
    const end = points[points.length - 1].t;
    const start = end - windowMs;
    const paint = (x: number, cpu: number) => {
      const v = clamp01(cpu / 100);
      const h = Math.max(1, Math.round(v * ah));
      c.fillStyle = heatColor(v);
      c.fillRect(x, ah - h, 1, h);
    };

    if (bucketMs > 0) {
      // 分桶均值：桶 j 覆盖 (points[j].t - bucketMs, points[j].t]；首桶之前留空
      const firstStart = points[0].t - bucketMs;
      let j = 0;
      for (let x = 0; x < aw; x++) {
        const time = start + ((x + 0.5) / aw) * windowMs;
        if (time < firstStart) continue;
        while (j < points.length && points[j].t <= time) j++;
        const at = Math.min(points.length - 1, j);
        paint(x, points[at].cpu);
      }
      return;
    }

    let idx = -1;
    for (let x = 0; x < aw; x++) {
      // 列右缘取时间：最右列（x = aw - 1）恰好落在最新样本 end 上
      const time = start + ((x + 1) / aw) * windowMs;
      while (idx + 1 < points.length && points[idx + 1].t <= time) idx++;
      if (idx < 0) continue; // 首笔样本之前留空，不把第一笔拉伸到整个窗口
      paint(x, points[idx].cpu);
    }
  }, [points, range, bucketMs, height]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => draw());
      ro.observe(parent);
    }
    window.addEventListener('resize', draw);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', draw);
    };
  }, [draw]);

  return <canvas ref={ref} role="img" aria-label={label} />;
}

interface ControlStripChartProps {
  points: HistoryPoint[];
  label?: string;
}

/**
 * Control Strip 的 32×14 白底热力图（demo/platinum-ui/js/desk.js drawCSChart，platinum.md
 * 「Chrome the desktop draws」L1035–1054）：1 art px = 1 CSS px（与窗口内 LCD 的
 * 2 CSS px / art px 不同），按 dpr 定尺寸、关平滑、左右各留 1px、底部留 1px、最新在最右。
 * 数据不足时左侧留白，不拉伸也不伪造波形。
 */
export function ControlStripChart({ points, label = 'CPU activity' }: ControlStripChartProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const AW = 32;
  const AH = 14;

  const draw = useCallback(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(AW * dpr);
    cv.height = Math.round(AH * dpr);
    cv.style.width = `${AW}px`;
    cv.style.height = `${AH}px`;
    const c = cv.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#fff';
    c.fillRect(0, 0, AW, AH);

    const sample = points.slice(-AW);
    for (let x = 0; x < AW; x++) {
      const i = x - (AW - sample.length);
      if (i < 0) continue; // 样本不足时左侧留白
      const v = clamp01(sample[i].cpu / 100);
      const h = Math.max(1, Math.round(v * 11));
      c.fillStyle = heatColor(v);
      c.fillRect(x + 1, 13 - h, 1, h); // 左右各留 1px，底部留 1px（对齐 demo 的 13 - h）
    }
  }, [points]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    // dpr 变化（浏览器缩放 / 换屏）时重画，保持整设备像素
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [draw]);

  return <canvas ref={ref} role="img" aria-label={label} />;
}
