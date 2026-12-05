// ─────────────────────────────────────────────────────────────────────────────
// og-render.ts — 文章分享卡片（OG 图）的 SVG 构造与光栅化
//
// 只服务 `/api/og/blog/[id]`：把标题 / 摘要 / 作者 / 日期排成一张 1200×630 的横版卡片，
// 再由 sharp 按 2× 光栅化成 2400×1260 的 PNG。
//
// 【为什么走 sharp 而不是 next/og 的 ImageResponse/Satori】字体。Satori **不读系统字体栈**，
// 中文必须自带一份字体二进制（Noto Sans SC 一个字重全量约 10MB，还要按需子集化 →
// 一个新构建步骤 + 一份新资产）。那等于凭空造出**第二条字体管线**，而本站的字体约束
// 已经写在 docs/deploy.md 与 `npm run diagnose` 的探针里。走 sharp = 一条字体管线、
// 一份部署要求、一个探针；Satori 的失败样子（豆腐块）不在探针覆盖范围内。
//
// 【铁律：动态文本一律转义】标题 / 摘要 / 作者名用户可控，少转义一个 `<` 就能让整张图
// 渲染失败（sharp 直接抛），或更糟 —— 把用户写的东西当成 SVG 结构执行。本文件唯一的
// 文本出口是 text/pill → t() → escapeXml(stripControlChars)，由结构保证。
//
// 【刻意不画二维码、不画任何计数】卡片渲染在链接旁边，扫码没有意义；点赞/评论数属于
// 站内信息，不该从卡片漏给站外读者。这是决定不做，不是还没做。
// ─────────────────────────────────────────────────────────────────────────────

import sharp from 'sharp';
import { resolveAvatar } from '@/lib/avatar';
import { ymd } from '@/lib/format';

/** 逻辑坐标 → 实际像素的倍率（2× 高清）。 */
const OG_DENSITY = 144;

/**
 * 中文字体栈 —— 服务器缺这些字体时**整张卡片的文字都会变成豆腐块**。
 * 部署要求见 docs/deploy.md；`npm run diagnose` 有探针会提前告警。
 */
const FONT =
  "'Noto Sans SC','Source Han Sans SC','Source Han Sans CN','WenQuanYi Micro Hei'," +
  "'Microsoft YaHei','PingFang SC','Hiragino Sans GB',sans-serif";

/** OG 卡片逻辑宽度（1.91:1，各平台通用比例）。 */
export const OG_WIDTH = 1200;
/** OG 卡片逻辑高度。 */
export const OG_HEIGHT = 630;

/** 左右内边距。 */
const OG_PAD = 64;

// ── 配色（与站点主题同一套深蓝）─────────────────────────────────────────────

const OG_THEME = {
  bg: ['#0B1220', '#152A4A', '#0B1220'],
  glow: '#2563EB',
  brand: '#E8EEF9',
  title: '#F4F8FF',
  muted: '#8FA2BC',
  faint: '#5C6B82',
  ring: 'rgba(96,165,250,0.55)',
  chipBg: 'rgba(96,165,250,0.16)',
  chipFg: '#BFDBFE',
} as const;

// ── 文本工具 ────────────────────────────────────────────────────────────────

/**
 * 去掉 XML 1.0 不允许的控制字符（保留 \t 与 \n）—— 简介里粘进一个 \x00
 * 就能让整张图渲染失败。**故意不写成正则**：控制字符的字面量会让整个源文件
 * 变成「二进制文件」，grep / diff 从此都不好使。
 */
export function stripControlChars(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    const isControl = code < 0x20 ? ch !== '\t' && ch !== '\n' : code === 0x7f;
    if (!isControl) out += ch;
  }
  return out;
}

/** XML 转义。**任何进入 SVG 的动态文本都必须过这一道。** */
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 转义 + 去控制字符的合体，进 SVG 的文本一律用它。 */
function t(s: string): string {
  return escapeXml(stripControlChars(s));
}

