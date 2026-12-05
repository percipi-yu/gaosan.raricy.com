// 文章分享卡片（OG 图）—— src/lib/og-render.ts 的 buildBlogOgSvg / ogTextLayout。
//
// 【为什么值得单独测】这张图**没人会去肉眼看**：它是给微信 / QQ / Twitter 的抓取器
// 看的，生成错了站内一点症状都没有（页面照常、接口照常 200）。而它有两个**只在这张图
// 上**才存在的失败模式：
//
//   1. 纵向越界。初版把标题基线写死成 392、行高 78，结果 2 行标题 + 2 行摘要时摘要
//      正好落在页脚分隔线的位置上 —— 渲染出来是三行字叠在一起。当时「产物是张合法
//      PNG」的断言全绿，因为叠字不影响 PNG 的合法性。所以这里按**最坏情况**断几何。
//   2. 动态文本未转义 → sharp 直接抛（或更糟，把用户输入当 SVG 结构执行）。铁律四。
//
// 顺带钉住两条**刻意的缺失**：不放二维码、不画任何计数（理由见 og-render.ts 文件头）——
// 它们不是「还没做」，是决定不做，所以要能被改动绊住。

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  OG_DESC_MAX_LINES,
  OG_HEIGHT,
  OG_LAYOUT,
  OG_TITLE_MAX_LINES,
  OG_WIDTH,
  buildBlogOgSvg,
  estimatedEm,
  ogTextLayout,
} from '@/lib/og-render';

const base = {
  title: '一篇普通文章的标题',
  description: '摘要',
  author: 'raricy',
  date: '2026-09-19',
  avatarDataUri: '',
};

const build = (over: Partial<typeof base> = {}) => buildBlogOgSvg({ ...base, ...over });

/** 把 SVG 里所有 `<text>` 的 y 值抠出来（用于几何断言）。 */
function textBaselines(svg: string): number[] {
  return [...svg.matchAll(/<text [^>]*\by="([\d.]+)"/g)].map((m) => Number(m[1]));
}

