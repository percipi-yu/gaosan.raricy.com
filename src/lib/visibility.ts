// ─────────────────────────────────────────────────────────────────────────────
// visibility.ts — 内容可见性的**唯一词表**（零依赖，服务端与客户端共用）
//
// 【四档，两种性质】按设计文档：
//   link      = 凭链接可读（只有拿到这段 URL 的人能打开）
//   volunteer = 仅志愿者及以上
//   core      = 仅核心用户及以上
//   public    = 公开（进目录 / 搜索 / sitemap）
//
// 后三档是**角色维度**（谁的档位够），link 不是：它由「手里有没有这串 URL」授予，
// 与角色无关 —— 所以 `canReadVisibility('link', 任何角色)` 恒 false，任何
// `visibility in readableVisibilities(role)` 的查询天然排除它（列表、后台、收藏夹、
// 搜索、sitemap 全都不用另写一行）。放行 link 的只有**持有 URL 的读口**：
// blog-service 的 readScopeWhere（详情页 / 评论 / 点赞 / 投喂都走它）。
//
// 【为什么 link 被加回来】本站早期刻意没有「凭链接可读」，理由是「判据从档位换成
// 谁拿到 URL，而 URL 会被转发」。2026-11 站长要求加回来，用在**提问**上：题主愿意
// 把问题给某几个人看，但不想让它出现在任何列表里（连管理员也不该在后台捡到标题）。
// 代价照旧存在（链接被转发 = 读者扩大），所以它不进任何索引、也不参与「对外发布」
// 的计数；管理端读的是位置而不是权限（想知道某篇是什么，得先有那条链接）。
//
// 【为什么还要单独禁「不等于最窄档」的写法】见 tests/unit/blog-visibility-guard.test.ts：
// 那种写法在加第五档时会静默把新档一起放出去，而「放出去」不可逆。
//
// 【顺序】数组按「可达性由窄到宽」排列，这个顺序就是表单选项的顺序。
//
// blog-visibility.ts 是**本文件的薄适配层**（保留文章域的导出名，调用点不用改）。
// kb-visibility.ts 不是纯适配层：知识库只有 core / public 两档（没有「仅志愿者及以上」
// 也没有「凭链接」），它在本文件之上收窄词表，判定仍复用这里的 canReadVisibility ——
// 两个域共用一份判定，才不会出现「同一条内容在列表页与详情页结论不同」。
// ─────────────────────────────────────────────────────────────────────────────

export const VISIBILITIES = ['link', 'volunteer', 'core', 'public'] as const;

export type Visibility = (typeof VISIBILITIES)[number];

/** 凭链接可读那一档的名字。**它不由角色授予**，别塞进任何角色比较里。 */
export const LINK_VISIBILITY = 'link';

/** 由角色授予的三档（`readableVisibilities` 的取值域，也是后台列表的取值域）。 */
export const ROLE_VISIBILITIES = ['volunteer', 'core', 'public'] as const;

/**
 * 档位序数：与 `src/lib/auth.ts` 的 `ROLE_RANK` 必须是同一张表。
 *
 * 那份拖着 prisma 进不了客户端包，所以这里复制了一份**数值**而不是 import。
 * 改任一处都要同步另一处（`src/lib/auth.ts` 的 ROLE_RANK 注释里也是这么写的）。
 * 未知角色按 `user`（0）处理 —— 宁可少给权限，不可多给。
 *
 * ⚠️ `link` 不在这张表里：它不是角色档位（见文件头）。
 */
export const VISIBILITY_ROLE_RANK: Record<string, number> = {
  user: 0,
  core: 1,
  volunteer: 2,
  admin: 3,
  owner: 4,
};

/**
 * 每一档要求的最低角色；`public` 不要求登录，用 null 表示。
 *
 * `Record<Exclude<Visibility,'link'>>` 是刻意的：link 没有「最低角色」这个概念，
 * 把它写进这张表会诱使人拿它做角色比较（那必然判错）。加档时 tsc 仍会当场报错。
 */
export const VISIBILITY_MIN_ROLE: Record<Exclude<Visibility, 'link'>, string | null> = {
  volunteer: 'volunteer',
  core: 'core',
  public: null,
};

/** 人话标签（表单选项、详情页说明、变更明细共用）。 */
export const VISIBILITY_LABEL: Record<Visibility, string> = {
  link: '凭链接可读',
  volunteer: '仅志愿者及以上',
  core: '仅核心用户及以上',
  public: '公开',
};

/** 列表卡片上的短标记（标签塞不进一个小胶囊）。 */
export const VISIBILITY_BADGE: Record<Visibility, string> = {
  link: '链接',
  volunteer: '志愿者+',
  core: '核心+',
  public: '公开',
};