/**
 * 估算一个字符占几个 em。SVG 没有自动断行，只能按字宽估算 ——
 * 中日韩全角按 1em，ASCII 按 0.55em，其余按 0.8em。够排版用，不追求精确。
 */
function charEm(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c <= 0x7f) return 0.55;
  if (
    (c >= 0x2e80 && c <= 0x9fff) || // 中日韩部首 / 假名 / 汉字
    (c >= 0x3000 && c <= 0x303f) || // 中日韩标点
    (c >= 0xac00 && c <= 0xd7af) || // 谚文
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xff00 && c <= 0xffef) // 全角形式
  ) {
    return 1;
  }
  return 0.8;
}

/**
 * 一段文本占几个 em（排版的唯一度量）。**导出是为了让用例能用同一把尺子去断言
 * 「放得下」** —— 用例里另抄一份估算规则就等于把度量变成了两份真相。
 */
export function estimatedEm(s: string): number {
  return Array.from(s).reduce((n, c) => n + charEm(c), 0);
}

/**
 * 按估算字宽折行；超过 maxLines 时在最后一行截断加省略号。
 * maxEm 是「以字号为单位的可用宽度」—— 字号 24、可用 560px 就是 560/24 ≈ 23。
 */
export function wrapText(input: string, maxEm: number, maxLines = Infinity): string[] {
  const all: string[] = [];
  let cur = '';
  let curEm = 0;
  const flush = () => {
    all.push(cur);
    cur = '';
    curEm = 0;
  };
  for (const ch of Array.from(input)) {
    if (ch === '\n') {
      flush();
      continue;
    }
    const em = charEm(ch);
    if (curEm + em > maxEm && cur) flush();
    cur += ch;
    curEm += em;
  }
  flush();

  if (all.length <= maxLines) return all;

  const kept = all.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && estimatedEm(last) + 1 > maxEm) {
    last = Array.from(last).slice(0, -1).join('');
  }
  kept[maxLines - 1] = last + '…';
  return kept;
}

// ── 图形片段 ────────────────────────────────────────────────────────────────

/** 数值格式化：SVG 里不需要 15 位小数，短一点也让产物可读。 */
function round(n: number, digits = 2): number {
  return Number(n.toFixed(digits));
}

/**
 * 站点 logo（以 (cx,cy) 为中心、边长 size）—— `public/static/img/favicon.png` 的**矢量复刻**。
 *
 * 不嵌那张 60KB 的 PNG，理由有三：矢量在任何尺寸都清晰（OG 图要按 2× 光栅化）、
 * SVG 体积小得多、且**不依赖 public/ 在运行时读得到**（`output: 'standalone'` 部署下
 * public/ 是要另外拷的，用 fs 去读它在生产上是个隐患）。
 *
 * 几何是量出来的：原图 200×200，四个形状的包围盒与取色见下（改 favicon 时要同步）。
 */
export function siteLogo(cx: number, cy: number, size: number): string {
  const s = size / 200;
  return (
    `<g transform="translate(${round(cx - size / 2)},${round(cy - size / 2)}) scale(${round(s, 5)})">` +
    `<circle cx="67.5" cy="72.5" r="47" fill="#63BCFC"/>` + // 大蓝圆
    `<circle cx="149" cy="48" r="22.5" fill="#FB797C"/>` + // 小红圆
    `<path d="M135 86 L168 144 L102 144 Z" fill="#FFDB6F"/>` + // 黄三角
    `<rect x="46" y="135" width="46" height="46" fill="#36CEBC"/>` + // 青方块
    `</g>`
  );
}

/** 圆角矩形。 */
function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  rx = 0,
  extra = ''
): string {
  return `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="${round(rx)}" fill="${fill}"${extra}/>`;
}

/** 文本行（anchor 默认居中）。 */
function text(
  x: number,
  y: number,
  content: string,
  size: number,
  fill: string,
  weight = 400,
  anchor = 'middle',
  letterSpacing = 0
): string {
  const ls = letterSpacing ? ` letter-spacing="${letterSpacing}"` : '';
  return (
    `<text x="${round(x)}" y="${round(y)}" text-anchor="${anchor}" font-size="${size}" ` +
    `font-weight="${weight}" fill="${fill}"${ls}>${t(content)}</text>`
  );
}

