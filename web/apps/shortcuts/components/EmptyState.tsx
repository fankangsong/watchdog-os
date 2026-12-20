import type { ReactNode } from 'react';

/** 画布 / 日志栏共用空态：32px 像素文档图标 + 12px 标题 + 11px 说明 */
export function EmptyState({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="pt-sc-empty">
      {icon}
      <b>{title}</b>
      <span>{text}</span>
    </div>
  );
}
