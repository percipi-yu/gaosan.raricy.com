import Link from 'next/link';
import type { Metadata } from 'next';
import { listSiteDocs } from '@/lib/site-docs';

// 文档索引页 —— `/docs`。
//
// 【这一页列的是「站点文档」】来源是 `content/site-docs/**.md`（见 src/lib/site-docs.ts）：
// 站长往目录里丢一个 md，它下一次请求就出现在这里，不需要改代码、不需要重新 build。
// 顺序由文件名前面的序号决定（`1-致高三同学的一封信.md` → 第一条，URL 里没有那个 1）。
// 目录里一个 md 都没有时是空态。
//
// 【为什么不再列仓库里的开发者文档】那套（docs/bot、docs/guide、docs/plan……）是写给
// 贡献者与机器人开发者的，不属于站内读者；它们的 URL（`/docs/<slug>`）仍然可直达，
// 只是不再出现在这个索引里（正文页对两边都服务，见 ./[...slug]/page.tsx）。
//
// 【为什么 force-dynamic】列表与正文都是**请求时**读盘的：`git pull` 或丢进一个 md
// 之后不必重新 build。代价是每次请求扫一次目录（几十个文件以内，与既有指南页同量级）。

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '文档 · 高三：？',
  description: '高三：？的站点文档：致高三同学的一封信，以及知识库、提问与私聊的用法说明。',
};

export default function DocsIndexPage() {
  const docs = listSiteDocs();

  return (
    /* `.container` 与 `.docs-page` 同挂一个元素，**不要**在 `.docs-page` 里写
       padding 简写：`.container` 的两侧檐沟来自 container-padding mixin，
       简写会把它一并覆盖成 0，于是窄屏下这一页贴着屏幕两条边（不报错，只有肉眼
       看得见）。这里只加纵向的。同类记录见 docs/frontend-styles.md §4.1。 */
    <div className="docs-page container">
      <header className="docs-hero">
        <h1 className="docs-hero__title">文档</h1>
        <p className="docs-hero__lede">知识库、提问与私聊的用法说明。</p>
      </header>

      {docs.length === 0 ? (
        <div className="empty-state">
          <h3>还没有文档</h3>
          <p>文档正在写，写好之后会出现在这里。</p>
        </div>
      ) : (
        <ul className="docs-list">
          {docs.map((doc) => (
            <li key={doc.slug}>
              <Link
                className="docs-item"
                href={`/docs/${doc.slug.split('/').map(encodeURIComponent).join('/')}`}
              >
                <span className="docs-item__title">{doc.title}</span>
                {doc.summary && <span className="docs-item__summary">{doc.summary}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
