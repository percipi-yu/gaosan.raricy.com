// ─────────────────────────────────────────────────────────────────────────────
// kb-service.ts — 知识库（本站把原来的故事区改造成知识库）
//
// 【唯一写口】投稿、改稿、审核、下架、软删、点赞都在本文件里完成；页面与 API 只做
// 鉴权与参数解析，不直接碰 kb_entries。审核动作与 AdminActionLog **同一事务**写入
// （logAdminActionTx），所以「谁在什么时候把哪条放出去了」永远查得到。
// 评论另有 kb-comment-service.ts（形态与 comment-service 对齐）。
//
// 【状态机】
//   pending --approve--> approved --retire--> retired
//   pending --reject--> rejected --改稿--> pending（revision +1，重审）
// 退回与下架必须给理由（`reason` 必填）；通过可空。
//
// 【可见性】只有 core / public 两档（知识库没有「仅志愿者及以上」，见 kb-visibility.ts）。
// 本文件负责把「状态 + 可见性 + 软删 + 查看者」合成一个 canView，别在页面里
// 再写一遍 —— 那种分叉的症状是「列表看不到、但直链能读」。
//
// 【时间】一律 nowForDb()（UTC+8 墙上时间贴 Z），不要用 new Date()。
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from 'node:crypto';
import { prisma } from './db';
import { nowForDb } from './db-time';
import { logAdminActionTx } from './admin-user-service';
import { sendNotification } from './notification-service';
import { validateContentForPublish } from './reactive/publish';
import { rateLimit, RULES } from './rate-limit';
import { frameUrlFor } from './frame-service';
import type { KbSort } from './kb-sort';
import { KB_CONTENT_MAX, KB_CONTENT_MIN, KB_PAGE_SIZE, KB_REASON_MAX, KB_SUMMARY_MAX, KB_TITLE_MAX } from './kb-limits';
import {
  canReadKbVisibility,
  parseKbVisibility,
  readableKbVisibilities,
  type KbVisibility,
} from './kb-visibility';
import type { Prisma } from '@prisma/client';

// 长度上限的唯一真相在 kb-limits.ts（零依赖，客户端表单也 import 它）。
// 这里重新导出，保持「从 kb-service 导常量」的既有写法可用。
export {
  KB_CONTENT_MAX,
  KB_CONTENT_MIN,
  KB_PAGE_SIZE,
  KB_REASON_MAX,
  KB_SUMMARY_MAX,
  KB_TITLE_MAX,
} from './kb-limits';

export const KB_STATUSES = ['pending', 'approved', 'rejected', 'retired'] as const;
export type KbStatus = (typeof KB_STATUSES)[number];

/** 人话标签（列表胶囊、我的投稿、审核队列共用）。穷尽 Record：加状态时 tsc 当场报错。 */
export const KB_STATUS_LABEL: Record<KbStatus, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已退回',
  retired: '已下架',
};

/** 审核队列可筛选的状态（只列真会有人在等的那几个）。 */
export const KB_REVIEW_FILTERS = ['pending', 'approved', 'rejected', 'retired'] as const;

/**
 * 目录排序。词表与解析在 `kb-sort.ts`（零依赖，客户端排序控件也用它）——
 * 这里只重新导出，保持服务端既有 import 路径可用。
 */
export { KB_SORTS, parseKbSort } from './kb-sort';
export type { KbSort } from './kb-sort';

export type KbErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'invalid'
  | 'bad_state'
  | 'content_unrenderable';

/** 类型化错误：route 用 `code` 折 HTTP 状态码，不靠比对错误文案。 */
export class KbError extends Error {
  constructor(readonly code: KbErrorCode, message: string) {
    super(message);
    this.name = 'KbError';
  }
}

/**
 * 错误码 → HTTP 状态码（route 与页面共用）。
 *
 * `bad_state` 折 409 而不是 400：它是「你手上那份是旧的」，
 * 客户端该刷新重试，与「参数不合法」是两件事。
 */
export function kbErrorStatus(code: KbErrorCode): number {
  switch (code) {
    case 'not_found':
      return 404;
    case 'forbidden':
      return 403;
    case 'bad_state':
      return 409;
    default:
      return 400;
  }
}

/** 服务端解析出的登录查看者（页面与 API 都从 getCurrentUser() 造出来）。 */
export interface KbViewer {
  id: string;
  role: string;
}