/** 表单里的一句话解释。四张表都是穷尽 Record：加档时 tsc 当场报错。 */
export const VISIBILITY_DESCRIPTION: Record<Visibility, string> = {
  link: '只有拿到这段链接的人（以及你自己）能读到。它不会出现在任何列表、搜索或管理后台里；链接一旦被转发，拿到的人都能看。',
  volunteer: '只有志愿者与管理员能读到。适合涉及他人隐私或不宜公开的内容。',
  core: '所有核心用户、志愿者与管理员能读到，游客看不到。',
  public: '游客也能读到，并进入公开目录与站内搜索。',
};

/**
 * 对外（含游客）可见的档位。
 *
 * 只有 public —— 「core 以上」也要登录，所以它不是「对外可见」。
 * ⚠️ `link` 也**不算**对外可见：游客拿到链接能读，但它不进公开目录 / sitemap / 搜索，
 *    也不该被当成「对外发布」。判对外可见**只能**用这份清单，绝不写
 *    `visibility !== 'volunteer'`（加档会静默放出去）。
 */
export const EXTERNAL_VISIBILITIES = ['public'] as const;

/** 可被列举 / 索引的档位（sitemap 与公开列表共用）。 */
export const INDEXABLE_VISIBILITIES = ['public'] as const;

/**
 * 历史档位名 → 现行标签。只用于**读历史记录**（`blog_visibility_logs` 里躺着改名前
 * 写下的值），不参与任何判定。
 *
 * ⚠️ `link` 曾经在这里（raricy 的「凭链接可读」被迁移 48 改写成了 core）—— 现在它是
 * **现行档位**，不在本表里。历史日志里的 'link' 由 `isVisibility` 命中、显示成现行
 * 标签「凭链接可读」：那正是它当年做的事，不算骗人。
 */
export const LEGACY_VISIBILITY_LABEL: Record<string, string> = {
  internal: '仅站内可见（旧档）',
};

export function isVisibility(raw: unknown): raw is Visibility {
  return typeof raw === 'string' && (VISIBILITIES as readonly string[]).includes(raw);
}

/** 这一档是不是「凭链接可读」—— 读口据此放行**持有 URL 的人**（与角色无关）。 */
export function isLinkVisibility(raw: unknown): boolean {
  return raw === LINK_VISIBILITY;
}

/**
 * 解析提交上来的可见性。
 *
 * 缺省 → `'core'`：缺省必须取保守那一档，不能让没带字段的请求把内容默认公开出去
 * （`link` 虽然不会被列举，但它是「已发布」的语义，缺省不该落到它上面）。
 * 非白名单值（含历史档名 `internal`）→ null，由调用方报 400，**不静默丢弃**：
 * 一个还在发旧值的调用方必须当场被告知，而不是让它以为自己改对了。
 */
export function parseVisibility(raw: unknown): Visibility | null {
  if (raw === undefined || raw === null || raw === '') return 'core';
  return isVisibility(raw) ? raw : null;
}

/**
 * 当前查看者能否**凭角色**读这一档。唯一的角色判定入口。未知值按最严处理（false）。
 *
 * `link` 恒 false：它不由角色授予（见文件头）。需要放行「凭链接」的读口请显式调
 * `isLinkVisibility` —— 那样每一处放行都能被 grep 出来，而不是藏在角色表里。
 */
export function canReadVisibility(
  visibility: string,
  viewerRole: string | null | undefined
): boolean {
  if (!isVisibility(visibility)) return false;
  if (visibility === LINK_VISIBILITY) return false;
  const min = VISIBILITY_MIN_ROLE[visibility];
  if (min === null) return true;
  const have = VISIBILITY_ROLE_RANK[viewerRole ?? 'user'] ?? 0;
  return have >= (VISIBILITY_ROLE_RANK[min] ?? 0);
}

/** 该查看者**凭角色**能读的全部档位（喂给 prisma 的 `where in`）。游客只拿到 public。 */
export function readableVisibilities(
  viewerRole: string | null | undefined
): Visibility[] {
  return VISIBILITIES.filter((v) => canReadVisibility(v, viewerRole));
}

/**
 * 任意可见性值的**人话标签**，含历史档名；都不认识就原样返回。
 *
 * 读侧（列表卡片、变更明细、审计）用它，而不是直接查 `VISIBILITY_LABEL` ——
 * 后者遇到历史值会渲染成 `undefined`。
 */
export function visibilityLabelOf(raw: string | null | undefined): string {
  if (!raw) return '';
  if (isVisibility(raw)) return VISIBILITY_LABEL[raw];
  return LEGACY_VISIBILITY_LABEL[raw] ?? raw;
}
