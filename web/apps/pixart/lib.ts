import type { ClassicyPixelArtRows, ClassicySystemArtKey } from '@classicy/classicy';
import pixartIcon from '../../assets/icons/pixart.svg?no-inline';

/** 应用 id / 名称 / 图标：入口、窗口与 About 菜单共用，避免多处重复声明漂移 */
export const APP_ID = 'pixart';
export const APP_NAME = 'PixArt';
/** 应用图标：Platinum 规范自绘（白色卡片 + 像素色块 + 像素 refresh 环），见 web/assets/icons/pixart.svg */
export const ICON = pixartIcon;

export const MAIN_WIN_ID = 'pixart-main';

/**
 * 一个像素画 glyph：rows 即字符画，每字符一像素、宽度取首行长度。
 * 调色 token：K 黑、W 白、1–7 系统灰、b/c/d 主题强调色 02–04、
 * m/n 混合色阶、. 透明；颜色跟随 Appearance 主题换色。
 */
export interface PixelGlyph {
  id: string;
  name: string;
  rows: ClassicyPixelArtRows;
}

/** Refresh 按钮示例的 glyph（与 ClassicyPixelArt 用法示例保持一致） */
export const REFRESH_ROWS: ClassicyPixelArtRows = [
  '..KKKK..',
  '.K....K.',
  'K......K',
  'K..KK..K',
];

/** 应用自带的 glyph 集合 */
export const GLYPHS: readonly PixelGlyph[] = [
  { id: 'refresh', name: 'Refresh', rows: REFRESH_ROWS },
  {
    id: 'check',
    name: 'Check',
    rows: [
      '.......K',
      '......KK',
      '.....KK.',
      'K...KK..',
      'KK.KK...',
      '.KKK....',
      '..K.....',
    ],
  },
  {
    id: 'close',
    name: 'Close',
    rows: [
      'KK....KK',
      '.KK..KK.',
      '..KKKK..',
      '...KK...',
      '...KK...',
      '..KKKK..',
      '.KK..KK.',
      'KK....KK',
    ],
  },
  {
    id: 'diamond',
    name: 'Diamond',
    rows: [
      '...K...',
      '..KKK..',
      '.KKKKK.',
      'KKKKKKK',
      '.KKKKK.',
      '..KKK..',
      '...K...',
    ],
  },
  {
    id: 'arrow-right',
    name: 'Arrow Right',
    rows: [
      'K......',
      'KK.....',
      'KKK....',
      'KKKKKKK',
      'KKK....',
      'KK.....',
      'K......',
    ],
  },
  {
    id: 'bullet',
    name: 'Bullet',
    rows: ['.KK.', 'KKKK', 'KKKK', '.KK.'],
  },
  {
    id: 'hourglass',
    name: 'Hourglass',
    rows: [
      'KKKKKKKK',
      'K......K',
      '.K....K.',
      '..K..K..',
      '...KK...',
      '..K..K..',
      '.K....K.',
      'K......K',
      'KKKKKKKK',
    ],
  },
  {
    id: 'gray-ramp',
    name: 'Gray Ramp',
    rows: [
      '11111111',
      '22222222',
      '33333333',
      '44444444',
      '55555555',
      '66666666',
      '77777777',
    ],
  },
  {
    id: 'accent-stripes',
    name: 'Accent Stripes',
    rows: ['bbbbbbbb', 'cccccccc', 'dddddddd'],
  },
];

/** Platinum 注册为像素 art 的 system art 键（`<ClassicyPixelArt art={key} />` 绘制） */
export const SYSTEM_ART_KEYS: readonly ClassicySystemArtKey[] = [
  'controlStripTab',
  'controlStripCollapse',
  'controlStripScrollLeft',
  'controlStripScrollLeftDisabled',
  'controlStripScrollRight',
  'controlStripScrollRightDisabled',
  'controlStripModuleArrow',
  'popUpSliderTrack',
  'popUpSliderThumb',
];