export interface KbListItem {
  id: string;
  title: string;
  summary: string;
  /** 正文命中的片段；非正文搜索时为 null（卡片回退到 summary）。 */
  snippet: string | null;
  visibility: KbVisibility;
  status: KbStatus;
  authorId: string;
  authorName: string;
  /** 头像框地址（到期判定已在服务层做完，见 frame-service.ts）。 */
  authorFrameUrl: string | null;
  categoryId: number | null;
  categoryName: string | null;
  likesCount: number;
  commentsCount: number;
  /** 这条知识允不允许匿名评论（作者可关；详情页据此决定给不给那个勾选项）。 */
  allowAnonymousComments: boolean;
  createdAt: Date;
  updatedAt: Date;
  reviewedAt: Date | null;
  reviewReason: string | null;
  revision: number;
}

export interface KbDetail extends KbListItem {
  /** 正文源码。渲染交给 read-render，本层不产出 HTML。 */
  content: string;
  syntaxVersion: string | null;
}

const LIST_SELECT = {
  id: true,
  title: true,
  summary: true,
  visibility: true,
  status: true,
  authorId: true,
  categoryId: true,
  likesCount: true,
  commentsCount: true,
  allowAnonymousComments: true,
  createdAt: true,
  updatedAt: true,
  reviewedAt: true,
  reviewReason: true,
  revision: true,
  author: {
    select: { username: true, equippedFrameKey: true, equippedFrameExpiresAt: true },
  },
  category: { select: { name: true, parent: { select: { name: true } } } },
} satisfies Prisma.KbEntrySelect;

type ListRow = Prisma.KbEntryGetPayload<{ select: typeof LIST_SELECT }>;

function toListItem(row: ListRow): KbListItem {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    snippet: null,
    // 库里的未知值（人工改库 / 迁移前的旧档）按最保守的 core 收口，页面照常能显示条目。
    visibility: parseKbVisibility(row.visibility) ?? 'core',
    status: (KB_STATUSES as readonly string[]).includes(row.status)
      ? (row.status as KbStatus)
      : 'pending',
    authorId: row.authorId,
    authorName: row.author.username,
    // 装备两列换成**判定后**的 frameUrl：原始列不流到渲染层（同 blog-service）。
    authorFrameUrl: frameUrlFor(row.author),
    categoryId: row.categoryId,
    categoryName: row.category
      ? row.category.parent
        ? `${row.category.parent.name} / ${row.category.name}`
        : row.category.name
      : null,
    likesCount: row.likesCount,
    commentsCount: row.commentsCount,
    allowAnonymousComments: row.allowAnonymousComments,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    reviewedAt: row.reviewedAt,
    reviewReason: row.reviewReason,
    revision: row.revision,
  };
}

/** 志愿者及以上。与 src/lib/auth.ts 的 hasVolunteerRights 同档（这里不能 import 它：
 *  它所在的模块拖着 next/headers，页面与测试都不该被那条依赖绑住）。 */
export function canReviewKb(role: string | null | undefined): boolean {
  return ['volunteer', 'admin', 'owner'].includes(role ?? '');
}

/** 管理员及以上：可软删他人条目、可强制下架已通过条目。 */
export function canAdminKb(role: string | null | undefined): boolean {
  return ['admin', 'owner'].includes(role ?? '');
}

/** 能否读到这一条（状态 + 可见性 + 软删 + 查看者身份）。 */
function canView(
  entry: { authorId: string; visibility: string; status: string; deletedAt: Date | null },
  viewer: KbViewer | null
): boolean {
  // 软删对所有人不可见（作者自己也不看 —— 与全站软删口径一致）。
  if (entry.deletedAt) return false;
  // 作者永远看得到自己的稿件（含待审、已退回），否则他不知道被退回的是什么。
  if (viewer && viewer.id === entry.authorId) return true;
  // 审核者看得到全部状态，否则无法「下架已通过的条目」。
  if (canReviewKb(viewer?.role)) return true;
  // 其余人只看已通过的条目，且还要过可见性那一关。
  if (entry.status !== 'approved') return false;
  return canReadKbVisibility(entry.visibility, viewer?.role ?? null);
}

// ── 读路径 ───────────────────────────────────────────────────────────────────

