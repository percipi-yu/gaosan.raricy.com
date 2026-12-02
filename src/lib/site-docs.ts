// ─────────────────────────────────────────────────────────────────────────────
// site-docs.ts — **站点文档**（面向站内读者的说明页）
//
// 【与 docs/ 那套开发者文档分家】仓库里有两套文档：
//   · `docs/*.md`      —— 写给贡献者 / 机器人 / 运维的，有登记表（src/lib/docs-catalog.ts）
//                       与守卫盯着「磁盘上有就必须登记」，正文页 `/docs/<slug>`；
//   · `content/site-docs/*.md` —— 本站**读者**看的说明（怎么用知识库、怎么提问……）。
//
// 后者刻意**没有登记表**：站长往目录里丢一个 `.md` 它就出现在 `/docs`，删掉就消失。
// 那套「磁盘有就必须登记」的守卫是为开发者文档的完备性服务的，用在读者文档上只会
// 让每次加一页都要改代码。
//
// 【标题与摘要从正文里取】第一行 `# 标题` 就是条目标题（与开发者文档同一条约定）；
// 摘要取 H1 之后第一段**够长**的纯文本，截到 80 字。写文档的人不用单独维护一份元数据。
//
// 【排序：文件名前面的序号】**`1-xxx.md` / `01_xxx.md` 的序号只用于排序，不进 URL、
// 不进标题** —— 读者看到的是 `/docs/知识库使用指南`，不是 `/docs/2-知识库使用指南`。
// 没有序号的文档排在有序号的后面，按标题的拼音序。理由：目录的顺序是**阅读顺序**
// （先总述、再分模块），而它跟文件名的拼音序不是一回事，靠改文件名排序等于把顺序
// 藏进名字里；序号是显式的、可改的、删掉就退回默认序。
// ⚠️ 序号只在**各自目录内**有意义，跨目录按数值混排 —— 子目录里的文档请接着编号。
//
// 【路径安全】能访问到的 slug **只可能来自磁盘扫描结果**（findSiteDoc 在扫描结果里
// 做精确匹配）。所以 URL 里塞 `..`、绝对路径、`%2e%2e%2f` 都到不了磁盘 —— 判据是
// 「它在不在列表里」，不是「拼出来的路径长什么样」。
//
// 【渲染复用 docs-service】正文走 `renderDocMarkdown`（与开发者文档同一条 marked
// 管线），别再写第二个 Markdown 渲染器：两份渲染器迟早对同一段语法给出不同结果。
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';

/** 站点文档的根目录（相对仓库根）。 */
export const SITE_DOCS_DIR = ['content', 'site-docs'];

export interface SiteDocEntry {
  /** 相对 `content/site-docs/` 的路径去掉 `.md` 与序号前缀，同时就是 URL 片段。 */
  slug: string;
  title: string;
  summary: string;
}

/** 扫描阶段的中间结果：多带一个排序序号（对外不暴露）。 */
interface ScannedDoc {
  slug: string;
  /** 带序号前缀的原始片段 —— 只有「两个文件去掉序号后撞名」时才会退回来用它。 */
  rawSlug: string;
  /** 文件名前缀里的序号；没有前缀就是 null（排在后面）。 */
  order: number | null;
  file: string;
}

const SUMMARY_MAX = 80;

/**
 * 摘要里「太短的一段不算摘要」的下限（字符数）。
 *
 * 为此专门留一条：信件类文档开头是「亲爱的高三同学：」这种称呼，取它当摘要在目录里
 * 等于没写。称呼不是摘要，往下找到第一段说得成句的话。
 */
const SUMMARY_MIN = 12;

/** 文件名开头的排序序号：`2-xxx.md` / `02_xxx.md`。只认数字 + 一个分隔符。 */
const ORDER_PREFIX = /^(\d+)[-_](?=\S)/;

function rootDir(): string {
  return path.join(process.cwd(), ...SITE_DOCS_DIR);
}

/** `2-知识库使用指南` → `{ stem: '知识库使用指南', order: 2 }`；没有前缀 → order null。 */
function splitOrderPrefix(stem: string): { stem: string; order: number | null } {
  const match = ORDER_PREFIX.exec(stem);
  if (!match) return { stem, order: null };
  return { stem: stem.slice(match[0].length), order: Number(match[1]) };
}

/** 递归收集 `content/site-docs/**.md`（目录不存在时返回空数组，不抛）。 */
function markdownFiles(dir: string, base = ''): ScannedDoc[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // 目录还没建 / 被删了：当作「没有文档」
  }
  const out: ScannedDoc[] = [];
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      // 目录名不参与去序号：`guide/` 这种分组名是 URL 的一部分。
      out.push(...markdownFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      const { stem, order } = splitOrderPrefix(entry.name.slice(0, -3));
      out.push({
        slug: base ? `${base}/${stem}` : stem,
        rawSlug: rel.slice(0, -3),
        order,
        file: path.join(dir, entry.name),
      });
    }
  }
  return out;
}

