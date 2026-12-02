// 知识库互动接口（点赞 / 评论）的 HTTP 边界：档位、状态码与返回形状。
//
// 【为什么值得单独钉】页面闸门挡不住 curl —— 这几条断言的是「接口自己也会判档」：
// 未登录 401 / 低于 core 403 / 条目不可读 404 / 成功后计数真的变了。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { session } = vi.hoisted(() => ({ session: { token: undefined as string | undefined } }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (session.token ? { value: session.token } : undefined) }),
}));

import { GET as listComments, POST as createComment } from '@/app/api/kb/[id]/comments/route';
import { PATCH as patchEntry } from '@/app/api/kb/[id]/route';
import { POST as likeEntry } from '@/app/api/kb/[id]/like/route';
import { POST as setCategory } from '@/app/api/kb/[id]/category/route';
import { DELETE as deleteComment } from '@/app/api/kb/comments/[id]/route';
import { POST as likeComment } from '@/app/api/kb/comments/[id]/like/route';
import { createSessionToken } from '@/lib/session';
import { makeKbCategory, makeKbEntry, makeUser, prisma, resetDb } from '../helpers/db';

beforeEach(async () => {
  session.token = undefined;
  await resetDb();
});

const login = async (id: string) => {
  session.token = await createSessionToken({ uid: id, sv: 0 });
};

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (url: string, body?: unknown) =>
  new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
/** 改稿走 PATCH（与 post 同形状，只换方法）。 */
const patch = (url: string, body: unknown) =>
  new Request(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('GET/POST /api/kb/:id/comments', () => {
  it('未登录 401、低于 core 403、条目读不到 404', async () => {
    const entry = await makeKbEntry();
    expect((await listComments(new Request(`http://localhost/api/kb/${entry.id}/comments`), params(entry.id))).status).toBe(401);

    const plain = await makeUser();
    await login(plain.id);
    expect((await listComments(new Request(`http://localhost/api/kb/${entry.id}/comments`), params(entry.id))).status).toBe(403);

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    // 待审的条目对非作者不可读 → 评论区也不存在（不能拿评论反推标题）。
    const pending = await makeKbEntry({ status: 'pending' });
    expect((await listComments(new Request(`http://localhost/api/kb/${pending.id}/comments`), params(pending.id))).status).toBe(404);
  });

  it('发评论后返回节点，计数落到 kb_entries；禁言 403', async () => {
    const author = await makeUser();
    const core = await makeUser({ role: 'core' });
    const entry = await makeKbEntry({ authorId: author.id });
    await login(core.id);

    const ok = await createComment(post(`http://localhost/api/kb/${entry.id}/comments`, { content: '第一条评论' }), params(entry.id));
    expect(ok.status).toBe(200);
    const payload = await ok.json();
    expect(payload).toMatchObject({ code: 200, comment: { content: '第一条评论', is_mine: true } });
    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.commentsCount).toBe(1);

    const banned = await makeUser({ role: 'core', isBanned: true });
    await login(banned.id);
    expect(
      (await createComment(post(`http://localhost/api/kb/${entry.id}/comments`, { content: '禁言者' }), params(entry.id))).status
    ).toBe(403);
  });

  it('返回的树是楼中楼，软删父级留占位', async () => {
    const author = await makeUser();
    const core = await makeUser({ role: 'core' });
    const entry = await makeKbEntry({ authorId: author.id });
    await login(core.id);
    const parent = await (
      await createComment(post(`http://localhost/api/kb/${entry.id}/comments`, { content: '父' }), params(entry.id))
    ).json();
    await createComment(
      post(`http://localhost/api/kb/${entry.id}/comments`, { content: '子', parent_id: parent.comment.id }),
      params(entry.id)
    );

    await deleteComment(post(`http://localhost/api/kb/comments/${parent.comment.id}`, {}), params(parent.comment.id));
    const res = await listComments(new Request(`http://localhost/api/kb/${entry.id}/comments`), params(entry.id));
    const body = await res.json();
    expect(body.comments).toHaveLength(1);
    expect(body.comments[0].content).toBe('[该评论已删除]');
    expect(body.comments[0].children).toHaveLength(1);
  });
});

describe('POST /api/kb/:id/comments 的匿名开关', () => {
  it('anonymous=true 下发化名；作者关掉开关时 403，且不带 anonymous 仍可发', async () => {
    const author = await makeUser();
    const core = await makeUser({ role: 'core', username: '匿名接口测试' });
    const entry = await makeKbEntry({ authorId: author.id });
    await login(core.id);

    const anon = await (
      await createComment(
        post(`http://localhost/api/kb/${entry.id}/comments`, { content: '匿名发言', anonymous: true }),
        params(entry.id)
      )
    ).json();
    expect(anon.code).toBe(200);
    expect(anon.comment.anonymous).toBe(true);
    expect(anon.comment.author.id).toBeNull();

    await prisma.kbEntry.update({ where: { id: entry.id }, data: { allowAnonymousComments: false } });
    const blocked = await createComment(
      post(`http://localhost/api/kb/${entry.id}/comments`, { content: '还想匿名', anonymous: true }),
      params(entry.id)
    );
    expect(blocked.status).toBe(403);

    const real = await createComment(
      post(`http://localhost/api/kb/${entry.id}/comments`, { content: '实名发言' }),
      params(entry.id)
    );
    expect(real.status).toBe(200);
  });
});

