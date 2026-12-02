// ─────────────────────────────────────────────────────────────────────────────
// kb-comment-service.ts — 知识库评论（楼中楼 + 图片附件 + 点赞）
//
// 【为什么和 comment-service 不合并】两者**目标表不同**（kb_comments / blog_comments），
// 楼中楼的父子关系又都是自引用外键，没法用一张表承载两域。这里照抄博客那套语义：
//   parentId（直接父级）+ rootId（顶层评论串）；软删除 isDeleted=true；
//   列表时建树并丢弃「无子评论的已删除叶子」（否则会看到一排 [该评论已删除] 占位）；
//   计数（KbEntry.commentsCount）在事务内按「未删除数」重算。
//
// 【匿名评论与博客同一套机制】anonSeq 非空 ⇔ 这条是匿名评论，化名由序号纯函数推出
// （src/lib/anon-identity.ts）；序号冻在行上，发号器是 kb_entries.anon_identity_count。
// 匿的只是**展示层**：author_id 仍是真实用户（删除日志、申诉、限频、作者自删全靠它）。
//
// 【与博客评论的一处差别】没有引用博客（quoteBlogId）：知识库不引用单篇博客，
// 要引用就写进正文，正文支持站内引用语法。通知同样不发（见 createKbComment 的说明）。
//
// 【正文与附件的存储口径】与博客逐字一致：
//   content —— Markdown **原文**，下发到前端由 comment-markdown.ts 净化后渲染；
//              前端绝不直接 innerHTML（那是存储型 XSS）。
//   contentHtml —— 服务端转义的纯文本 + <br>，只给无 JS 降级用。
//   imageId —— 只存引用不存快照，读时按当前行解析，缺失给占位。
//
// ⚠️ 依赖 Prisma 的 findMany/orderBy，不依赖 DOM；Markdown 渲染全在前端
//    （服务端没有 window，DOMPurify 会静默降级 —— 见 rich-text.ts 防线 5）。
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from 'node:crypto';
import { prisma } from './db';
import { nowForDb } from './db-time';
import { hasAdminRights } from './auth';
import { rateLimit, RULES } from './rate-limit';
import { avatarUrl } from './avatar-refs';
import { frameUrlFor } from './frame-service';
import { logAdminAction } from './admin-user-service';
import { toContentHtml } from './comment-service';
import { COMMENT_CAPTION_MAX, COMMENT_TEXT_MAX } from './comment-shared';
import { canReadKbVisibility } from './kb-visibility';
import { pseudonymAvatarUrl, pseudonymForSeq, resolveKbPseudonymSeqTx } from './anon-identity';
import type { Prisma } from '@prisma/client';

/** 已删除评论的占位文案（与博客评论区同一句，读者不该看到两种措辞）。 */
const DELETED_PLACEHOLDER = '[该评论已删除]';

/** 评论引用的图床图片（读时解析；图被软删 → null，由 image_missing 说明）。 */
export interface KbCommentImageDTO {
  id: string;
  url: string;
  mime_type: string;
}

/**
 * 下发给评论区的单条评论。形状与 blog 的 CommentNode **刻意保持同构** ——
 * 前端 `CommentSection` 是同一个组件，两个域共用一份渲染与交互。
 */
export interface KbCommentNode {
  id: string;
  author: {
    id: string | null;
    username: string | null;
    is_admin: boolean;
    avatar_url: string | null;
    frame_url: string | null;
  };
  parent_id: string | null;
  root_id: string | null;
  /** Markdown 原文 —— 前端必须经 renderCommentMarkdown 净化后才能注入 DOM。 */
  content: string;
  /** 服务端转义的纯文本 + <br>；站内不用它渲染。 */
  content_html: string;
  image: KbCommentImageDTO | null;
  image_missing: boolean;
  status: string | null;
  is_deleted: boolean;
  likes_count: number;
  /** 当前查看者赞没赞过（未登录恒 false）。 */
  liked: boolean;
  /** 这条是不是当前查看者自己发的（服务端算，前端不拿 author.id 去比）。 */
  is_mine: boolean;
  /** 是否匿名评论（author.username 是化名、author.id 恒 null）。 */
  anonymous: boolean;
  created_at: string | null;
  updated_at: string | null;
  children: KbCommentNode[];
}