/**
 * 去掉序号后撞名时，把后来者的 slug 退回带序号的原始片段。
 *
 * 不静默合并：两份文档合成一条（后一份永远打不开）比「URL 里多一个数字」糟糕得多。
 */
function dedupeSlugs(files: ScannedDoc[]): ScannedDoc[] {
  const seen = new Set<string>();
  for (const doc of files) {
    if (seen.has(doc.slug)) doc.slug = doc.rawSlug;
    seen.add(doc.slug);
  }
  return files;
}

/** 第一行 `# 标题` → 标题；找不到就用文件名。 */
function titleOf(markdown: string, slug: string): string {
  const h1 = markdown.split(/\r?\n/).find((line) => /^#\s+\S/.test(line.trim()));
  if (h1) return h1.trim().replace(/^#\s+/, '').trim();
  return slug.split('/').pop() ?? slug;
}

/** H1 之后第一段够长的纯文本 → 摘要（去掉行内标记与缩进实体，截断）。 */
function summaryOf(markdown: string, title: string): string {
  const lines = markdown.split(/\r?\n/);
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) {
      if (current.length) paragraphs.push(current.join(' '));
      current = [];
      continue;
    }
    // 代码块 / 表格 / 引用不算摘要
    if (/^(```|~~~|\||>)/.test(t)) continue;
    current.push(t);
  }
  if (current.length) paragraphs.push(current.join(' '));

  const plain = (raw: string) =>
    raw
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接只留文字
      .replace(/[`*_~]/g, '')
      // 信件类文档用 `&emsp;` 写段首缩进：渲染时是缩进，抽成一行摘要就成了字面量的噪声。
      .replace(/&(?:emsp|ensp|nbsp|thinsp);/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const first =
    paragraphs
      .map(plain)
      .find((p) => p && p !== title && Array.from(p).length >= SUMMARY_MIN) ?? '';
  return Array.from(first).length > SUMMARY_MAX
    ? `${Array.from(first).slice(0, SUMMARY_MAX).join('')}…`
    : first;
}

/**
 * 扫描 + 读盘，得到「条目 + 真实文件路径」。
 *
 * ⚠️ 路径必须**从磁盘扫描结果里带下来**，不能由 slug 反拼：slug 已经去掉了序号前缀，
 * `2-知识库使用指南.md` 反拼成 `知识库使用指南.md` 是不存在的文件（读不到 → 404）。
 */
function scanSiteDocs(): { entry: SiteDocEntry; file: string }[] {
  const files = dedupeSlugs(markdownFiles(rootDir()));
  return files
    .map(({ slug, order, file }) => {
      const markdown = fs.readFileSync(file, 'utf-8');
      const title = titleOf(markdown, slug);
      return { slug, order, title, summary: summaryOf(markdown, title), file };
    })
    .sort((a, b) => {
      const ao = a.order ?? Number.MAX_SAFE_INTEGER;
      const bo = b.order ?? Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return (
        a.title.localeCompare(b.title, 'zh-Hans-CN') || a.slug.localeCompare(b.slug, 'zh-Hans-CN')
      );
    })
    .map(({ slug, title, summary, file }) => ({ entry: { slug, title, summary }, file }));
}

/**
 * 全部站点文档。**每次调用都读盘** —— 与开发者文档同一口径：
 * 改了 md 不必重新 build（页面是 force-dynamic）。
 *
 * 排序：有序号前缀的按序号在前，其余按标题拼音序；同序同题再按 slug 兜底（保证稳定）。
 */
export function listSiteDocs(): SiteDocEntry[] {
  return scanSiteDocs().map((doc) => doc.entry);
}

/**
 * 按 URL 片段找一份站点文档。
 *
 * **只认扫描结果里的 slug**（精确匹配），所以不存在路径穿越：拿不到不在列表里的值。
 *
 * 每段先解码：Next 给到的 params 既可能是已解码的中文，也可能是原样的 `%E5%9B%BE…`。
 * 两种都归一化到同一个键（`decodeURIComponent` 对纯中文/ASCII 无副作用）。解出
 * `/`、`\`、`.`、`..` 的一律拒掉 —— 那会凭空造出同一份文档的第二个 URL。
 * 与 `docs-catalog` 的 findDocEntry 同一套判据，改一处要同步另一处。
 */
export function findSiteDoc(
  slugParts: readonly string[]
): { entry: SiteDocEntry; markdown: string } | null {
  const parts: string[] = [];
  for (const raw of slugParts) {
    let seg = raw;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      /* 名字里真有 % —— 按原样处理 */
    }
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) return null;
    parts.push(seg);
  }
  if (parts.length === 0) return null;
  const wanted = parts.join('/');
  const hit = scanSiteDocs().find((doc) => doc.entry.slug === wanted);
  if (!hit) return null;
  // 读不到就是「扫描之后被删了」：当成不存在（别把 500 甩给读者）。
  try {
    return { entry: hit.entry, markdown: fs.readFileSync(hit.file, 'utf-8') };
  } catch {
    return null;
  }
}
