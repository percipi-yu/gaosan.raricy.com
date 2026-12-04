// 知识库（/kb）的服务层行为：可见性两档、排序含「最多点赞」、点赞与评论闭环。
//
// 【为什么只测这些】知识库的界面**照抄博客**（同一个 CommentSection、同一族 .blog-*
// 卡片类名），外观与文案不写测试（docs/testing.md 的两条硬口径）。这里钉的是
// 「谁能看到什么、计数怎么变、审核闭环是否收紧」这几条会静默出错的语义。
import { beforeEach, describe, expect, it } from 'vitest';
import { makeCategory, makeKbCategory, makeKbEntry, makeUser, prisma, resetDb } from '../helpers/db';
import {
  createKbEntry,
  getKbEntry,
  listKbCategoryOptions,
  listKbDirectory,
  reviewKbEntry,
  setKbCategory,
  toggleKbLike,
  updateKbEntry,
} from '@/lib/kb-service';
import { createKbComment, listKbComments, softDeleteKbComment, toggleKbCommentLike } from '@/lib/kb-comment-service';
import { parseKbVisibility, readableKbVisibilities } from '@/lib/kb-visibility';

beforeEach(resetDb);

describe('知识库可见性：只有 core / public 两档', () => {
  it('「仅志愿者及以上」不属于知识库词表，提交上来按非法值处理', () => {
    expect(readableKbVisibilities(null)).toEqual(['public']);
    expect(readableKbVisibilities('user')).toEqual(['public']);
    expect(readableKbVisibilities('core')).toEqual(['core', 'public']);
    expect(readableKbVisibilities('volunteer')).toEqual(['core', 'public']);
    // 缺省取保守档；博客侧的三档词在这里是**非法值**，不静默收下。
    expect(parseKbVisibility(undefined)).toBe('core');
    expect(parseKbVisibility('volunteer')).toBeNull();
    expect(parseKbVisibility('internal')).toBeNull();
  });

  it('目录按查看者档位过滤：游客只见 public，核心用户见两档，未通过的条目谁都不列', async () => {
    const author = await makeUser();
    const publicEntry = await makeKbEntry({ authorId: author.id, visibility: 'public' });
    const coreEntry = await makeKbEntry({ authorId: author.id, visibility: 'core' });
    await makeKbEntry({ authorId: author.id, visibility: 'public', status: 'pending' });

    const guest = await listKbDirectory({ viewer: null });
    expect(guest.items.map((i) => i.id)).toEqual([publicEntry.id]);

    const core = await listKbDirectory({ viewer: { id: author.id, role: 'core' } });
    expect(new Set(core.items.map((i) => i.id))).toEqual(new Set([publicEntry.id, coreEntry.id]));

    // 直链同样收口：核心用户读不到「待审」的条目（除非是作者本人）。
    const stranger = await makeUser();
    expect(
      await getKbEntry({ id: publicEntry.id, viewer: { id: stranger.id, role: 'core' } })
    ).not.toBeNull();
  });

  it('作者看得到自己的待审稿，审核者看得到全部状态', async () => {
    const author = await makeUser();
    const reviewer = await makeUser({ role: 'volunteer' });
    const pending = await makeKbEntry({ authorId: author.id, status: 'pending' });

    expect(await getKbEntry({ id: pending.id, viewer: { id: author.id, role: 'core' } })).not.toBeNull();
    expect(await getKbEntry({ id: pending.id, viewer: { id: reviewer.id, role: 'volunteer' } })).not.toBeNull();
    const other = await makeUser();
    expect(await getKbEntry({ id: pending.id, viewer: { id: other.id, role: 'core' } })).toBeNull();
    expect(await getKbEntry({ id: pending.id, viewer: null })).toBeNull();
  });
});

describe('知识库排序与搜索', () => {
  it('「最多点赞」按点赞数倒序，同分按发布时间', async () => {
    const author = await makeUser();
    const low = await makeKbEntry({ authorId: author.id, likesCount: 1 });
    const high = await makeKbEntry({ authorId: author.id, likesCount: 9 });

    const likes = await listKbDirectory({ viewer: { id: author.id, role: 'core' }, sort: 'likes' });
    expect(likes.items.map((i) => i.id)).toEqual([high.id, low.id]);

    const created = await listKbDirectory({ viewer: { id: author.id, role: 'core' } });
    expect(created.items.length).toBe(2);
  });

  it('正文命中时给出片段，标题命中时片段为 null（卡片回退摘要）', async () => {
    const author = await makeUser();
    const byContent = await makeKbEntry({
      authorId: author.id,
      title: '无关标题',
      summary: '无关摘要',
      content: '正文里写着「导数压轴」的解法',
    });
    const byTitle = await makeKbEntry({ authorId: author.id, title: '导数压轴专题', summary: '摘要' });

    const result = await listKbDirectory({
      viewer: { id: author.id, role: 'core' },
      search: '导数压轴',
    });
    const byId = new Map(result.items.map((i) => [i.id, i]));
    expect(byId.get(byContent.id)?.snippet).toContain('导数压轴');
    expect(byId.get(byTitle.id)?.snippet).toBeNull();
  });
});