const commentSelect = {
  id: true,
  entryId: true,
  authorId: true,
  parentId: true,
  rootId: true,
  content: true,
  contentHtml: true,
  imageId: true,
  status: true,
  isDeleted: true,
  likesCount: true,
  anonSeq: true,
  createdAt: true,
  updatedAt: true,
  author: {
    select: {
      id: true,
      username: true,
      role: true,
      archivedAt: true,
      equippedFrameKey: true,
      equippedFrameExpiresAt: true,
    },
  },
} satisfies Prisma.KbCommentSelect;

type CommentRow = Prisma.KbCommentGetPayload<{ select: typeof commentSelect }>;

function serializeRow(row: CommentRow): KbCommentNode {
  // 作者已注销的评论按软删处理（与博客同口径）：保留占位，不下发正文。
  const archived = !!row.author?.archivedAt;
  const deleted = !!row.isDeleted || archived;
  const anonymous = row.anonSeq !== null && row.anonSeq !== undefined;

  // 匿名评论：只在这里把真实身份换成化名（与 comment-service.serializeCommentBase 同款）。
  // 四件必须一起做的事：id → null（真 UUID 一落地就被认出人）、username → 化名、
  // is_admin → false（否则等于公开「这条匿名评论是管理员发的」）、
  // avatar_url → 按化名哈希的 identicon、frame_url → null（框也是身份指纹）。
  const author: KbCommentNode['author'] = anonymous
    ? {
        id: null,
        username: pseudonymForSeq(row.anonSeq!),
        is_admin: false,
        avatar_url: pseudonymAvatarUrl(pseudonymForSeq(row.anonSeq!)),
        frame_url: null,
      }
    : {
        id: archived ? null : row.author?.id ?? null,
        username: archived ? '已删除用户' : row.author?.username ?? null,
        is_admin: !archived && row.author ? hasAdminRights(row.author) : false,
        avatar_url: !archived && row.author ? avatarUrl(row.author.id) : null,
        frame_url: archived ? null : frameUrlFor(row.author),
      };

  return {
    id: row.id,
    author,
    parent_id: row.parentId,
    root_id: row.rootId,
    // ★ 软删即抹掉原文 ★ 保留的已删节点（有子评论）只显示占位文案。
    content: deleted ? DELETED_PLACEHOLDER : row.content ?? '',
    content_html: deleted ? DELETED_PLACEHOLDER : row.contentHtml ?? '',
    image: null,
    image_missing: false,
    status: row.status,
    is_deleted: deleted,
    likes_count: row.likesCount ?? 0,
    liked: false,
    is_mine: false,
    anonymous,
    created_at: row.createdAt ? row.createdAt.toISOString() : null,
    updated_at: row.updatedAt ? row.updatedAt.toISOString() : null,
    children: [],
  };
}

/** 深度优先展平（建树之后用它收集整棵树的附件 id 与查看者状态）。 */
function flatten(nodes: KbCommentNode[], out: KbCommentNode[] = []): KbCommentNode[] {
  for (const n of nodes) {
    out.push(n);
    flatten(n.children, out);
  }
  return out;
}

/**
 * 批量解析图片附件并**就地**写回节点。
 *
 * 一次查完整棵树（评论可能上百条，逐条查图就是 N+1）；软删的评论一律不解析附件
 * —— 否则删掉的图仍能点开看原图。
 */
