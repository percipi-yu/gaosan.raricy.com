'use client';

// KbSort — 知识库列表排序：「发布时间 / 更新时间 / 最多点赞」。
//
// 【与 BlogSort 的关系】同一个视觉控件（.segmented 胶囊滑块），但**不带偏好持久化**：
// 博客那边要读 cookie / localStorage 是因为它有两个「同一批文章的两种呈现」，
// 用户的偏好值得记住；知识库的第三项「最多点赞」是**另一种看法**（按热度而不是按时间），
// 记住它会让下次进来时「最新收录」消失 —— 那是站内默认视图（见 /kb 页的 sort 解析）。
// 所以这里的选中态只来自 URL，默认（无参）就是发布时间。
//
// 【切换时删掉 page】排序语义变了，第 N 页的序号随之失效，回第 1 页。
import { useRouter, useSearchParams } from 'next/navigation';
import type { CSSProperties } from 'react';
// 词表与解析在零依赖模块里（服务端 kb-service 也用它）—— 不在组件里手抄一份数组。
import { KB_SORTS, KB_SORT_LABEL, parseKbSort, type KbSort as SortValue } from '@/lib/kb-sort';

export default function KbSort() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selected = parseKbSort(searchParams.get('sort'));
  const index = KB_SORTS.indexOf(selected);

  function choose(next: SortValue) {
    const p = new URLSearchParams(searchParams.toString());
    if (next === 'created') p.delete('sort'); // 默认态以无参为最小 URL
    else p.set('sort', next);
    p.delete('page');
    const qs = p.toString();
    const nextUrl = qs ? `/kb?${qs}` : '/kb';
    const currentQs = searchParams.toString();
    // 点的是当前项 → URL 完全没变。此时 router.push 是 no-op，不必多跑一次服务端渲染。
    if (nextUrl === (currentQs ? `/kb?${currentQs}` : '/kb')) return;
    router.push(nextUrl, { scroll: false });
  }

  return (
    <div className="blog-sort">
      {/* 几何与动画见 styles-scss/components/_segmented.scss —— --seg-n（选项数）与
          --seg-i（当前项下标）由这里传进去，滑块位移由 CSS 算。
          role="group" + aria-pressed：它是一组互斥开关，不是 tab。 */}
      <div
        className="segmented"
        role="group"
        aria-label="知识库排序方式"
        style={{ '--seg-i': index, '--seg-n': KB_SORTS.length } as CSSProperties}
      >
        <span className="segmented__thumb" aria-hidden="true" />
        {KB_SORTS.map((value) => (
          <button
            key={value}
            type="button"
            className={`segmented__btn${selected === value ? ' is-active' : ''}`}
            aria-pressed={selected === value}
            onClick={() => choose(value)}
          >
            {KB_SORT_LABEL[value]}
          </button>
        ))}
      </div>
    </div>
  );
}