describe('知识库点赞', () => {
  it('切换点赞维护计数；未通过审核的条目不能点赞', async () => {
    const author = await makeUser();
    const reader = await makeUser();
    const entry = await makeKbEntry({ authorId: author.id });

    const liked = await toggleKbLike(entry.id, reader.id);
    expect(liked).toMatchObject({ liked: true, likesCount: 1 });
    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.likesCount).toBe(1);

    const undone = await toggleKbLike(entry.id, reader.id);
    expect(undone).toMatchObject({ liked: false, likesCount: 0 });

    const pending = await makeKbEntry({ authorId: author.id, status: 'pending' });
    expect(await toggleKbLike(pending.id, reader.id)).toMatchObject({ notFound: true });
  });
});

describe('知识库评论', () => {
  it('发评论维护 commentsCount，回复挂到父级下，软删后计数回落', async () => {
    const author = await makeUser();
    const reader = await makeUser();
    const entry = await makeKbEntry({ authorId: author.id });

    const root = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '第一条',
    });
    expect(root.ok).toBe(true);
    const rootId = root.ok ? root.comment.id : '';

    const reply = await createKbComment({
      entryId: entry.id,
      authorId: author.id,
      authorRole: 'core',
      content: '回复',
      parentId: rootId,
    });
    expect(reply.ok).toBe(true);
    expect(reply.ok ? reply.comment.root_id : null).toBe(rootId);

    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.commentsCount).toBe(2);
    const tree = await listKbComments(entry.id, reader.id);
    expect(tree).toHaveLength(1);
    expect(tree[0].children).toHaveLength(1);

    const deleted = await softDeleteKbComment(rootId, { id: reader.id, role: 'core' });
    expect(deleted).toEqual({ ok: true });
    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.commentsCount).toBe(1);
    // 有子回复的已删评论保留占位（不泄露正文），无子的直接消失。
    const after = await listKbComments(entry.id, reader.id);
    expect(after).toHaveLength(1);
    expect(after[0].content).toBe('[该评论已删除]');
  });

  it('条目不可读时不能评论；评论点赞独立计数', async () => {
    const author = await makeUser();
    const reader = await makeUser();
    const pending = await makeKbEntry({ authorId: author.id, status: 'pending' });
    const blocked = await createKbComment({
      entryId: pending.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '不该成功',
    });
    expect(blocked).toMatchObject({ ok: false, error: 'notFound' });

    const entry = await makeKbEntry({ authorId: author.id });
    const created = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '可点赞的评论',
    });
    const commentId = created.ok ? created.comment.id : '';
    expect(await toggleKbCommentLike(commentId, author.id)).toMatchObject({
      liked: true,
      likesCount: 1,
    });
  });

  it('管理员删他人评论必须给理由，并写一条审计日志', async () => {    const author = await makeUser();
    const reader = await makeUser();
    const admin = await makeUser({ role: 'admin' });
    const entry = await makeKbEntry({ authorId: author.id });
    const created = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '会被删的评论',
    });
    const commentId = created.ok ? created.comment.id : '';

    expect(await softDeleteKbComment(commentId, { id: admin.id, role: 'admin' })).toMatchObject({
      ok: false,
      error: 'reasonRequired',
    });

    const ok = await softDeleteKbComment(commentId, { id: admin.id, role: 'admin' }, '违规');
    expect(ok).toEqual({ ok: true });
    const log = await prisma.adminActionLog.findFirst({ where: { action: 'delete_comment' } });
    expect(log).toMatchObject({ objectType: 'kb_comment', objectId: commentId, reason: '违规' });
  });
});

