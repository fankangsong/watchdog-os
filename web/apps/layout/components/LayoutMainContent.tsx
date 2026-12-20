import { ClassicyScrollArea } from '@classicy/classicy';

/** 中间主内容区：纵向滚动由 ClassicyScrollArea 负责（原生外观滚动条），内部暂为占位块 */
export function LayoutMainContent() {
  return (
    <main className="pt-ly-main" aria-label="Main Content">
      <ClassicyScrollArea className="pt-ly-main-scroll" vertical="auto" horizontal="never">
        <div className="pt-ly-main-content">
          <div className="pt-ly-placeholder">
            <b>Main Content</b>
            <span>Placeholder area — content goes here.</span>
          </div>
        </div>
      </ClassicyScrollArea>
    </main>
  );
}
