/**
 * Pixelarticons 全量图标数据（仅 Icons 应用按需懒加载，不进入首屏）：
 * 以 ?raw 读取包内 svg/ 下的原始文件，解析出 <path> 供内联渲染与检视。
 */
import {
  pixelArtComponentName,
  type PixelArtEntry,
  type PixelArtPath,
  type PixelArtStyle,
} from './pixelart';

const svgModules = import.meta.glob<string>('../../../node_modules/pixelarticons/svg/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});

function parseStyle(name: string): PixelArtStyle {
  if (name.endsWith('-sharp')) return 'sharp';
  if (name.endsWith('-solid')) return 'solid';
  if (name.endsWith('-glyph')) return 'glyph';
  return 'base';
}

function parsePaths(svg: string): PixelArtPath[] {
  const paths: PixelArtPath[] = [];
  const tagRe = /<path\b([^>]*)\/?>/g;
  let tag: RegExpExecArray | null;
  while ((tag = tagRe.exec(svg)) !== null) {
    const attrs = tag[1];
    const d = /\bd="([^"]+)"/.exec(attrs)?.[1];
    if (!d) continue;
    const opacity = /\bopacity="([^"]+)"/.exec(attrs)?.[1];
    paths.push(opacity ? { d, opacity } : { d });
  }
  return paths;
}

export const PIXEL_ART_ENTRIES: PixelArtEntry[] = Object.entries(svgModules)
  .map(([filePath, svg]) => {
    const name = filePath.slice(filePath.lastIndexOf('/') + 1, -4);
    return {
      name,
      component: pixelArtComponentName(name),
      style: parseStyle(name),
      paths: parsePaths(svg),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));
