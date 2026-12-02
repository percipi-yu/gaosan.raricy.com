// ─────────────────────────────────────────────────────────────────────────────
// site-docs.test.ts —— 站点文档（`content/site-docs/**.md`）的扫描与取件
//
// 【为什么要有】`/docs` 的索引与正文都靠 `src/lib/site-docs.ts` 扫盘。这里钉住两件
// 会**静默**坏掉的事：
//
//   · **序号前缀不进 URL，但文件路径必须带回来**。slug 是去掉 `1-` 之后的名字，
//     若正文页拿 slug 反拼路径，`1-致高三同学的一封信.md` 会拼成不存在的
//     `致高三同学的一封信.md` —— 索引里每条点进去都是 404，而索引本身看着完全正常。
//   · **越界只会返回 null**。slug 只从扫描结果里精确匹配，不接受拼出来的路径。
//
// 与 docs-catalog.test.ts 同一套写法：读**真实磁盘**（这些文件就是交付物本身），
// 不造假语料 —— 假语料里 `content/site-docs` 是空的，测不出上面那条。
// ─────────────────────────────────────────────────────────────────────────────

import { describe, expect, it } from 'vitest';
import { findSiteDoc, listSiteDocs } from '@/lib/site-docs';

const docs = listSiteDocs();

describe('listSiteDocs：扫盘结果', () => {
  it('扫到了文档（防止目录名写错后静默变成空索引）', () => {
    expect(docs.length).toBeGreaterThan(0);
  });

  it('每条都有标题与摘要', () => {
    for (const doc of docs) {
      expect(doc.title.trim(), `${doc.slug} 没有标题`).not.toBe('');
      expect(doc.summary.trim(), `${doc.slug} 没有摘要`).not.toBe('');
    }
  });

  it('摘要里没有缩进实体或行内标记的残渣', () => {
    for (const doc of docs) {
      expect(doc.summary, `${doc.slug} 的摘要带着 &emsp; 之类的字面量`).not.toMatch(/&(?:emsp|ensp|nbsp|thinsp);/);
      expect(doc.summary).not.toMatch(/[`*_~]/);
    }
  });

  it('slug 不带排序序号（序号只用于排序，不进 URL）', () => {
    const prefixed = docs.filter((doc) => /^\d+[-_]/.test(doc.slug)).map((doc) => doc.slug);
    expect(prefixed, `这些 slug 把序号带进 URL 了：${prefixed.join(', ')}`).toEqual([]);
  });

  it('slug 唯一', () => {
    const slugs = docs.map((doc) => doc.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

describe('findSiteDoc：取件口', () => {
  it('索引里的每一条都能取到正文（序号前缀的文件曾在这里断过）', () => {
    for (const doc of docs) {
      const hit = findSiteDoc(doc.slug.split('/'));
      expect(hit, `${doc.slug} 在索引里但取不到正文`).not.toBe(null);
      expect(hit!.markdown.length).toBeGreaterThan(0);
      expect(hit!.entry.slug).toBe(doc.slug);
    }
  });

  it('转义后的 slug 也认得（URL 里是百分号编码）', () => {
    const doc = docs[0];
    const encoded = doc.slug.split('/').map(encodeURIComponent);
    expect(findSiteDoc(encoded)?.entry.slug).toBe(doc.slug);
    expect(findSiteDoc(encoded.map(decodeURIComponent))?.entry.slug).toBe(doc.slug);
  });

  it('越界与畸形的 slug 一律 null（不拼路径、不读文件）', () => {
    const bad = [
      [],
      ['..'],
      ['..', '..', 'package.json'],
      ['/etc/passwd'],
      ['不存在的文档'],
      [''],
    ];
    for (const slug of bad) {
      expect(findSiteDoc(slug), `slug ${JSON.stringify(slug)} 不该命中`).toBe(null);
    }
  });
});
