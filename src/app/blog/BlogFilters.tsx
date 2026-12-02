'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** 筛选条位于内容列顶部，蒙版仍以视口两边为边界，包含滚动条宽度的变化。 */
export default function BlogFilters({
  children,
  label = '文章筛选',
  className = '',
}: {
  children: ReactNode;
  /** 读屏用的分组名。知识库复用本组件，传「知识库筛选」。 */
  label?: string;
  /**
   * 追加的类名。知识库用它挂 `.kb-filters`：那边的排序有**三档**（博客两档），
   * 窄屏下要多让出一点宽度给栏目下拉 —— 那条 @media 只该作用于知识库目录。
   */
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = host.current!;
    let frame = 0;
    function updateSticky() {
      frame = 0;
      element.classList.toggle('is-stuck', element.getBoundingClientRect().top <= parseFloat(getComputedStyle(element).top) + .5);
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(updateSticky);
    }
    function measure() {
      element.style.setProperty('--filters-left', `${element.getBoundingClientRect().left}px`);
      element.style.setProperty('--filters-viewport', `${document.documentElement.clientWidth}px`);
      updateSticky();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(document.documentElement);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      ref={host}
      className={`blog-filters${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  );
}