describe('版式：纵向不许越界', () => {
  it('最坏情况（2 行标题 + 2 行摘要）的最后一条基线不压到页脚分隔线', () => {
    const pos = ogTextLayout(OG_TITLE_MAX_LINES, OG_DESC_MAX_LINES);
    const lastDescBaseline =
      pos.descBaseline + (OG_DESC_MAX_LINES - 1) * OG_LAYOUT.descLineHeight;
    const visualBottom = lastDescBaseline + OG_LAYOUT.descSize * OG_LAYOUT.descender;

    // 这就是初版踩的那个坑：摘要与页脚分隔线叠在一起。
    expect(visualBottom, '摘要下沿必须在页脚分隔线之上').toBeLessThan(OG_LAYOUT.footerRule);
    // 别只擦着边过 —— 不同中文字体的下沿略有差异，留出一行摘要的余量
    expect(OG_LAYOUT.footerRule - visualBottom).toBeGreaterThan(OG_LAYOUT.descLineHeight);
  });

  it('理论上限（标题与摘要都填满行数）在**真实产物**里也装得下', () => {
    // 上面那条断的是 ogTextLayout() 这个派生函数。这条断的是**渲染出来的 SVG 本身** ——
    // 两者缺一不可：若有人绕开 ogTextLayout 在 buildBlogOgSvg 里写死一条基线，
    // 只断派生函数的那条会照样绿，而图上已经叠字了。
    const svg = build({ title: '啊'.repeat(200), description: '啊'.repeat(500) });
    const pos = ogTextLayout(OG_TITLE_MAX_LINES, OG_DESC_MAX_LINES);
    const lines = textBaselines(svg).filter(
      (y) => y >= OG_LAYOUT.bandTop && y <= OG_LAYOUT.bandBottom
    );

    // 标题 2 行 + 摘要 2 行 = 正文区 4 条基线
    expect(lines.length).toBe(OG_TITLE_MAX_LINES + OG_DESC_MAX_LINES);
    expect(pos.titleBaseline).toBeLessThan(pos.descBaseline);

    // 最后一条是摘要的最后一行 —— 它的**下沿**（不是基线）要离页脚分隔线还有一行余量。
    const lastBaseline = Math.max(...lines);
    const visualBottom = lastBaseline + OG_LAYOUT.descSize * OG_LAYOUT.descender;
    expect(visualBottom, '摘要下沿必须在页脚分隔线之上').toBeLessThan(OG_LAYOUT.footerRule);
    expect(
      OG_LAYOUT.footerRule - visualBottom,
      '别擦着边过 —— 不同中文字体的下沿略有差异'
    ).toBeGreaterThan(OG_LAYOUT.descLineHeight);
  });

  it('短标题不会顶到作者行上（整块居中，两端都留白）', () => {
    const pos = ogTextLayout(1, 0);
    const capTop = pos.titleBaseline - OG_LAYOUT.titleSize * OG_LAYOUT.ascender;
    expect(capTop, '标题字顶要在作者行下方').toBeGreaterThan(
      OG_LAYOUT.avatarCy + OG_LAYOUT.avatarSize / 2
    );
  });

  it('页脚位置**固定** —— 内容多少都同一处（不会随标题行数漂移）', () => {
    const short = build({ title: '短', description: '' });
    const long = build({ title: '啊'.repeat(200), description: '啊'.repeat(500) });
    // 页脚品牌行随站点改名（raricy 的「聪明山 · raricy.com」→ 本站「高三：？ · gaosan.raricy.com」）。
    // ⚠️ 必须带「 · 域名」：画报顶部那行才是纯站名，只写站名会让这条正则同时命中
    // 品牌行（y≈80）与页脚，于是「页脚固定在 footerBaseline」这件事再也验不出来。
    const footerOf = (svg: string) =>
      [...svg.matchAll(/<text [^>]*y="([\d.]+)"[^>]*>高三：？ · gaosan\.raricy\.com<\/text>/g)].map((m) =>
        Number(m[1])
      );
    expect(footerOf(short)).toEqual([OG_LAYOUT.footerBaseline]);
    expect(footerOf(long)).toEqual([OG_LAYOUT.footerBaseline]);
  });
});

describe('产物形状', () => {
  it('是合法 SVG，且声明的尺寸与 OG 常量一致（metadata 那边靠这两个数）', () => {
    const svg = build();
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain(`width="${OG_WIDTH}" height="${OG_HEIGHT}"`);
    expect(svg).toContain(`viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}"`);
    // 上面那条只比「SVG 用了常量」，常量本身与页面 metadata 的字面量是否一致没人钉：
    // 页面里另写一套 2400×1260，改常量不会红（R3-187 ③）。这里直接对页面源码做对账。
    // 注意：OG_WIDTH/HEIGHT 是**逻辑**尺寸（1200×630），页面按 density=2x 声明 2 倍字节。
    expect(OG_WIDTH).toBe(1200);
    expect(OG_HEIGHT).toBe(630);
    const page = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/app/blog/[id]/page.tsx'),
      'utf8'
    );
    expect(
      page,
      '页面 metadata 的 OG 字节尺寸与 OG_WIDTH×2 脱钩了（改海报尺寸要同步这里）'
    ).toContain(`width: ${OG_WIDTH * 2}`);
    expect(page).toContain(`height: ${OG_HEIGHT * 2}`);
  });

  it('比例约等于 1.91:1（各平台通用比例）', () => {
    expect(OG_WIDTH / OG_HEIGHT).toBeCloseTo(1.91, 1);
  });

  it('不画二维码 —— 它渲染在链接旁边，扫码是冗余的，而「图好看但扫不出来」是个多余的故障面', () => {
    // 二维码卡片会画出上百个小 <rect>。这里钉**精确数量**而不是 <10：旧写法在删掉
    // 占位块后仍是 3 而通过（R3-187 ③）。改版式（增减一块）时请同步这两个数，并确认
    // 没有把二维码/计数画进来。
    const noAvatar = (build().match(/<rect /g) ?? []).length;
    const withAvatar = (build({ avatarDataUri: 'data:image/png;base64,AAAA' }).match(/<rect /g) ?? [])
      .length;
    expect(noAvatar, '无头像版式应为 5 个 <rect>（背景/占位/装饰）').toBe(5);
    expect(withAvatar, '有头像版式应为 6 个 <rect>（头像裁切/背景/装饰）').toBe(6);
  });

  it('不画任何计数（点赞 / 投喂 / 评论）—— 对外视图本就不给站外读者看这些数字', () => {
    const svg = build({ title: '标题', description: '摘要' });
    for (const word of ['获赞', '投喂', '评论']) {
      expect(svg, `卡片上不该出现「${word}」`).not.toContain(word);
    }
  });

  it('头像：有 dataUri 时恰好一张 <image>，没有时不留空洞（画占位块）', () => {
    const noAvatar = build({ avatarDataUri: '' });
    expect((noAvatar.match(/<image /g) ?? []).length).toBe(0);
    // 没有头像时要有占位矩形撑住版面高度
    expect((noAvatar.match(/<rect /g) ?? []).length).toBeGreaterThanOrEqual(3);

    const withAvatar = build({ avatarDataUri: 'data:image/png;base64,AAAA' });
    expect((withAvatar.match(/<image /g) ?? []).length).toBe(1);
  });
});

