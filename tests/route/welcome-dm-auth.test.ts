// ─────────────────────────────────────────────────────────────────────────────
// welcome-dm-auth.test.ts —— 欢迎私聊文案只有站长能读能改
//
// 【闸门在哪】`/api/admin/welcome-dm` 的 GET / PUT 都判 `isOwner`（不是
// `hasAdminRights`）：这条私聊以**站长本人**的名义发出，管理员能改就等于替站长说话。
// 页面侧也只在 owner 时渲染那两块面板（`/admin/dm`），但这里钉的是**接口** ——
// 藏控件挡不住 curl。
//
// 【为什么值得一条用例】权限从 admin+ 收到 owner 只是一行改动，而写错的症状是静默的：
// 管理员点进去照样 200、照样保存成功，没有任何人会觉得「权限太大」。
//
// 【判据】状态码 + 库里的行数（有没有真的落库），不钉提示文案。
// ─────────────────────────────────────────────────────────────────────────────

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { auth } = vi.hoisted(() => ({
  auth: { user: null as { id: string; role: string; archivedAt: Date | null } | null },
}));

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  getCurrentUser: async () => auth.user,
}));

import { makeUser, prisma, resetDb } from '../helpers/db';
import { GET, PUT } from '@/app/api/admin/welcome-dm/route';

const put = (body: unknown) =>
  new Request('http://localhost/api/admin/welcome-dm', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  await resetDb();
  auth.user = null;
});

describe('欢迎私聊文案：只有站长能读能改', () => {
  it('管理员：GET / PUT 都是 403，且一个字都没落库', async () => {
    const admin = await makeUser({ role: 'admin' });
    auth.user = { id: admin.id, role: 'admin', archivedAt: null };

    expect((await GET()).status).toBe(403);
    expect((await PUT(put({ role: 'core', content: '管理员改的' }))).status).toBe(403);
    await expect(prisma.siteSetting.count()).resolves.toBe(0);
  });

  it('志愿者 / 核心用户同样被挡（不是「admin 以下就随便改」）', async () => {
    for (const role of ['volunteer', 'core'] as const) {
      const user = await makeUser({ role });
      auth.user = { id: user.id, role, archivedAt: null };
      expect((await GET()).status).toBe(403);
      expect((await PUT(put({ role: 'core', content: 'x' }))).status).toBe(403);
    }
    await expect(prisma.siteSetting.count()).resolves.toBe(0);
  });

  it('未登录：403', async () => {
    expect((await GET()).status).toBe(403);
    expect((await PUT(put({ role: 'core', content: 'x' }))).status).toBe(403);
  });

  it('站长：两档读得回，改得动对应那一档', async () => {
    const owner = await makeUser({ role: 'owner' });
    auth.user = { id: owner.id, role: 'owner', archivedAt: null };

    const saved = await PUT(put({ role: 'volunteer', content: '志愿者欢迎语' }));
    expect(saved.status).toBe(200);

    const res = await GET();
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      core: { content: string };
      volunteer: { content: string; updated_by: string | null };
    };
    expect(data.core.content).toBe('');
    expect(data.volunteer.content).toBe('志愿者欢迎语');
    expect(data.volunteer.updated_by).toBe(owner.username);
  });

  it('档位缺省 / 非法：站长也只得 400，不静默落到某一档', async () => {
    const owner = await makeUser({ role: 'owner' });
    auth.user = { id: owner.id, role: 'owner', archivedAt: null };

    expect((await PUT(put({ content: 'x' }))).status).toBe(400);
    expect((await PUT(put({ role: 'owner', content: 'x' }))).status).toBe(400);
    await expect(prisma.siteSetting.count()).resolves.toBe(0);
  });
});