/** 药丸徽章（居中于 cx，垂直中心 cy）。 */
function pill(
  cx: number,
  cy: number,
  label: string,
  size: number,
  bg: string,
  fg: string
): string {
  const w = estimatedEm(label) * size + size * 1.6;
  const h = size * 1.9;
  return (
    rect(cx - w / 2, cy - h / 2, w, h, bg, h / 2) +
    text(cx, cy + size * 0.36, label, size, fg, 500)
  );
}

/** 头像：8% 圆角（站点约定，不用 50%）+ 描边环 + 裁剪。 */
function avatarBlock(
  dataUri: string,
  clipId: string,
  cx: number,
  cy: number,
  size: number,
  ring: string
): string {
  const x = cx - size / 2;
  const y = cy - size / 2;
  const r = size * 0.08;
  return (
    `<clipPath id="${clipId}"><rect x="${round(x)}" y="${round(y)}" width="${size}" height="${size}" rx="${round(r)}"/></clipPath>` +
    rect(x - 3, y - 3, size + 6, size + 6, 'none', r + 3, ` stroke="${ring}" stroke-width="3"`) +
    // href 与 xlink:href 同时给：新版 librsvg 认前者，老版本只认后者
    `<image href="${dataUri}" xlink:href="${dataUri}" x="${round(x)}" y="${round(y)}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`
  );
}

/** 背景渐变定义。 */
function defs(): string {
  const c = OG_THEME;
  return (
    `<defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">` +
    `<stop offset="0%" stop-color="${c.bg[0]}"/>` +
    `<stop offset="55%" stop-color="${c.bg[1]}"/>` +
    `<stop offset="100%" stop-color="${c.bg[2]}"/>` +
    `</linearGradient>` +
    `<radialGradient id="glow" cx="0.5" cy="0.2" r="0.75">` +
    `<stop offset="0%" stop-color="${c.glow}" stop-opacity="0.42"/>` +
    `<stop offset="100%" stop-color="${c.glow}" stop-opacity="0"/>` +
    `</radialGradient>` +
    `</defs>`
  );
}

/** 收尾：把 body 装进固定尺寸的 <svg>（OG 卡片高度恒定，与内容多少无关）。 */
function finish(body: string[]): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" ` +
    `font-family="${FONT}">` +
    defs() +
    rect(0, 0, OG_WIDTH, OG_HEIGHT, 'url(#bg)') +
    rect(0, 0, OG_WIDTH, OG_HEIGHT, 'url(#glow)') +
    body.join('') +
    '</svg>'
  );
}

// ── 版式 ────────────────────────────────────────────────────────────────────

/**
 * 版面栅格。**所有纵向坐标都在这里，别在函数体里散着写。**
 *
 * ⚠️ 改动这些数字之前先跑 `tests/unit/og-card.test.ts` —— 那里按**最坏情况**
 * （2 行标题 + 2 行摘要）断言最后一条基线不会压到页脚分隔线上，而这条断言是有来历的：
 * 初版把标题基线硬写成 392、行高 78，2 行标题 + 2 行摘要时摘要正好落在页脚线的位置上，
 * 渲染出来是三行字叠在一起（样张肉眼可见，但「是张合法 PNG」的断言全绿）。
 */
export const OG_LAYOUT = {
  /** 品牌行（logo + 站名 + 域名）的文字基线 / logo 中心。 */
  brandBaseline: 80,
  brandLogoCy: 72,
  brandLogoSize: 36,
  /** 作者行：头像中心与边长。 */
  avatarCy: 170,
  avatarSize: 80,
  /** 标题：行高 / 字号。首行基线由 ogTextLayout() 算，不写死。 */
  titleLineHeight: 70,
  titleSize: 56,
  /** 标题**最后一条**基线 → 摘要首行基线 的间距。 */
  titleToDesc: 62,
  /** 摘要：行高 / 字号。 */
  descLineHeight: 40,
  descSize: 26,
  /** 页脚分隔线与页脚文字的基线。**固定** —— 内容多少都不改变它们。 */
  footerRule: 538,
  footerBaseline: 578,
  /** 标题块的上下留白带：从作者行下方到页脚分隔线上方。 */
  bandTop: 240,
  bandBottom: 514,
  /**
   * 字形下沿余量（基线往下这么多算「实际占到了这里」）。CJK 字体通常 ~0.12em，
   * 这里给 0.22em 的余量：宁可留白，也不要在不同中文字体下偶尔压线。
   */
  descender: 0.22,
  /** 字形上沿比例（基线往上这么多算字顶）—— 只用于把整块居中，不是精确度量。 */
  ascender: 0.8,
} as const;