describe('动态文本转义（铁律四）', () => {
  it('标题里的 XML 元字符被转义，进不了 SVG 结构', () => {
    const svg = build({ title: '<script>alert(1)</script> & "quoted"' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('&amp;');
    expect(svg).toContain('&quot;');
  });

  it('控制字符被剥掉（简介里粘进一个 \\x00 会让 sharp 直接抛）', () => {
    const svg = build({ author: 'ra\u0000ricy\u0007', description: '摘\u0001要' });
    expect(svg).not.toMatch(/[\u0000\u0007\u0001]/);
    expect(svg).toContain('raricy');
  });
});

describe('折行', () => {
  it('标题上限（30 字 CJK）用两行装得下，不会提前截断', () => {
    const title = '啊'.repeat(30);
    const svg = build({ title });
    // estimatedEm 是 text() 用的同一把尺子；30em 分成两行各 15em < 17.8em
    expect(estimatedEm(title) / 2).toBeLessThan(17.8);
    expect(svg, '刚好 30 字不该出现省略号').not.toContain('…');
  });

  it('超长标题在第二行截断加省略号（不会溢出卡片）', () => {
    const svg = build({ title: '啊'.repeat(200) });
    expect(svg).toContain('…');
  });

  it('摘要为空时不画摘要行，标题块整体上移（不 reserving 空白）', () => {
    const withDescSvg = build({ title: '一个挺长的标题'.repeat(3), description: '摘要文字' });
    const noDescSvg = build({ title: '一个挺长的标题'.repeat(3), description: '' });
    const withDesc = textBaselines(withDescSvg);
    const noDesc = textBaselines(noDescSvg);
    // 正文区（页脚分隔线以上）的行数：带摘要多一行
    const bodyLines = (ys: number[]) =>
      ys.filter((y) => y > OG_LAYOUT.bandTop && y < OG_LAYOUT.footerRule).length;
    expect(bodyLines(withDesc)).toBe(bodyLines(noDesc) + 1);
    // 不只数行数：摘要文案确实画在标题块与页脚之间，且无摘要时根本不出现该文案
    // （R3-187 ③：旧断言只比行数，版式把摘要画到页脚外仍会通过）。
    expect(withDescSvg).toContain('摘要文字');
    expect(noDescSvg).not.toContain('摘要文字');
    const descBaseline = [...withDescSvg.matchAll(/<text [^>]*\by="([\d.]+)"[^>]*>摘要文字/g)]
      .map((m) => Number(m[1]))[0];
    expect(descBaseline).toBeGreaterThan(OG_LAYOUT.bandTop);
    expect(descBaseline).toBeLessThan(OG_LAYOUT.footerRule);
  });
});
