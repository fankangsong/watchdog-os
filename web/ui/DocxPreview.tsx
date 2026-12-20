// DOCX 预览：fetch /api/fs/raw 取二进制 → docx-preview（动态 import 懒加载）渲染为排版还原 HTML。
// docx 不经 raw 内联（仍 attachment），fetch 读 body 不受响应头影响；样式注入限定在组件容器内，卸载即随 DOM 移除。
import { useEffect, useRef, useState } from 'react';
import './DocxPreview.css';
import { fsRawUrl } from '../api';
import { cancelScope, loadBlob } from '../utils/imageLoader';

type Phase = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'done' };

export function DocxPreview({ path, scope }: { path: string; scope?: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const docScope = scope || `docx:${path}`;

  useEffect(() => {
    let alive = true;
    setPhase({ kind: 'loading' });
    void (async () => {
      try {
        // 经 imageLoader 受控获取原始二进制：与图片共用并发闸门和 scope 取消
        const blob = await loadBlob(fsRawUrl(path), docScope);
        const buf = await blob.arrayBuffer();
        // 动态 import：docx-preview 仅在首次打开 docx 预览时下载（Vite 自动代码分割）
        const { renderAsync } = await import('docx-preview');
        const container = containerRef.current;
        if (!alive || !container) return;
        container.innerHTML = '';
        // styleContainer 传容器自身：注入的 <style> 随组件卸载一并移除，不残留全局样式
        await renderAsync(buf, container, container, {
          inWrapper: true,
          renderHeaders: true,
          renderFooters: true,
        });
        if (alive) setPhase({ kind: 'done' });
      } catch (e) {
        if (!alive || (e instanceof DOMException && e.name === 'AbortError')) return;
        setPhase({ kind: 'error', message: `Failed to render document: ${(e as Error).message}` });
      }
    })();
    return () => {
      alive = false;
      cancelScope(docScope);
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, [path, docScope]);

  return (
    <div className="wd-fm-docx">
      {phase.kind === 'loading' && <div className="wd-fm-docx-note">Loading…</div>}
      {phase.kind === 'error' && <div className="wd-fm-docx-note wd-fm-docx-error">{phase.message}</div>}
      <div ref={containerRef} className="wd-fm-docx-body" />
    </div>
  );
}
