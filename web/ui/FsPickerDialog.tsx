// 通用白名单文件选择对话框：数据源默认走 /api/fs/list（FS_ROOTS 白名单目录），
// 复用 FilePickerDialog 外壳；Converter / Editor / Shortcuts 共用，各自只提供过滤与文案。
import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { fsList, type FsEntry } from '../api';
import { FilePickerDialog, type FilePickerEntry, type FilePickerListing } from './FilePickerDialog';

export interface FsPickerEntry extends FsEntry {
  selectable: boolean;
}

/** 取路径所在目录（文件选择器初始定位用） */
export function parentDir(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (i < 0) return '';
  if (i === 0) return '/';
  // Windows 盘符根：C:\a.txt → C:\（不能截成 "C:"，否则解析到盘符当前目录）
  if (i === 2 && /^[a-zA-Z]:$/.test(p.slice(0, 2))) return p.slice(0, 3);
  return p.slice(0, i);
}

/** 文件选择器「上一级」：根列表无上级（null）；位于根目录时返回 ''（回根列表）；越界返回 null */
function pickerParent(path: string, roots: string[]): string | null {
  if (!path) return null;
  const trimmed = path.replace(/[\\/]+$/, '');
  if (!trimmed || trimmed === '/') return '';
  const win = path.includes('\\');
  const key = (s: string) => (win ? s.toLowerCase() : s);
  if (roots.some((root) => key(root.replace(/[\\/]+$/, '')) === key(trimmed))) return '';
  const i = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (i < 0) return null;
  const parent =
    i === 0
      ? '/'
      : i === 2 && /^[a-zA-Z]:$/.test(trimmed.slice(0, 2))
        ? trimmed.slice(0, 3)
        : trimmed.slice(0, i);
  const pk = key(parent);
  const inside = roots.some((root) => {
    const rk = key(root);
    const prefix = rk.endsWith('\\') || rk.endsWith('/') ? rk : rk + (win ? '\\' : '/');
    return pk === rk || pk.startsWith(prefix);
  });
  return inside ? parent : null;
}

export function FsPickerDialog<T extends FilePickerEntry = FsPickerEntry>({
  id,
  appId,
  title,
  icon,
  initialPath,
  accept,
  pickDirectories,
  extraAction,
  load,
  meta,
  iconFor,
  emptyText,
  hint,
  onChoose,
  onClose,
  onError,
  initialSize,
}: {
  id: string;
  appId: string;
  title: string;
  icon?: string;
  initialPath: string;
  /** 仅过滤文件是否可选（目录始终可进入）；默认所有文件可选 */
  accept?: (entry: FsEntry) => boolean;
  /** 文件夹选择器语义：目录条目也可选中确认（双击仍进入子目录） */
  pickDirectories?: boolean;
  /** actions 区左侧附加动作（如清除已选值） */
  extraAction?: { label: string; disabled?: boolean; onAction: () => void };
  /** 数据源覆盖（默认 /api/fs/list 白名单目录；Shortcuts 使用服务端脚本目录接口） */
  load?: (path: string) => Promise<FilePickerListing<T>>;
  meta?: (entry: T) => string;
  iconFor?: (entry: T) => ReactNode;
  emptyText: string;
  hint: (selected: T | null) => string;
  onChoose: (entry: T) => void;
  onClose: () => void;
  onError?: (message: string) => void;
  initialSize?: [number | `${number}%`, number | `${number}%`];
}) {
  // accept / pickDirectories 放 ref：调用方可以内联传函数/布尔，
  // 不触发 loader 引用变化导致对话框重复拉目录
  const acceptRef = useRef(accept);
  acceptRef.current = accept;
  const pickDirsRef = useRef(pickDirectories);
  pickDirsRef.current = pickDirectories;

  const loadFs = useCallback(
    async (path: string): Promise<FilePickerListing<FsPickerEntry>> => {
      const r = await fsList(path);
      const entries: FsPickerEntry[] = [];
      for (const e of r.entries) {
        if (e.type === 'dir') {
          // 根列表（path 为空）用真实路径作显示名，避免 POSIX 根的统一标签；
          // pickDirectories（文件夹选择器）时目录可选，否则仅作导航
          entries.push({ ...e, name: path ? e.name : e.path || e.name, selectable: !!pickDirsRef.current });
        } else if (!acceptRef.current || acceptRef.current(e)) {
          entries.push({ ...e, selectable: true });
        }
      }
      return { path: r.path, parent: pickerParent(r.path, r.roots), entries };
    },
    []
  );

  const loader = useMemo(
    () => (load ?? loadFs) as (path: string) => Promise<FilePickerListing<T>>,
    [load, loadFs]
  );

  return (
    <FilePickerDialog<T>
      id={id}
      appId={appId}
      title={title}
      icon={icon}
      initialPath={initialPath}
      load={loader}
      meta={meta}
      iconFor={iconFor}
      emptyText={emptyText}
      hint={hint}
      pickDirectories={pickDirectories}
      extraAction={extraAction}
      onChoose={onChoose}
      onClose={onClose}
      onError={onError}
      initialSize={initialSize}
    />
  );
}
