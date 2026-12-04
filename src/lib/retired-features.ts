// ─────────────────────────────────────────────────────────────────────────────
// retired-features.ts — 已退役功能的**唯一路径清单**（零 import，Edge 中间件可用）
//
// 本站把 raricy 的鱼干、练手盘、签到、每日一言、玩具区与故事区整体移出产品：
// 代码与数据库保留（将来要恢复不必重写），但页面与接口对用户一律 410 Gone。
//
// 【为什么是 410 而不是 404】410 明确说「这里曾经有、现在退役了」，与「路径打错」
// 区分得开；对旧书签和旧脚本都更诚实。中间件是**唯一**的退役闸 —— 页面与 API
// 各自再写一遍，迟早漏掉一条（例如 `/api/blogs/:id/feed` 这种不在 `/api/fish` 前缀下
// 的鱼干写口）。
//
// 【为什么不删路由文件】路由仍被单测直接 import（测试绕过中间件），保留代码让
// service 层继续受测试保护；用户侧只由这张表挡住。
// ─────────────────────────────────────────────────────────────────────────────

/** 退役页面前缀：`/x` 与 `/x/…` 都算。 */
export const RETIRED_PAGE_ROOTS = [
  '/fish',
  '/game',
  '/checkin',
  '/quotes',
  '/story',
  '/favorite/quotes',
  '/admin/daily-quotes',
] as const;

/** 退役 API 前缀。`/api/:path*` 由中间件统一匹配，这里只管“哪些属于退役功能”。 */
export const RETIRED_API_ROOTS = [
  '/api/fish',
  '/api/checkin',
  '/api/daily-quotes',
  '/api/game',
  '/api/poster/collect',
] as const;

/** 不在前缀下、但要一起退役的接口（正则）。 */
const RETIRED_API_PATTERNS: readonly RegExp[] = [
  // 投喂小鱼干：鱼干功能已退役，写口与投喂者名单都不能留成旁路
  /^\/api\/blogs\/[^/]+\/feed$/,
  /^\/api\/blogs\/[^/]+\/feeders$/,
];

/** 退役的开发者文档 slug（/docs 正文仍可读代码，但站点入口与 sitemap 不再列）。 */
export const RETIRED_DOC_SLUGS: ReadonlySet<string> = new Set([
  'bot/checkin-bot',
  'bot/fish-bank-example',
  'bot/fish-bot',
  'bot/trade-bot',
  'daily-quote',
  'guide/story-module',
  'guide/每日一言使用指南',
  'plan/story-editorial-design',
  'plan/story-rebuild-plan',
  'plan/story-review-tooling',
  'archive/daily-quote-refactor-plan',
  'archive/daily-quote-repair-plan',
]);

export const RETIRED_MESSAGE = '该功能已退役。';

function stripTrailingSlash(p: string): string {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

function underRoot(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

/** 这条请求路径是否属于已退役功能（页面或 API）。 */
export function isRetiredPath(pathname: string): boolean {
  const p = stripTrailingSlash(pathname);
  if (RETIRED_PAGE_ROOTS.some((root) => underRoot(p, root))) return true;
  if (RETIRED_API_ROOTS.some((root) => underRoot(p, root))) return true;
  return RETIRED_API_PATTERNS.some((pattern) => pattern.test(p));
}

/** 这份开发者文档是否已随功能退役。 */
export function isRetiredDocSlug(slug: string): boolean {
  return RETIRED_DOC_SLUGS.has(slug);
}