/** 标题 / 摘要各自最多画几行。 */
export const OG_TITLE_MAX_LINES = 2;
export const OG_DESC_MAX_LINES = 2;

/**
 * 按**实际行数**算纵向排版。
 *
 * 把「标题 + 摘要」整块在 `bandTop`..`bandBottom` 之间**垂直居中**，而不是给标题写死
 * 一条基线。写死那版的毛病在两端都难看：短标题（一行）在中下部留一大块死白，
 * 长标题（两行 + 两行摘要）又把摘要顶到页脚线上。实测过 —— 初版就是后者，
 * 摘要与页脚分隔线叠在一起（样张肉眼可见，而「是张合法 PNG」的断言全绿）。
 *
 * 抽成函数是为了让单测能用**同一个算式**断言最坏情况不越界，而不是把几何抄第二遍。
 */
export function ogTextLayout(
  titleLines: number,
  descLines: number
): { titleBaseline: number; descBaseline: number } {
  const L = OG_LAYOUT;
  const span =
    (titleLines - 1) * L.titleLineHeight +
    (descLines > 0 ? L.titleToDesc + (descLines - 1) * L.descLineHeight : 0);
  const visualTop = L.titleSize * L.ascender;
  const visualBottom = (descLines > 0 ? L.descSize : L.titleSize) * L.descender;
  const blockH = visualTop + span + visualBottom;
  const titleBaseline = L.bandTop + (L.bandBottom - L.bandTop - blockH) / 2 + visualTop;
  return {
    titleBaseline,
    descBaseline: titleBaseline + (titleLines - 1) * L.titleLineHeight + L.titleToDesc,
  };
}

export interface BlogOgData {
  /** 文章标题（用户输入，经 escapeXml / stripControlChars）。 */
  title: string;
  /** 摘要。空串 = 不画那两行。 */
  description: string;
  /** 作者名。空串 = 不画。 */
  author: string;
  /** 日期（已格式化，如 '2026-09-19'）。空串 = 不画。 */
  date: string;
  /** data:image/png;base64,... 头像。空串 = 画一个占位方块。 */
  avatarDataUri: string;
}

/**
 * 文章分享卡片：品牌行 / 作者行 / 标题 / 摘要 / 页脚。
 *
 * **刻意不画任何计数**（点赞、投喂、评论）—— 对外视图本就不给站外读者看这些数字，
 * 卡片是它的一部分，凭什么从卡片漏出去。**刻意不放二维码**，理由见文件头。
 */