async function attachImages(nodes: KbCommentNode[], rows: CommentRow[]): Promise<void> {
  if (!nodes.length) return;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const imageIds = [
    ...new Set(
      rows
        .filter((r) => !(r.isDeleted ?? false))
        .map((r) => r.imageId)
        .filter((v): v is string => !!v)
    ),
  ];
  const imageMap = new Map<string, { id: string; mimeType: string }>();
  if (imageIds.length) {
    const imgs = await prisma.imageHosting.findMany({
      where: { id: { in: imageIds }, ignore: false },
      select: { id: true, mimeType: true },
    });
    for (const img of imgs) imageMap.set(img.id, img);
  }

  for (const node of flatten(nodes)) {
    const row = byId.get(node.id);
    if (!row) continue;
    const deleted = !!row.isDeleted || !!row.author?.archivedAt;
    const img = row.imageId ? imageMap.get(row.imageId) : undefined;
    node.image = !deleted && img
      ? { id: img.id, url: `/api/images/${img.id}/raw`, mime_type: img.mimeType }
      : null;
    node.image_missing = !deleted && !!row.imageId && !img;
  }
}

/** 递归移除「无子评论的已删除评论」（有子评论的保留成占位）。 */
function filterDeletedLeaves(nodes: KbCommentNode[]): KbCommentNode[] {
  const result: KbCommentNode[] = [];
  for (const node of nodes) {
    node.children = filterDeletedLeaves(node.children);
    if (node.is_deleted && node.children.length === 0) continue;
    result.push(node);
  }
  return result;
}

/** 按查看者批量填 `liked` 与 `is_mine`（未登录传 null → 全部保持 false）。 */
async function attachViewerState(
  nodes: KbCommentNode[],
  rows: CommentRow[],
  viewerId: string | null
): Promise<void> {
  if (!viewerId) return;
  const targets = flatten(nodes).filter((n) => !n.is_deleted);
  if (!targets.length) return;

  const authorById = new Map(rows.map((r) => [r.id, r.authorId]));
  for (const n of targets) n.is_mine = authorById.get(n.id) === viewerId;

  const likes = await prisma.kbCommentLike.findMany({
    where: { userId: viewerId, deleted: false, commentId: { in: targets.map((n) => n.id) } },
    select: { commentId: true },
  });
  const likedIds = new Set(likes.map((l) => l.commentId));
  for (const n of targets) n.liked = likedIds.has(n.id);
}

/**
 * 某条知识的评论树（status='approved'，含已删除节点参与建树，最后丢弃无子的已删除叶子）。
 * 输入按 createdAt 升序，天然保序。
 *
 * @param viewerId 查看者 id，只影响每条评论的 `liked` / `is_mine`。
 */
