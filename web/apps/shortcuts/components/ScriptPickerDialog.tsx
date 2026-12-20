import { useCallback } from 'react';
import { browseShortcutFiles, type ShortcutFileEntry } from '../../../api';
import { FilePickerDialog, type FilePickerListing } from '../../../ui/FilePickerDialog';
import { FolderIcon, ScriptIcon } from '../icons';

/** 脚本选择器：服务端白名单目录浏览，只展示目录与受支持脚本 */
export function ScriptPickerDialog({
  roots,
  startPath,
  onChoose,
  onClose,
  onError,
}: {
  roots: string[];
  startPath: string;
  onChoose: (path: string) => void;
  onClose: () => void;
  onError?: (message: string) => void;
}) {
  const load = useCallback(
    (path: string): Promise<FilePickerListing<ShortcutFileEntry>> => browseShortcutFiles(path),
    []
  );

  return (
    <FilePickerDialog<ShortcutFileEntry>
      id="sc-script-picker"
      appId="shortcuts"
      title="Choose Script"
      initialPath={roots[0] ?? startPath ?? '/'}
      load={load}
      meta={(entry) => (entry.type === 'dir' ? 'Folder' : entry.interpreter || 'Script')}
      iconFor={(entry) => (entry.type === 'dir' ? <FolderIcon size={12} /> : <ScriptIcon size={12} />)}
      emptyText="This folder has no supported scripts."
      hint={(selected) =>
        selected
          ? `Runs with: ${selected.interpreter || 'Script'}`
          : 'Select a script file. Double-click a folder to open it.'
      }
      onChoose={(entry) => onChoose(entry.path)}
      onClose={onClose}
      onError={onError}
    />
  );
}