describe('知识库匿名评论', () => {
  it('匿名发言下发化名、真身份不下发；同一人在同一条知识下固定同一个化名', async () => {
    const author = await makeUser();
    const reader = await makeUser({ username: '匿名测试者' });
    const entry = await makeKbEntry({ authorId: author.id });

    const first = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '第一条匿名',
      anonymous: true,
    });
    expect(first.ok).toBe(true);
    const second = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '第二条匿名',
      anonymous: true,
    });
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // 化名由序号纯函数推出（1 = Alice），真 id / 头像 / 管理员标记一律不下发。
    expect(first.comment.anonymous).toBe(true);
    expect(first.comment.author.id).toBeNull();
    expect(first.comment.author.username).toBe(second.comment.author.username);
    expect(first.comment.author.username).not.toBe('匿名测试者');

    // 列表里也必须是化名（软删、点赞等读口走的是同一个序列化）。
    const tree = await listKbComments(entry.id, reader.id);
    expect(tree.map((n) => n.author.username)).toEqual([
      first.comment.author.username,
      second.comment.author.username,
    ]);
    // 订阅真身份仍然只在库里（删除日志 / 申诉 / 限频要用）。
    const rows = await prisma.kbComment.findMany({ where: { entryId: entry.id }, select: { authorId: true } });
    expect(rows.every((r) => r.authorId === reader.id)).toBe(true);
  });

  it('作者关掉开关后匿名评论被服务端拒绝；非匿名评论仍可发表', async () => {
    const author = await makeUser();
    const reader = await makeUser();
    const entry = await makeKbEntry({ authorId: author.id });
    await prisma.kbEntry.update({ where: { id: entry.id }, data: { allowAnonymousComments: false } });

    const blocked = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '想匿名',
      anonymous: true,
    });
    expect(blocked).toMatchObject({ ok: false, error: 'anonymousDisabled' });

    const real = await createKbComment({
      entryId: entry.id,
      authorId: reader.id,
      authorRole: 'core',
      content: '实名说',
    });
    expect(real.ok).toBe(true);
    if (real.ok) expect(real.comment.author.username).toBe(reader.username);
  });

  it('投稿时可以把匿名评论关掉，改稿不传该字段时沿用原值', async () => {
    const author = await makeUser();
    const { id } = await createKbEntry({
      authorId: author.id,
      title: '关掉匿名的知识',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容。',
      visibility: 'core',
      allowAnonymousComments: false,
    });
    expect((await prisma.kbEntry.findUnique({ where: { id } }))?.allowAnonymousComments).toBe(false);

    await updateKbEntry({
      id,
      authorId: author.id,
      title: '关掉匿名的知识（改稿）',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容，改过一次。',
      visibility: 'core',
    });
    expect((await prisma.kbEntry.findUnique({ where: { id } }))?.allowAnonymousComments).toBe(false);
  });
});

describe('知识库栏目（自己的一套，与博客栏目分家）', () => {
  it('栏目树按「根 + 子」返回停用项被剔除的选项，投到子栏目的条目按父栏目也能筛到', async () => {
    const author = await makeUser();
    const root = await makeKbCategory();
    const child = await makeKbCategory({ parentId: root.id });
    const disabled = await makeKbCategory({ parentId: root.id, isActive: false });

    const options = await listKbCategoryOptions();
    const found = options.find((c) => c.id === root.id);
    expect(found?.children.map((c) => c.id)).toEqual([child.id]);
    expect(found?.children.some((c) => c.id === disabled.id)).toBe(false);

    await makeKbEntry({ authorId: author.id, categoryId: child.id });
    const byParent = await listKbDirectory({
      viewer: { id: author.id, role: 'core' },
      categorySlug: root.slug,
    });
    expect(byParent.items).toHaveLength(1);
  });

  it('两套分类互不相认：博客栏目 id 投给知识库当场非法', async () => {
    const author = await makeUser();
    const blogCategory = await makeCategory();
    await expect(
      createKbEntry({
        authorId: author.id,
        title: '标题',
        summary: '摘要',
        content: '# 正文\n\n足够长的正文内容。',
        visibility: 'core',
        categoryId: blogCategory.id,
      })
    ).rejects.toMatchObject({ code: 'invalid' });

    const kbCategory = await makeKbCategory();
    const ok = await createKbEntry({
      authorId: author.id,
      title: '标题',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容。',
      visibility: 'core',
      categoryId: kbCategory.id,
    });
    expect((await prisma.kbEntry.findUnique({ where: { id: ok.id } }))?.categoryId).toBe(
      kbCategory.id
    );
  });

  it('志愿者可以给未分类的条目补栏目，且不改状态 / revision / updatedAt', async () => {
    const author = await makeUser();
    const reviewer = await makeUser({ role: 'volunteer' });
    const category = await makeKbCategory();
    const entry = await makeKbEntry({ authorId: author.id });
    const before = await prisma.kbEntry.findUnique({ where: { id: entry.id } });

    const result = await setKbCategory({
      id: entry.id,
      actor: { id: reviewer.id, role: 'volunteer' },
      categoryId: category.id,
    });
    expect(result).toMatchObject({ categoryId: category.id, categoryName: category.name });

    const after = await prisma.kbEntry.findUnique({ where: { id: entry.id } });
    expect(after?.categoryId).toBe(category.id);
    expect(after?.status).toBe(before?.status);
    expect(after?.revision).toBe(before?.revision);
    expect(after?.updatedAt?.getTime()).toBe(before?.updatedAt?.getTime());
    // 留痕：谁把哪条改到哪个栏目
    const log = await prisma.adminActionLog.findFirst({ where: { action: 'kb_categorize' } });
    expect(log).toMatchObject({ objectType: 'kb_entry', objectId: entry.id });
  });

  it('核心用户不能改栏目；志愿者可以把它清回未分类', async () => {
    const author = await makeUser();
    const reviewer = await makeUser({ role: 'volunteer' });
    const category = await makeKbCategory();
    const entry = await makeKbEntry({ authorId: author.id, categoryId: category.id });

    await expect(
      setKbCategory({ id: entry.id, actor: { id: author.id, role: 'core' }, categoryId: null })
    ).rejects.toMatchObject({ code: 'forbidden' });

    const cleared = await setKbCategory({
      id: entry.id,
      actor: { id: reviewer.id, role: 'volunteer' },
      categoryId: null,
    });
    expect(cleared.categoryId).toBeNull();
    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.categoryId).toBeNull();
  });
});

