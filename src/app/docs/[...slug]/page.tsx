import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft } from 'lucide-react';
import { GUIDE_CANONICAL_ROUTES, docEntriesOfGroup, docHref, findDocEntry, repoFileUrl } from '@/lib/docs-catalog';
import { docRepoPath, renderDocHtml, renderDocMarkdown } from '@/lib/docs-service';
import { findSiteDoc } from '@/lib/site-docs';
import { isRetiredDocSlug } from '@/lib/retired-features';

// 文档正文页 —— `/docs/<slug>`。
//
// 【先认站点文档，再回落到开发者文档】两套文档共用这一个 URL 形状：
//   · `content/site-docs/*.md` —— 面向读者的站点文档，由 /docs 索引列出（见 ../page.tsx）；
//   · `docs/*.md`            —— 仓库开发者文档，索引里不再列出，但**旧链接仍然可直达**
//                               （md 之间互相引用的 `/docs/...` 不会因此断掉）。
// 取哪一份**只由各自的目录扫描 / 登记表决定**：两边都查不到就是 404，所以 URL 里塞
// `..`、绝对路径、`%2e%2e%2f` 都到不了磁盘（判据与理由见 site-docs.ts 与
// docs-catalog.ts 里 findDocEntry 的注释）—— 不要在这里改成「拼一下路径再判断」。
//
// `force-dynamic`：正文是**请求时**读盘的，改了任意一份文档，`git pull` 之后不必重新
// build 就能看到（与那 6 个指南页同一口径）。别顺手加 generateStaticParams —— 那会把
// 正文烘进构建产物，文档改动要重新 build 才生效，而「改了没生效」的症状是**静默的**。
export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ slug: string[] }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const slug = (await params).slug;
  const siteDoc = findSiteDoc(slug);
  if (siteDoc) return { title: `${siteDoc.entry.title} · 高三：？`, description: siteDoc.entry.summary };
  const entry = findDocEntry(slug);
  if (!entry || isRetiredDocSlug(entry.slug)) return { title: '文档未找到 · 高三：？' };
  return { title: `${entry.title} · 高三：？`, description: entry.summary };
}

export default async function DocPage({ params }: PageProps) {
  const slug = (await params).slug;

  // ① 站点文档（读者向，/docs 索引里的那些）
  const siteDoc = findSiteDoc(slug);
  if (siteDoc) {
    const html = renderDocMarkdown(siteDoc.markdown, siteDoc.entry.slug);
    return (
      <div className="docs-page docs-page--doc container">
        <Link className="docs-back" href="/docs">
          <ArrowLeft aria-hidden="true" /> 文档索引
        </Link>
        <article className="docs-content" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    );
  }

  // ② 开发者文档（不进索引，但旧 URL 仍可用；已随功能退役的文档 404）
  const entry = findDocEntry(slug);
  if (!entry || isRetiredDocSlug(entry.slug)) notFound();
  const canonical = GUIDE_CANONICAL_ROUTES[entry.slug];
  if (canonical) permanentRedirect(canonical);

  const html = renderDocHtml(entry);
  const repoPath = docRepoPath(entry);
  const siblings = docEntriesOfGroup(entry.group).filter(
    (e) => e.slug !== entry.slug && !isRetiredDocSlug(e.slug)
  );

  return (
    <div className="docs-page docs-page--doc container">
      <Link className="docs-back" href="/docs">
        <ArrowLeft aria-hidden="true" /> 文档索引
      </Link>

      {/* 文档正文。来源是仓库里的 Markdown（可信内容，非用户输入），
          与 MarkdownGuide 渲染指南页是同一条前提。 */}
      <article className="docs-content" dangerouslySetInnerHTML={{ __html: html }} />

      <p className="docs-source">
        本页内容来自仓库 <code>{repoPath}</code>
        <span className="docs-source__sep">·</span>
        <a href={repoFileUrl(repoPath)} target="_blank" rel="noreferrer">
          在 GitHub 上查看
        </a>
      </p>

      {siblings.length > 0 && (
        <nav className="docs-siblings" aria-label="同组其他文档">
          <h2 className="docs-siblings__title">同组其他文档</h2>
          <ul className="docs-list">
            {siblings.map((s) => (
              <li key={s.slug}>
                <Link className="docs-item" href={docHref(s.slug)}>
                  <span className="docs-item__title">{s.title}</span>
                  <span className="docs-item__summary">{s.summary}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