export async function listKbComments(
  entryId: string,
  viewerId: string | null = null
): Promise<KbCommentNode[]> {
  const rows = await prisma.kbComment.findMany({
    where: { entryId, status: 'approved' },
    orderBy: { createdAt: 'asc' },
    select: commentSelect,
  });
  if (rows.length === 0) return [];

  const idToNode = new Map<string, KbCommentNode>();
  for (const r of rows) idToNode.set(r.id, serializeRow(r));

  const roots: KbCommentNode[] = [];
  for (const r of rows) {
    const node = idToNode.get(r.id)!;
    const parent = r.parentId ? idToNode.get(r.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  await attachImages(roots, rows);
  await attachViewerState(roots, rows, viewerId);
  return filterDeletedLeaves(roots);
}

export interface CreateKbCommentInput {
  entryId: string;
  authorId: string;
  /** 查看者角色 —— 服务端再判一次「这条知识他读不读得到」（页面闸门挡不住 curl）。 */
  authorRole: string;
  content: string;
  parentId?: string | null;
  /** 引用的图床图片 id（须属于作者本人且未软删）。 */
  imageId?: string | null;
  /**
   * 以化名发表（评论区输入框里的「匿名」勾选项）。
   * 是否允许由**条目作者**决定（KbEntry.allowAnonymousComments，默认允许）——
   * 这里只传意图，校验在下面的事务里做（要读条目那一行）。
   */
  anonymous?: boolean;
}

export type CreateKbCommentResult =
  | { ok: true; comment: KbCommentNode }
  | {
      ok: false;
      error:
        | 'rateLimited'
        | 'notFound'
        | 'empty'
        | 'tooLong'
        | 'captionTooLong'
        | 'imageInvalid'
        | 'parentInvalid'
        /** 条目作者关掉了这条知识的匿名评论。 */
        | 'anonymousDisabled';
      message: string;
    };

/**
 * 发表评论。
 *
 * 调用方负责登录 / 禁言 / 档位校验；这里负责频率限制、内容与附件校验、建 root_id，
 * 以及维护 KbEntry.commentsCount。
 *
 * 【不发通知】博客评论区有三条通知（回复被回复者 / 顶层评论文章作者 / @ 提及）。
 * 知识库刻意不发：通知偏好是按「文章」语义设计的（notify_like / notify_edit…），
 * 把知识库评论塞进同一套偏好会让「关掉文章评论通知」连带静音知识库。要开就得先定
 * 一套知识库自己的通知面与偏好，那是另一个决定，不在本轮里顺手加。
 */
export async function createKbComment(
  input: CreateKbCommentInput
): Promise<CreateKbCommentResult> {
  const { entryId, authorId, parentId } = input;

  // 每日频率限制（与博客评论**共用**同一桶：对同一个人来说「今天还能说几句话」是
  // 一个额度，按域拆开等于凭空多给一倍）。
  const daily = rateLimit(`comment:d:${authorId}`, RULES.commentDaily);
  if (!daily.allowed) {
    return {
      ok: false,
      error: 'rateLimited',
      message: `今日评论已达上限（${RULES.commentDaily.limit}条），请明日再试`,
    };
  }

  const content = (input.content ?? '').trim();
  const imageId = input.imageId || null;
  // 附件消息允许空正文（引用一张图本身就是一条完整表达，与博客同口径）。
  if (!imageId) {
    if (!content) return { ok: false, error: 'empty', message: '评论内容不能为空' };
    if (content.length > COMMENT_TEXT_MAX) {
      return { ok: false, error: 'tooLong', message: `评论内容不能超过${COMMENT_TEXT_MAX}字` };
    }
  } else if (content.length > COMMENT_CAPTION_MAX) {
    return {
      ok: false,
      error: 'captionTooLong',
      message: `图片评论不能超过${COMMENT_CAPTION_MAX}字`,
    };
  }

  if (imageId) {
    // 必须是自己传的图：否则可以引用别人的图（乃至猜 id 探测未公开的图）。
    const img = await prisma.imageHosting.findUnique({
      where: { id: imageId },
      select: { id: true, authorId: true, ignore: true },
    });
    if (!img || img.ignore || img.authorId !== authorId) {
      return { ok: false, error: 'imageInvalid', message: '图片不存在或不属于你，请重新上传' };
    }
  }

  const contentHtml = toContentHtml(content);
  const now = nowForDb();
  const id = randomUUID();
  const anonymous = input.anonymous === true;

  const node = await prisma.$transaction(async (tx) => {
    const entry = await tx.kbEntry.findFirst({
      where: { id: entryId, deletedAt: null },
      select: {
        id: true,
        status: true,
        visibility: true,
        allowAnonymousComments: true,
      },
    });
    // 只有「已通过 + 读得到」的条目能收评论：待审 / 已退回 / 已下架的稿子连作者
    // 之外的读者都看不到，给它开评论区等于凭空造一个能写内容的洞口。
    if (
      !entry ||
      entry.status !== 'approved' ||
      !canReadKbVisibility(entry.visibility, input.authorRole)
    ) {
      return { notFound: true as const };
    }

    // 匿名闸门在**服务端**：前端把勾选项藏起来只是体验，接口才是边界
    //（档位/开关类判定的老规矩 —— 页面与接口同档）。
    if (anonymous && !entry.allowAnonymousComments) {
      return { anonymousDisabled: true as const };
    }

    let resolvedParentId: string | null = null;
    let rootId: string | null = null;
    if (parentId) {
      const parent = await tx.kbComment.findUnique({
        where: { id: parentId },
        select: { id: true, entryId: true, rootId: true, isDeleted: true },
      });
      if (!parent || parent.entryId !== entryId || parent.isDeleted) {
        return { parentInvalid: true as const };
      }
      resolvedParentId = parent.id;
      rootId = parent.rootId ?? parent.id;
    }

    // 化名序号：首次匿名评论时分配，之后恒定复用（同一条知识下每人一个号）。
    // 与评论插入**同一个事务** —— 评论写失败时，刚发的号跟着回滚，不留空洞。
    const anonSeq = anonymous ? await resolveKbPseudonymSeqTx(tx, entryId, authorId) : null;

    const created = await tx.kbComment.create({
      data: {
        id,
        entryId,
        authorId,
        parentId: resolvedParentId,
        rootId,
        content,
        contentHtml,
        imageId,
        status: 'approved',
        isDeleted: false,
        likesCount: 0,
        anonSeq,
        createdAt: now,
        updatedAt: now,
      },
      select: commentSelect,
    });

    const commentsCount = await tx.kbComment.count({
      where: { entryId, isDeleted: false, author: { archivedAt: null } },
    });
    await tx.kbEntry.update({ where: { id: entryId }, data: { commentsCount } });

    return { row: created };
  });

  if ('notFound' in node) return { ok: false, error: 'notFound', message: '条目不存在' };
  if ('anonymousDisabled' in node) {
    return { ok: false, error: 'anonymousDisabled', message: '这条知识的作者已关闭匿名评论' };
  }
  if ('parentInvalid' in node) {
    return { ok: false, error: 'parentInvalid', message: '父评论不存在或已删除' };
  }

  // 刚创建的这一条自带附件（若是「引用图」提交的）—— 解析一次再返回，
  // 否则前端要等到下次整树刷新才看得见自己刚发的图。
  const comment = serializeRow(node.row);
  await attachImages([comment], [node.row]);
  comment.is_mine = true;
  return { ok: true, comment };
}

/** 评论的操作者（作者本人删自己的、管理员删他人的）。 */
export interface KbCommentActor {
  id: string;
  role?: string;
}

export type DeleteKbCommentResult =
  | { ok: true }
  | { ok: false; error: 'notFound' | 'forbidden' | 'reasonRequired' | 'reasonTooLong'; message: string };

/**
 * 软删评论（作者本人，或管理员及以上）。
 *
 * 管理员删**他人**评论必须给原因（1..500）并写一条审计日志 —— 那条日志是
 * /audit 公示与用户申诉的数据来源，缺了用户就无法申诉。作者删自己的不进公示。
 */
export async function softDeleteKbComment(
  commentId: string,
  actor: KbCommentActor,
  reason?: string
): Promise<DeleteKbCommentResult> {
  const trimmedReason = (reason ?? '').trim();

  const outcome = await prisma.$transaction(async (tx) => {
    const comment = await tx.kbComment.findUnique({
      where: { id: commentId },
      select: { id: true, entryId: true, authorId: true, isDeleted: true },
    });
    if (!comment || comment.isDeleted) {
      return { ok: false as const, error: 'notFound' as const, message: '评论不存在或已删除' };
    }

    const isAuthor = comment.authorId === actor.id;
    if (!isAuthor && !hasAdminRights(actor)) {
      return { ok: false as const, error: 'forbidden' as const, message: '无权删除该评论' };
    }

    const adminDeletingOthers = !isAuthor && hasAdminRights(actor);
    if (adminDeletingOthers) {
      if (!trimmedReason) {
        return { ok: false as const, error: 'reasonRequired' as const, message: '请提供删除原因' };
      }
      if (trimmedReason.length > 500) {
        return {
          ok: false as const,
          error: 'reasonTooLong' as const,
          message: '删除原因过长（最多500字）',
        };
      }
    }

    await tx.kbComment.update({ where: { id: commentId }, data: { isDeleted: true } });

    const commentsCount = await tx.kbComment.count({
      where: { entryId: comment.entryId, isDeleted: false, author: { archivedAt: null } },
    });
    await tx.kbEntry.update({ where: { id: comment.entryId }, data: { commentsCount } });

    return {
      ok: true as const,
      audit: adminDeletingOthers
        ? { targetUserId: comment.authorId, entryId: comment.entryId, reason: trimmedReason }
        : null,
    };
  });

  // 审计写入失败不回滚删除本身（删除已落库）—— 与 comment-service 同口径。
  if (outcome.ok && outcome.audit) {
    try {
      await logAdminAction({
        action: 'delete_comment',
        adminId: actor.id,
        targetUserId: outcome.audit.targetUserId,
        objectType: 'kb_comment',
        objectId: commentId,
        reason: outcome.audit.reason,
        metadata: { kb_entry_id: outcome.audit.entryId },
      });
    } catch {
      /* 审计写入失败不影响删除结果 */
    }
  }

  if (outcome.ok) return { ok: true };
  return { ok: false, error: outcome.error, message: outcome.message };
}

export type ToggleKbCommentLikeResult =
  | { liked: boolean; likesCount: number }
  | { notFound: true }
  | { rateLimited: true };

/**
 * 切换评论点赞（唯一约束 commentId+userId），维护 KbComment.likesCount。
 *
 * 限频口径对齐 comment-service.toggleCommentLike：先查存在性、再扣配额；
 * **计桶前缀与文章点赞分开**（`kb-comment-like:`）—— 共用桶会让给评论点赞顶掉
 * 文章点赞的额度，那是「新增功能」顺带改变既有行为。
 */
export async function toggleKbCommentLike(
  commentId: string,
  userId: string
): Promise<ToggleKbCommentLikeResult> {
  const exists = await prisma.kbComment.findFirst({
    where: { id: commentId, isDeleted: false },
    select: { id: true },
  });
  if (!exists) return { notFound: true as const };

  const hourly = rateLimit(`kb-comment-like:h:${userId}`, RULES.likeHourly);
  const daily = rateLimit(`kb-comment-like:d:${userId}`, RULES.likeDaily);
  if (!hourly.allowed || !daily.allowed) return { rateLimited: true as const };

  return prisma.$transaction(async (tx) => {
    // 事务内再确认一次：并发下这条评论可能刚被软删，账号也可能刚被归档。
    if (!(await tx.user.findUnique({ where: { id: userId, archivedAt: null }, select: { id: true } }))) {
      return { notFound: true as const };
    }
    const comment = await tx.kbComment.findFirst({
      where: { id: commentId, isDeleted: false },
      select: { id: true },
    });
    if (!comment) return { notFound: true as const };

    const existing = await tx.kbCommentLike.findUnique({
      where: { uq_kb_comment_like_comment_user: { commentId, userId } },
      select: { id: true, deleted: true },
    });

    let liked: boolean;
    if (existing) {
      liked = existing.deleted;
      await tx.kbCommentLike.update({
        where: { id: existing.id },
        data: { deleted: !liked, deletedAt: liked ? null : nowForDb() },
      });
    } else {
      await tx.kbCommentLike.create({ data: { commentId, userId, createdAt: nowForDb() } });
      liked = true;
    }

    const likesCount = await tx.kbCommentLike.count({ where: { commentId, deleted: false } });
    await tx.kbComment.update({ where: { id: commentId }, data: { likesCount } });
    return { liked, likesCount };
  });
}