describe('POST /api/kb/:id/like', () => {  it('未登录 401、非 core 403、待审条目 404、已通过条目可来回点赞', async () => {
    const entry = await makeKbEntry();
    expect((await likeEntry(post(`http://localhost/api/kb/${entry.id}/like`), params(entry.id))).status).toBe(401);

    const plain = await makeUser();
    await login(plain.id);
    expect((await likeEntry(post(`http://localhost/api/kb/${entry.id}/like`), params(entry.id))).status).toBe(403);

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const pending = await makeKbEntry({ status: 'pending' });
    expect((await likeEntry(post(`http://localhost/api/kb/${pending.id}/like`), params(pending.id))).status).toBe(404);

    const first = await (await likeEntry(post(`http://localhost/api/kb/${entry.id}/like`), params(entry.id))).json();
    expect(first).toMatchObject({ code: 200, liked: true, likes_count: 1 });
    const second = await (await likeEntry(post(`http://localhost/api/kb/${entry.id}/like`), params(entry.id))).json();
    expect(second).toMatchObject({ code: 200, liked: false, likes_count: 0 });
  });
});

describe('POST /api/kb/:id/category —— 志愿者补分类', () => {
  it('未登录 401、核心用户 403、志愿者 200 并落库', async () => {
    const author = await makeUser();
    const core = await makeUser({ role: 'core' });
    const volunteer = await makeUser({ role: 'volunteer' });
    const category = await makeKbCategory();
    const entry = await makeKbEntry({ authorId: author.id });

    expect(
      (await setCategory(post(`http://localhost/api/kb/${entry.id}/category`, { category_id: category.id }), params(entry.id))).status
    ).toBe(401);

    await login(core.id);
    expect(
      (await setCategory(post(`http://localhost/api/kb/${entry.id}/category`, { category_id: category.id }), params(entry.id))).status
    ).toBe(403);

    await login(volunteer.id);
    const ok = await setCategory(
      post(`http://localhost/api/kb/${entry.id}/category`, { category_id: category.id }),
      params(entry.id)
    );
    expect(ok.status).toBe(200);
    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.categoryId).toBe(category.id);
  });
});

describe('PATCH /api/kb/:id 改稿的禁言闸门', () => {
  it('禁言中不能改稿重提；管理员例外（与博客 PUT 同一口径）', async () => {
    // 正文要过「最小长度 + 可编译」两道闸：给一段长得足够、纯文本的正文。
    const content = '一段足够长的正文，用来通过投稿的最小长度校验。'.repeat(6);
    const banned = await makeUser({ role: 'core', isBanned: true });
    const pending = await makeKbEntry({ authorId: banned.id, status: 'pending' });
    await login(banned.id);

    const res = await patchEntry(
      patch(`http://localhost/api/kb/${pending.id}`, {
        title: '改过的标题',
        summary: '摘要',
        content,
        visibility: 'core',
      }),
      params(pending.id)
    );
    expect(res.status).toBe(403);
    // 没有改动落库（revision 不动）
    expect((await prisma.kbEntry.findUnique({ where: { id: pending.id } }))?.revision).toBe(
      pending.revision
    );

    // 管理员被禁言时仍可改（与博客 PUT 的 `!hasAdminRights(user) && isCurrentlyBanned(user)` 一致）
    const bannedAdmin = await makeUser({ role: 'admin', isBanned: true });
    const ownPending = await makeKbEntry({ authorId: bannedAdmin.id, status: 'pending' });
    await login(bannedAdmin.id);
    const ok = await patchEntry(
      patch(`http://localhost/api/kb/${ownPending.id}`, {
        title: '管理员改稿',
        summary: '摘要',
        content,
        visibility: 'core',
      }),
      params(ownPending.id)
    );
    expect(ok.status).toBe(200);
  });
});

describe('DELETE /api/kb/comments/:id 与评论点赞', () => {
  it('他人无权删；管理员删他人评论必须给理由', async () => {
    const author = await makeUser();
    const reader = await makeUser({ role: 'core' });
    const admin = await makeUser({ role: 'admin' });
    const entry = await makeKbEntry({ authorId: author.id });
    await login(reader.id);
    const created = await (
      await createComment(post(`http://localhost/api/kb/${entry.id}/comments`, { content: '待删' }), params(entry.id))
    ).json();
    const commentId = created.comment.id;

    const stranger = await makeUser({ role: 'core' });
    await login(stranger.id);
    expect((await deleteComment(post(`http://localhost/api/kb/comments/${commentId}`, {}), params(commentId))).status).toBe(403);

    await login(admin.id);
    expect((await deleteComment(post(`http://localhost/api/kb/comments/${commentId}`, {}), params(commentId))).status).toBe(400);
    const withReason = await deleteComment(
      post(`http://localhost/api/kb/comments/${commentId}`, { reason: '违规内容' }),
      params(commentId)
    );
    expect(withReason.status).toBe(200);
    expect(await prisma.adminActionLog.count({ where: { action: 'delete_comment', objectType: 'kb_comment' } })).toBe(1);
  });

  it('评论点赞：未登录 401、成功后计数为 1', async () => {
    const author = await makeUser();
    const reader = await makeUser({ role: 'core' });
    const entry = await makeKbEntry({ authorId: author.id });
    await login(reader.id);
    const created = await (
      await createComment(post(`http://localhost/api/kb/${entry.id}/comments`, { content: '被点赞' }), params(entry.id))
    ).json();
    const commentId = created.comment.id;

    session.token = undefined;
    expect((await likeComment(post(`http://localhost/api/kb/comments/${commentId}/like`), params(commentId))).status).toBe(401);

    // 评论点赞与文章点赞同档：core+ 才能点（作者本人是普通账号，点不了）。
    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const liked = await (await likeComment(post(`http://localhost/api/kb/comments/${commentId}/like`), params(commentId))).json();
    expect(liked).toMatchObject({ code: 200, liked: true, likes_count: 1 });
  });
});
