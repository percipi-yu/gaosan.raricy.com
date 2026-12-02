// 管理员批量私聊：谁能发、发给谁、发不出去的那些去哪了。
//
// 【为什么不测文案】页面文案不进测试（docs/testing.md 的两条硬口径）。这里钉的是
// 语义：self / not_core / archived / duplicate 的跳过、真会建出私聊会话并要求成员可见、
// 单次上限、非管理员 403。
import { beforeEach, describe, expect, it } from 'vitest';
import { makeUser, prisma, resetDb } from '../helpers/db';
import { MAX_DM_RECIPIENTS, sendAdminDirectMessages } from '@/lib/admin-dm-service';
import { listChannelsForUser } from '@/lib/chat-service';

beforeEach(resetDb);

const send = (opts: Parameters<typeof sendAdminDirectMessages>[0]) => sendAdminDirectMessages(opts);

describe('管理员批量私聊', () => {
  it('给核心用户各发一条：会话真的建出来，收件人侧栏能看到', async () => {
    const admin = await makeUser({ role: 'admin' });
    const a = await makeUser({ role: 'core' });
    const b = await makeUser({ role: 'volunteer' });

    const result = await send({
      adminId: admin.id,
      adminRole: 'admin',
      recipientIds: [a.id, b.id, a.id],
      content: '开学提醒',
    });
    expect(result).not.toHaveProperty('error');
    if ('error' in result) return;

    expect(result.sent).toBe(2);
    // 重复勾选只记一条原因、不重复发送
    expect(result.skipped.filter((s) => s.reason === 'duplicate')).toHaveLength(1);

    for (const peer of [a, b]) {
      const channels = await listChannelsForUser(peer.id, true);
      const direct = channels.filter((c) => c.kind === 'direct');
      expect(direct).toHaveLength(1);
      const messages = await prisma.chatMessage.findMany({
        where: { channelId: direct[0].id },
        select: { content: true, authorId: true },
      });
      expect(messages).toEqual([{ content: '开学提醒', authorId: admin.id }]);
    }
  });

  it('跳过自己不发给普通用户 / 归档账号 / 不存在的 id', async () => {
    const admin = await makeUser({ role: 'owner' });
    const core = await makeUser({ role: 'core' });
    const plain = await makeUser();
    const archived = await makeUser({ role: 'core' });
    // makeUser 不接 archivedAt：归档要走 update（账号归档是 CLI/service 的写路径）
    await prisma.user.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });

    const result = await send({
      adminId: admin.id,
      adminRole: 'owner',
      recipientIds: [admin.id, core.id, plain.id, archived.id, 'no-such-user'],
      content: '通知',
    });
    if ('error' in result) throw new Error(result.message);

    expect(result.sent).toBe(1);
    const reasons = result.skipped.map((s) => s.reason).sort();
    // 归档账号在 `withArchiveScope` 的查询作用域里等于不存在 → 记为 not_found
    //（服务层还有一条 archived 分支作为防御，见 admin-dm-service 的说明）。
    expect(reasons).toEqual(['not_core', 'not_found', 'not_found', 'self']);
  });

  it('非管理员、空内容、超上限都被服务端挡下', async () => {
    const core = await makeUser({ role: 'core' });
    const target = await makeUser({ role: 'core' });

    expect(
      await send({ adminId: core.id, adminRole: 'core', recipientIds: [target.id], content: 'x' })
    ).toMatchObject({ error: 'forbidden' });

    const admin = await makeUser({ role: 'admin' });
    expect(
      await send({ adminId: admin.id, adminRole: 'admin', recipientIds: [target.id], content: '   ' })
    ).toMatchObject({ error: 'empty' });
    expect(
      await send({ adminId: admin.id, adminRole: 'admin', recipientIds: [], content: 'x' })
    ).toMatchObject({ error: 'invalid' });
    expect(
      await send({
        adminId: admin.id,
        adminRole: 'admin',
        recipientIds: Array.from({ length: MAX_DM_RECIPIENTS + 1 }, (_, i) => `u${i}`),
        content: 'x',
      })
    ).toMatchObject({ error: 'too_many' });
  });
});