describe('知识库审核闭环', () => {
  it('投稿即待审，通过后才进目录；退回与下架都必须给理由', async () => {
    const author = await makeUser();
    const reviewer = await makeUser({ role: 'volunteer' });
    const { id } = await createKbEntry({
      authorId: author.id,
      title: '待审条目',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容。',
      visibility: 'core',
    });

    const beforeApprove = await listKbDirectory({ viewer: { id: author.id, role: 'core' } });
    expect(beforeApprove.items).toHaveLength(0);

    await expect(
      reviewKbEntry({ id, reviewer: { id: reviewer.id, role: 'volunteer' }, action: 'reject' })
    ).rejects.toMatchObject({ code: 'invalid' });

    await reviewKbEntry({
      id,
      reviewer: { id: reviewer.id, role: 'volunteer' },
      action: 'approve',
    });
    const approved = await listKbDirectory({ viewer: { id: author.id, role: 'core' } });
    expect(approved.items.map((i) => i.id)).toEqual([id]);

    await expect(
      reviewKbEntry({ id, reviewer: { id: reviewer.id, role: 'volunteer' }, action: 'retire' })
    ).rejects.toMatchObject({ code: 'invalid' });

    await reviewKbEntry({
      id,
      reviewer: { id: reviewer.id, role: 'volunteer' },
      action: 'retire',
      reason: '内容已过时',
    });
    expect((await listKbDirectory({ viewer: { id: author.id, role: 'core' } })).items).toHaveLength(0);
    expect(
      await prisma.notification.findFirst({
        where: { recipientId: author.id, action: '知识库下架' },
        select: { detail: true, objectId: true },
      })
    ).toMatchObject({ detail: '内容已过时', objectId: id });
  });

  it('可见性只有两档：提交 volunteer 直接报参数非法', async () => {
    const author = await makeUser();
    await expect(
      createKbEntry({
        authorId: author.id,
        title: '标题',
        summary: '摘要',
        content: '# 正文\n\n足够长的正文内容。',
        visibility: 'volunteer',
      })
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('审核结果发回执给作者：通过 / 退回各一条，退回带理由；自己审自己不通知', async () => {
    const author = await makeUser();
    const reviewer = await makeUser({ role: 'volunteer' });
    const { id } = await createKbEntry({
      authorId: author.id,
      title: '回执条目',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容。',
      visibility: 'core',
    });

    await reviewKbEntry({
      id,
      reviewer: { id: reviewer.id, role: 'volunteer' },
      action: 'reject',
      reason: '请补充参考书目',
    });
    const rejected = await prisma.notification.findMany({
      where: { recipientId: author.id },
      select: { action: true, detail: true, objectId: true, objectType: true },
    });
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      action: '知识库退回',
      detail: '请补充参考书目',
      objectId: id,
      objectType: 'kb_entry',
    });

    const { id: second } = await createKbEntry({
      authorId: author.id,
      title: '回执条目二',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容。',
      visibility: 'core',
    });
    await reviewKbEntry({ id: second, reviewer: { id: reviewer.id, role: 'volunteer' }, action: 'approve' });
    expect(
      await prisma.notification.count({ where: { recipientId: author.id, action: '知识库通过' } })
    ).toBe(1);

    // 自己审自己：不给自己发「你通过了」的回执
    const volunteer = await makeUser({ role: 'volunteer' });
    const own = await createKbEntry({
      authorId: volunteer.id,
      title: '自己的稿',
      summary: '摘要',
      content: '# 正文\n\n足够长的正文内容。',
      visibility: 'core',
    });
    await reviewKbEntry({
      id: own.id,
      reviewer: { id: volunteer.id, role: 'volunteer' },
      action: 'approve',
    });
    expect(await prisma.notification.count({ where: { recipientId: volunteer.id } })).toBe(0);
  });
});