export interface KbListParams {
  /**
   * 查看者。`null` = 游客（未登录）—— **不是**「不判」，别把它当「跳过可见性」用。
   * 必传，没有默认值：默认放行的参数一漏传就是越权。
   */
  viewer: KbViewer | null;
  page?: number;
  pageSize?: number;
  /** 栏目 slug（命中该栏目**及其子栏目**）。 */
  categorySlug?: string | null;
  search?: string | null;
  sort?: KbSort;
}

/**
 * 知识库目录（对所有人开放）。
 *
 * 只列 `approved` 且当前查看者够得着档位的条目 —— 目录本身是公开的，
 * 但「能列举」不等于「能读正文」，两条判据都在这一个 where 里收口。
 */
export async function listKbDirectory(
  params: KbListParams
): Promise<{ items: KbListItem[]; total: number; page: number; pages: number }> {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? KB_PAGE_SIZE));
  const q = params.search?.trim() || null;

  const where: Prisma.KbEntryWhereInput = {
    status: 'approved',
    deletedAt: null,
    visibility: { in: readableKbVisibilities(params.viewer?.role ?? null) },
  };

  if (params.categorySlug) {
    // 指定栏目：命中该栏目或其子栏目。停用栏目下的条目不该能通过 slug 直接读到。
    // ⚠️ 查的是 **kb_categories**（知识库自己的栏目树），不是博客那棵 categories。
    const cat = await prisma.kbCategory.findFirst({
      where: { slug: params.categorySlug, isActive: true },
      select: { id: true, children: { where: { isActive: true }, select: { id: true } } },
    });
    if (cat) {
      where.categoryId = { in: [cat.id, ...cat.children.map((c) => c.id)] };
    } else {
      where.categoryId = -1; // 不存在 / 已停用的栏目 → 空结果
    }
  }

  if (q) {
    // 正文就在本表（不像博客另存 blog_contents），所以这里是一次表内 LIKE。
    // 知识库的条目量级（百级）与博客（万级）差两个数量级，不必单开限频闸。
    where.OR = [
      { title: { contains: q } },
      { summary: { contains: q } },
      { content: { contains: q } },
      { author: { is: { username: { contains: q } } } },
    ];
  }

  // 「发布时间」= 通过审核的时刻（未通过的不进目录，所以 reviewedAt 恒非空）；
  // 「更新时间」= 最近一次改稿 / 审核；「最多点赞」= 点赞数，同分按发布时间。
  const orderBy: Prisma.KbEntryOrderByWithRelationInput[] =
    params.sort === 'updated'
      ? [{ updatedAt: 'desc' }, { reviewedAt: 'desc' }]
      : params.sort === 'likes'
        ? [{ likesCount: 'desc' }, { reviewedAt: 'desc' }]
        : [{ reviewedAt: 'desc' }, { createdAt: 'desc' }];

  const [total, rows] = await Promise.all([
    prisma.kbEntry.count({ where }),
    prisma.kbEntry.findMany({
      where,
      select: LIST_SELECT,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const items = rows.map(toListItem);
  return {
    items: q ? await attachSnippets(items, q) : items,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** 片段在命中处两侧各取的字符数（与 blog-service 同口径）。 */
const SNIPPET_RADIUS = 60;

/**
 * 给搜索结果补「命中处的正文片段」，让卡片能回答「这条为什么被搜出来」。
 *
 * 只查**当页**那几条的正文（不把正文并进上面的 select：一页 20 条 × 平均 5KB，
 * 而列表只显示一句摘要）。只给正文确实命中的行片段 —— 标题 / 摘要 / 作者命中的
 * 条目，正文里没有这个词，返回 null 让调用方回退 summary。
 *
 * ⚠️ 片段是**原始 markdown**，调用方必须以纯文本插值渲染，绝不进 dangerouslySetInnerHTML。
 */
async function attachSnippets(items: KbListItem[], q: string): Promise<KbListItem[]> {
  if (!items.length) return items;
  const rows = await prisma.kbEntry.findMany({
    where: { id: { in: items.map((i) => i.id) } },
    select: { id: true, content: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r.content]));
  // 大小写口径：SQLite 的 LIKE 只对 ASCII 不敏感，toLowerCase 是 Unicode 感知的，
  // 两者域不同。最坏情况是极端字符下少给一个片段（退化成摘要），不是错误答案。
  const needle = q.toLowerCase();
  return items.map((item) => {
    const raw = byId.get(item.id);
    if (!raw) return item;
    const at = raw.toLowerCase().indexOf(needle);
    if (at < 0) return item;
    const start = Math.max(0, at - SNIPPET_RADIUS);
    const end = Math.min(raw.length, at + q.length + SNIPPET_RADIUS);
    const body = raw.slice(start, end).replace(/\s+/g, ' ').trim();
    return {
      ...item,
      snippet: `${start > 0 ? '…' : ''}${body}${end < raw.length ? '…' : ''}`,
    };
  });
}

/** 单条详情。读不到时返回 null（页面折 404，不区分「不存在」与「没权限」）。 */
export async function getKbEntry(params: {
  id: string;
  viewer: KbViewer | null;
}): Promise<KbDetail | null> {
  const row = await prisma.kbEntry.findUnique({
    where: { id: params.id },
    select: {
      ...LIST_SELECT,
      content: true,
      syntaxVersion: true,
      deletedAt: true,
    },
  });
  if (!row) return null;
  if (!canView(row, params.viewer)) return null;
  return {
    ...toListItem(row),
    content: row.content,
    syntaxVersion: row.syntaxVersion,
  };
}

/** 我的投稿（含待审与已退回）。作者看自己的稿不受可见性限制。 */
export async function listMyKbEntries(userId: string): Promise<KbListItem[]> {
  const rows = await prisma.kbEntry.findMany({
    where: { authorId: userId, deletedAt: null },
    select: LIST_SELECT,
    orderBy: [{ updatedAt: 'desc' }],
    take: 200,
  });
  return rows.map(toListItem);
}

/** 审核队列（志愿者及以上）。 */
export async function listKbReviewQueue(params: {
  reviewerRole: string | null | undefined;
  status?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ items: KbListItem[]; total: number; page: number; pages: number } | null> {
  if (!canReviewKb(params.reviewerRole)) return null;
  const status = (KB_STATUSES as readonly string[]).includes(params.status ?? '')
    ? (params.status as KbStatus)
    : 'pending';
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? KB_PAGE_SIZE));
  const where = { status, deletedAt: null };
  const [total, rows] = await Promise.all([
    prisma.kbEntry.count({ where }),
    prisma.kbEntry.findMany({
      where,
      select: LIST_SELECT,
      orderBy: [{ createdAt: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return {
    items: rows.map(toListItem),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * 栏目树选项（投稿表单与审核区的「栏目」下拉）。
 *
 * 读的是 **kb_categories** —— 知识库有自己的一套栏目（学科 / 学习与备考 / 心态与生活 /
 * 升学与志愿），与博客那棵 categories 树无关。停用的栏目不进选项（存量的不动）。
 */
export async function listKbCategoryOptions() {
  const rows = await prisma.kbCategory.findMany({
    where: { parentId: null, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      slug: true,
      icon: true,
      children: {
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, slug: true, icon: true },
      },
    },
  });
  return rows;
}

export type KbCategoryOptions = Awaited<ReturnType<typeof listKbCategoryOptions>>;

/**
 * 目录搜索的限频闸（匿名按 IP）。返回 false = 超限。
 *
 * 【为什么要它】`/kb?search=` 对游客开放，库里判据是 `content LIKE '%q%'` —— 一次请求
 * 就是一遍全表扫描。页面与 `GET /api/kb` 共用这一条（两条路开销相同，各配一条等于
 * 额度翻倍）；桶键 `kb:search:ip:` 自带前缀，取不到 IP 时整条跳过。
 *
 * **只对带搜索词的请求调用它** —— 翻页 / 换栏目不该消耗额度（否则限频变成「限页」）。
 */
export function checkKbSearchRate(ip: string | undefined | null): boolean {
  if (!ip) return true;
  return rateLimit(`kb:search:ip:${ip}`, RULES.kbSearchPerIp).allowed;
}

// ── 点赞 ─────────────────────────────────────────────────────────────────────

/**
 * 点赞切换（与 blog-service.toggleLike 同构，但没有通知）。
 *
 * 唯一约束 (entry_id,user_id) + 软删除 deleted 列；计数在**同一事务内**按未删行重算
 * 后写回 kb_entries.likes_count —— 软删让「行数」与「可见点赞数」不再等价，所以
 * 不能用 increment 猜。
 *
 * ⚠️ 限频额度以 `RULES.likeHourly` / `RULES.likeDaily` 为准，别在注释里手抄数字。
 */
export async function toggleKbLike(entryId: string, userId: string) {
  // 【先查存在性，再扣限频】顺序不能反：否则刷一个不存在的 id 也能把额度烧光。
  const exists = await prisma.kbEntry.findFirst({
    where: { id: entryId, deletedAt: null, status: 'approved' },
    select: { id: true },
  });
  if (!exists) return { notFound: true as const };

  const hourly = rateLimit(`like:h:${userId}`, RULES.likeHourly);
  const daily = rateLimit(`like:d:${userId}`, RULES.likeDaily);
  if (!hourly.allowed || !daily.allowed) return { rateLimited: true as const };

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 事务内复核：CLI 可在另一个进程归档账号，别让「先通过鉴权」的请求在归档后
      // 又建/点亮一条记录（恢复账号时也不能自动带回这些赞）。
      const user = await tx.user.findUnique({
        where: { id: userId, archivedAt: null },
        select: { id: true },
      });
      if (!user) return { notFound: true as const };

      const entry = await tx.kbEntry.findFirst({
        where: { id: entryId, deletedAt: null, status: 'approved' },
        select: { id: true },
      });
      if (!entry) return { notFound: true as const };

      const existing = await tx.kbLike.findUnique({
        where: { uq_kb_like_entry_user: { entryId, userId } },
        select: { id: true, deleted: true },
      });

      let liked: boolean;
      if (!existing) {
        try {
          await tx.kbLike.create({ data: { entryId, userId, deleted: false, createdAt: nowForDb() } });
          liked = true;
        } catch (e) {
          // 并发双击：两个事务都读到「没有行」，后建者撞唯一约束。这与「已经点过赞」
          // 是同一份最终态，不能冒成 500 —— 以库里现状为准，这次不再翻转。
          if ((e as { code?: string } | null)?.code !== 'P2002') throw e;
          const raced = await tx.kbLike.findUnique({
            where: { uq_kb_like_entry_user: { entryId, userId } },
            select: { deleted: true },
          });
          liked = !!raced && !raced.deleted;
        }
      } else {
        liked = existing.deleted; // 之前是删除态 → 现在点亮
        await tx.kbLike.update({
          where: { id: existing.id },
          data: { deleted: !liked, deletedAt: liked ? null : nowForDb() },
        });
      }

      const likesCount = await tx.kbLike.count({ where: { entryId, deleted: false } });
      await tx.kbEntry.update({ where: { id: entryId }, data: { likesCount } });
      return { liked, likesCount };
    });
    return result;
  } catch (e) {
    console.error(`[kb-service] toggleKbLike 失败（entry=${entryId}, user=${userId}）:`, e);
    throw e;
  }
}

// ── 写路径 ───────────────────────────────────────────────────────────────────

function requireTrimmed(raw: unknown, max: number, label: string, min = 1): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (v.length < min) throw new KbError('invalid', `${label}不能为空`);
  if (v.length > max) throw new KbError('invalid', `${label}不能超过 ${max} 字`);
  return v;
}

/**
 * 写入闸门：正文能不能编译。
 *
 * 与博客发布同一条判据（validateContentForPublish）—— 知识库正文走同一个
 * ReactiveMD 编译管线，编不过的正文不落库；否则会存进去一条永远显示
 * 「暂时无法显示」的条目。
 */
async function validateContent(content: string): Promise<string | null> {
  if (content.trim().length < KB_CONTENT_MIN) {
    throw new KbError('invalid', `正文至少 ${KB_CONTENT_MIN} 个字符`);
  }
  if (content.length > KB_CONTENT_MAX) {
    throw new KbError('invalid', `正文不能超过 ${KB_CONTENT_MAX} 个字符`);
  }
  const gate = await validateContentForPublish({ content });
  if (!gate.ok) {
    throw new KbError('content_unrenderable', '正文无法编译，请检查 Markdown / 增强语法后重试');
  }
  return gate.syntaxVersion;
}

/**
 * 栏目 id 解析：空串 / null = 未分类；给出不存在或已停用的栏目算参数非法。
 *
 * 查 **kb_categories**（知识库自己的栏目表）。空串显式表示「清空栏目」—— 志愿者把
 * 一条挂错分类的条目改回未分类也走这条路（见 setKbCategory）。
 *
 * `client` 可传事务句柄：setKbCategory 的「校验 + 写入」必须在**同一个事务**里，
 * 否则栏目在两次查询之间被停用时，停用的栏目仍会被写进去。
 */
async function resolveCategoryId(
  raw: unknown,
  client: Prisma.TransactionClient | typeof prisma = prisma
): Promise<number | null> {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isInteger(id) || id <= 0) throw new KbError('invalid', '栏目取值非法');
  const found = await client.kbCategory.findFirst({
    where: { id, isActive: true },
    select: { id: true },
  });
  if (!found) throw new KbError('invalid', '栏目不存在或已停用');
  return found.id;
}

export interface KbWriteInput {
  title: unknown;
  summary: unknown;
  content: unknown;
  visibility: unknown;
  categoryId?: unknown;
  /** 是否允许匿名评论。缺省 **true**（与博客同一条默认：作者不动它就别收紧）。 */
  allowAnonymousComments?: unknown;
}

/**
 * 匿名评论开关的取值口径：只有**显式 false** 才关，其余（缺省 / 脏值 / 字符串 "false"）
 * 一律按 true。
 *
 * 【为什么保守在这里不是「关」】这条开关的作用是「别让人匿名骂我」，缺省值来自作者
 * 没动过那一格；把脏值当 false 会让一次手抖的请求静默关掉整条知识的匿名评论，
 * 而读者只会看到勾选项消失、不知道为什么。与 comment 路由那边「严格布尔」同源。
 */
function parseAllowAnonymous(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  return raw !== false;
}

/** 投稿（core+，由调用方/route 判档）。落库即 `pending`，等审核。 */
export async function createKbEntry(params: KbWriteInput & { authorId: string }): Promise<{ id: string }> {
  const title = requireTrimmed(params.title, KB_TITLE_MAX, '标题');
  const summary = requireTrimmed(params.summary, KB_SUMMARY_MAX, '摘要');
  const content = typeof params.content === 'string' ? params.content : '';
  const visibility = parseKbVisibility(params.visibility);
  if (!visibility) throw new KbError('invalid', '可见性取值非法');
  const categoryId = await resolveCategoryId(params.categoryId);
  const syntaxVersion = await validateContent(content);

  const now = nowForDb();
  const row = await prisma.kbEntry.create({
    data: {
      id: randomUUID(),
      title,
      summary,
      content,
      syntaxVersion,
      authorId: params.authorId,
      visibility,
      categoryId,
      allowAnonymousComments: parseAllowAnonymous(params.allowAnonymousComments, true),
      status: 'pending',
      revision: 1,
      createdAt: now,
      updatedAt: now,
    },
    select: { id: true },
  });
  return { id: row.id };
}

/**
 * 改稿（仅作者本人；仅待审 / 已退回可改）。
 *
 * 改完一律回到 `pending` 并 `revision + 1`：退回稿的「重提」与待审稿的「再改」
 * 是同一件事 —— 都要重新过审。`expectedRevision` 用来挡住「边看旧稿边审」。
 */
export async function updateKbEntry(
  params: KbWriteInput & { id: string; authorId: string; expectedRevision?: number }
): Promise<{ id: string; revision: number }> {
  const existing = await prisma.kbEntry.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      authorId: true,
      status: true,
      revision: true,
      deletedAt: true,
      allowAnonymousComments: true,
    },
  });
  if (!existing || existing.deletedAt) throw new KbError('not_found', '条目不存在');
  if (existing.authorId !== params.authorId) throw new KbError('forbidden', '只有作者本人可以改稿');
  if (existing.status !== 'pending' && existing.status !== 'rejected') {
    throw new KbError('bad_state', '已通过的条目不能改稿，如需修订请另投一条');
  }
  if (params.expectedRevision != null && params.expectedRevision !== existing.revision) {
    throw new KbError('bad_state', '稿件已被更新，请刷新后重试');
  }

  const title = requireTrimmed(params.title, KB_TITLE_MAX, '标题');
  const summary = requireTrimmed(params.summary, KB_SUMMARY_MAX, '摘要');
  const content = typeof params.content === 'string' ? params.content : '';
  const visibility = parseKbVisibility(params.visibility);
  if (!visibility) throw new KbError('invalid', '可见性取值非法');
  const categoryId = await resolveCategoryId(params.categoryId);
  const syntaxVersion = await validateContent(content);

  const next = existing.revision + 1;
  await prisma.kbEntry.update({
    where: { id: params.id },
    data: {
      title,
      summary,
      content,
      syntaxVersion,
      visibility,
      categoryId,
      // 缺省沿用「这条知识现在的设置」—— 改稿只改作者动过的格子（同博客 PUT 口径）。
      allowAnonymousComments: parseAllowAnonymous(
        params.allowAnonymousComments,
        existing.allowAnonymousComments
      ),
      status: 'pending',
      // 重提要清掉上一轮的审核痕迹，否则「已退回」的理由会留在待审稿上。
      reviewReason: null,
      reviewerId: null,
      reviewedAt: null,
      revision: next,
      updatedAt: nowForDb(),
    },
    select: { id: true },
  });
  return { id: params.id, revision: next };
}

export type KbReviewAction = 'approve' | 'reject' | 'retire';

/**
 * 审核（志愿者及以上）。
 *
 * `approve` / `reject` 只作用于 `pending`；`retire` 只作用于 `approved`。
 * 退回与下架都必须给理由 —— 退回是作者改稿的唯一线索，下架是对已发布内容的处置，
 * 作者需要知道为什么被拿掉（回执与条目页都会显示）。
 * 审核动作与审计日志同事务提交，日志进 /audit 公示面。
 */
export async function reviewKbEntry(params: {
  id: string;
  reviewer: KbViewer;
  action: KbReviewAction;
  reason?: unknown;
  expectedRevision?: number;
}): Promise<{ id: string; status: KbStatus }> {
  if (!canReviewKb(params.reviewer.role)) throw new KbError('forbidden', '只有志愿者及以上可以审核');

  const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
  if (reason.length > KB_REASON_MAX) throw new KbError('invalid', `审核意见不能超过 ${KB_REASON_MAX} 字`);
  if (params.action !== 'approve' && !reason) {
    throw new KbError('invalid', params.action === 'reject' ? '退回时必须填写理由' : '下架时必须填写理由');
  }

  // 先取作者与标题：审核回执要发给作者（通过 / 退回都要发，见下面的说明）。
  // 作者不随审核而变，所以这一读放在事务外是安全的 —— 少了它就只能发一条无主通知。
  const subject = await prisma.kbEntry.findUnique({
    where: { id: params.id },
    select: { authorId: true, title: true },
  });
  if (!subject) throw new KbError('not_found', '条目不存在');

  const nextStatus: KbStatus =
    params.action === 'approve' ? 'approved' : params.action === 'reject' ? 'rejected' : 'retired';
  const fromStatus: KbStatus = params.action === 'retire' ? 'approved' : 'pending';

  const now = nowForDb();
  const changed = await prisma.$transaction(async (tx) => {
    // 条件写：状态 + revision 一起做谓词，避免两个人同时审同一条时后者覆盖前者。
    const res = await tx.kbEntry.updateMany({
      where: {
        id: params.id,
        status: fromStatus,
        deletedAt: null,
        ...(params.expectedRevision != null ? { revision: params.expectedRevision } : {}),
      },
      data: {
        status: nextStatus,
        reviewReason: reason || null,
        reviewerId: params.reviewer.id,
        reviewedAt: now,
        updatedAt: now,
      },
    });
    if (res.count === 0) return false;

    // 审计码必须写成**字面量**：`tests/unit/audit-action-guard.test.ts` 按
    // `action: 'xxx'` 扫写入方，用它和 AUDIT_ACTIONS 双向对账。写成
    // `action: `kb_${params.action}`` 能让守卫找不到写入方 —— 而那正是这条守卫
    // 要防的「表里有码、没人写」的镜像问题（表与写入方任何一头漂移都要当场红）。
    const base = {
      adminId: params.reviewer.id,
      objectType: 'kb_entry',
      objectId: params.id,
      reason: reason || null,
      metadata: { from: fromStatus, to: nextStatus },
    };
    switch (params.action) {
      case 'approve':
        await logAdminActionTx(tx, { ...base, action: 'kb_approve' });
        break;
      case 'reject':
        await logAdminActionTx(tx, { ...base, action: 'kb_reject' });
        break;
      default:
        await logAdminActionTx(tx, { ...base, action: 'kb_retire' });
        break;
    }
    return true;
  });

  if (!changed) throw new KbError('bad_state', '条目状态已变化，请刷新后重试');

  // 审核回执：通过 / 退回 / 下架都要让作者知道。在此之前退回等于「石沉大海」——
  // 作者只有自己去 /kb/mine 翻才看得到，而退回的全部意义就是「照着意见改一版」；
  // 下架同理：不写原因、不通知，作者只会看到条目突然从目录里消失。
  //
  // 【为什么在事务外】审核结果已经落库，通知属于「尽量送达」：通知写失败不该把审核
  // 回滚（与删评论时审计写失败同一条口径）。跳过自己审自己的情况 —— 给人发「你通过了
  // 自己的稿子」没有信息量。
  if (subject.authorId !== params.reviewer.id) {
    try {
      await sendNotification({
        recipientId: subject.authorId,
        action:
          params.action === 'approve'
            ? '知识库通过'
            : params.action === 'reject'
              ? '知识库退回'
              : '知识库下架',
        actorId: params.reviewer.id,
        objectType: 'kb_entry',
        objectId: params.id,
        // 退回 / 下架理由就是这条通知的正文；通过时通常为空。
        detail: reason || null,
        prefKey: 'notifyAdmin',
      });
    } catch (e) {
      console.error(`[kb-service] 审核回执发送失败（entry=${params.id}）:`, e);
    }
  }

  return { id: params.id, status: nextStatus };
}

/**
 * 给条目**补/改栏目**（志愿者及以上）。
 *
 * 【为什么单独一条写口】投稿表单里的栏目是**作者**填的，而实际有大量条目投稿时没选
 * （「先审了再说」）。审核者比作者更清楚它该归到哪个学科，所以要有一条允许审核者
 * 事后分类的路径 —— 但它只动 category_id 一列，**不碰**状态 / revision / 正文：
 *   · 不碰 revision：分类不是内容变更，不该让作者手上的稿子变成「旧版」；
 *   · 不碰 status：可以在待审时顺手分类，也可以在通过之后补分类；
 *   · 不改 updatedAt：「更新时间」在目录里代表正文改动，分类不该把它顶到最前面。
 *
 * 【谁可以】志愿者及以上（与审核同档）。作者本人改自己的栏目走「改稿」，不经过这里。
 * 【留痕】写一条 kb_categorize 审计（谁把哪条改到哪个栏目），与本次写入同一事务。
 */
export async function setKbCategory(params: {
  id: string;
  actor: KbViewer;
  /** 目标栏目 id；null / 空串 = 清空（改回未分类）。 */
  categoryId: unknown;
}): Promise<{ id: string; categoryId: number | null; categoryName: string | null }> {
  if (!canReviewKb(params.actor.role)) {
    throw new KbError('forbidden', '只有志愿者及以上可以设置栏目');
  }

  const existing = await prisma.kbEntry.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      deletedAt: true,
      categoryId: true,
      category: { select: { name: true } },
    },
  });
  if (!existing || existing.deletedAt) throw new KbError('not_found', '条目不存在');

  const result = await prisma.$transaction(async (tx) => {
    // 校验与写入同一事务：栏目若在两次查询之间被停用，停用的栏目不该被写进去
    // （见 resolveCategoryId 的 client 参数）。
    const categoryId = await resolveCategoryId(params.categoryId, tx);

    await tx.kbEntry.update({
      where: { id: params.id },
      // ⚠️ 只写 categoryId：不碰 status / revision / updatedAt（理由见函数头）。
      data: { categoryId },
      select: { id: true },
    });
    const category = categoryId
      ? await tx.kbCategory.findUnique({ where: { id: categoryId }, select: { name: true } })
      : null;

    await logAdminActionTx(tx, {
      action: 'kb_categorize',
      adminId: params.actor.id,
      objectType: 'kb_entry',
      objectId: params.id,
      reason: null,
      metadata: {
        from: existing.categoryId,
        from_name: existing.category?.name ?? null,
        to: categoryId,
        to_name: category?.name ?? null,
      },
    });

    return { categoryId, categoryName: category?.name ?? null };
  });

  return { id: params.id, ...result };
}

/** 软删（作者本人，或管理员及以上）。全站口径：永不物理删除。 */
export async function softDeleteKbEntry(params: {
  id: string;
  actor: KbViewer;
}): Promise<void> {
  const existing = await prisma.kbEntry.findUnique({
    where: { id: params.id },
    select: { id: true, authorId: true, deletedAt: true },
  });
  if (!existing || existing.deletedAt) throw new KbError('not_found', '条目不存在');
  if (existing.authorId !== params.actor.id && !canAdminKb(params.actor.role)) {
    throw new KbError('forbidden', '只有作者本人或管理员可以删除');
  }
  await prisma.kbEntry.update({
    where: { id: params.id },
    data: { deletedAt: nowForDb() },
    select: { id: true },
  });
}