export function buildBlogOgSvg(data: BlogOgData): string {
  const c = OG_THEME;
  const L = OG_LAYOUT;
  const body: string[] = [];
  const left = OG_PAD;

  // 品牌行：站点 logo + 站名 + 域名
  body.push(siteLogo(left + 18, L.brandLogoCy, L.brandLogoSize));
  body.push(text(left + 48, L.brandBaseline, '高三：？', 30, c.brand, 600, 'start'));
  body.push(text(OG_WIDTH - OG_PAD, L.brandBaseline, 'gaosan.raricy.com', 24, c.faint, 400, 'end'));

  // 作者行：头像 + 作者名 + 日期 +「文章」胶囊
  if (data.avatarDataUri) {
    body.push(
      avatarBlock(data.avatarDataUri, 'og-av', left + L.avatarSize / 2, L.avatarCy, L.avatarSize, c.ring)
    );
  } else {
    // 没头像时画一个同尺寸的圆角占位，**不留空洞** —— 版面高度是按它算的
    body.push(
      rect(left, L.avatarCy - L.avatarSize / 2, L.avatarSize, L.avatarSize, c.chipBg, L.avatarSize * 0.08)
    );
  }
  const metaX = left + L.avatarSize + 22;
  if (data.author) body.push(text(metaX, L.avatarCy - 4, data.author, 30, c.title, 600, 'start'));
  if (data.date) body.push(text(metaX, L.avatarCy + 32, data.date, 22, c.muted, 400, 'start'));
  body.push(pill(OG_WIDTH - OG_PAD - 52, L.avatarCy, '文章', 22, c.chipBg, c.chipFg));

  // 标题 / 摘要：先各自折行，再**按实际行数**算纵向位置（整块居中）。
  // `wrapText` 的 maxEm 与 text() 用的是**同一把尺子**（estimatedEm）。
  // 标题上限 BLOG_TITLE_MAX = 30（CJK 30em），两行各 17.8em 装得下。
  const titleLines = wrapText(data.title, 17.8, OG_TITLE_MAX_LINES);
  const descLines = data.description.trim()
    ? wrapText(data.description.trim(), 38, OG_DESC_MAX_LINES)
    : [];
  const pos = ogTextLayout(titleLines.length, descLines.length);

  titleLines.forEach((line, i) => {
    body.push(
      text(left, pos.titleBaseline + i * L.titleLineHeight, line, L.titleSize, c.title, 700, 'start')
    );
  });
  descLines.forEach((line, i) => {
    body.push(
      text(left, pos.descBaseline + i * L.descLineHeight, line, L.descSize, c.muted, 400, 'start')
    );
  });

  // 页脚细线 + 站名。位置**固定** —— 标题行数与摘要有无都不改变它。
  body.push(
    `<line x1="${left}" y1="${L.footerRule}" x2="${OG_WIDTH - OG_PAD}" y2="${L.footerRule}" ` +
      `stroke="${c.faint}" stroke-width="1" stroke-opacity="0.4"/>`
  );
  body.push(text(left, L.footerBaseline, '高三：？ · gaosan.raricy.com', 24, c.faint, 400, 'start'));

  return finish(body);
}

// ── 光栅化 ──────────────────────────────────────────────────────────────────

/**
 * 头像转成可内嵌的 data URI。
 *
 * identicon 是 SVG：先光栅化成 PNG 再内嵌 —— librsvg 内嵌 SVG 的兼容性不值得赌，
 * 而且统一成 PNG 之后，SVG 与「站长手工放的 PNG 头像」走同一条路。
 */
async function avatarDataUri(userId: string): Promise<string> {
  const { buffer, contentType } = await resolveAvatar(userId);
  const png = contentType.startsWith('image/png')
    ? buffer
    : await sharp(buffer, { density: 288 }).resize(360, 360).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** SVG 字符串 → PNG 字节。 */
function rasterize(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg, 'utf8'), { density: OG_DENSITY }).png().toBuffer();
}

/**
 * 文章分享卡片（OG 图）。**可见性判定不在这里** —— 调用方（OG 路由）必须先过
 * `getExternallyVisibleBlog`，这里不做第二道防线。
 */
export async function renderBlogOg(blog: {
  title: string;
  description: string;
  author: string;
  createdAt: Date | null;
  authorId: string;
}): Promise<Buffer> {
  // ymd() 收 null/undefined 并回 null；卡片那边把空串当「不画日期」
  const svg = buildBlogOgSvg({
    title: blog.title,
    description: blog.description,
    author: blog.author,
    date: ymd(blog.createdAt) ?? '',
    // 头像内嵌成 data URI：OG 图是**自包含**的一张贴图，抓取器不会再去请求我们的接口。
    // 取不到头像（无头像 → identicon）也永远拿得到一张图，所以这里不需要 try/catch。
    avatarDataUri: await avatarDataUri(blog.authorId),
  });
  return rasterize(svg);
}
