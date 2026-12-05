// 新用户欢迎私聊：按注册档位分别存文案 + 站长自动发出一条。
//
// 这条链路跨了两套东西（site_settings 配置 / chat 会话与消息），所以钉的是**结果**：
// 收件人侧栏里真的多了一个会话、消息的正文与作者都对、关掉时不发。
// 另外钉住「两档互不回退」—— 志愿者那条没配时，绝不能把核心用户那条发给志愿者。
import { beforeEach, describe, expect, it } from 'vitest';
import { makeUser, prisma, resetDb } from '../helpers/db';
import { listChannelsForUser } from '@/lib/chat-service';
import { CHAT_TEXT_MAX } from '@/lib/chat-shared';
import {
  getWelcomeDmSetting,
  getWelcomeDmSettings,
  saveWelcomeDmSetting,
  sendWelcomeDm,
} from '@/lib/welcome-dm';

beforeEach(resetDb);

/** 收件人侧所有私聊会话里的消息（用例里每人最多一个会话）。 */
async function directMessagesOf(userId: string) {
  const direct = (await listChannelsForUser(userId, true)).filter((c) => c.kind === 'direct');
  if (direct.length === 0) return [];
  return prisma.chatMessage.findMany({
    where: { channelId: direct[0].id },
    select: { content: true, authorId: true },
    orderBy: { createdAt: 'asc' },
  });
}

describe('欢迎私聊：配置（按档位）', () => {
  it('两档分别保存、分别读回，且记下最后修改人', async () => {
    const admin = await makeUser({ role: 'admin' });
    await saveWelcomeDmSetting('core', '核心用户欢迎语', admin.id);
    await saveWelcomeDmSetting('volunteer', '志愿者欢迎语', admin.id);

    const settings = await getWelcomeDmSettings();
    expect(settings.core.content).toBe('核心用户欢迎语');
    expect(settings.volunteer.content).toBe('志愿者欢迎语');
    expect(settings.core.updatedBy).toBe(admin.username);
    expect(settings.volunteer.updatedBy).toBe(admin.username);
    expect(settings.core.updatedAt).not.toBeNull();
    expect(settings.volunteer.updatedAt).not.toBeNull();
  });

  it('清空某一档只关掉那一档，另一档原样保留', async () => {
    const admin = await makeUser({ role: 'admin' });
    await saveWelcomeDmSetting('core', '留着', admin.id);
    await saveWelcomeDmSetting('volunteer', '会被清空', admin.id);

    const cleared = await saveWelcomeDmSetting('volunteer', '   ', admin.id);
    expect(cleared.ok).toBe(true);
    expect((await getWelcomeDmSetting('volunteer')).content).toBe('');
    expect((await getWelcomeDmSetting('core')).content).toBe('留着');
  });

  it('超长被拒（两档同一口径）', async () => {
    const admin = await makeUser({ role: 'admin' });
    const tooLong = await saveWelcomeDmSetting('core', '字'.repeat(CHAT_TEXT_MAX + 1), admin.id);
    expect(tooLong).toMatchObject({ ok: false });
  });
});

describe('欢迎私聊：按注册档位选文案', () => {
  it('core 新用户收到 core 那条，volunteer 新用户收到 volunteer 那条', async () => {
    const owner = await makeUser({ role: 'owner' });
    const coreUser = await makeUser({ role: 'core' });
    const volunteer = await makeUser({ role: 'volunteer' });
    await saveWelcomeDmSetting('core', '核心用户：先看知识库', owner.id);
    await saveWelcomeDmSetting('volunteer', '志愿者：审核在 /kb/review', owner.id);

    expect(await sendWelcomeDm(coreUser.id)).toMatchObject({ sent: true });
    expect(await sendWelcomeDm(volunteer.id)).toMatchObject({ sent: true });

    await expect(directMessagesOf(coreUser.id)).resolves.toEqual([
      { content: '核心用户：先看知识库', authorId: owner.id },
    ]);
    await expect(directMessagesOf(volunteer.id)).resolves.toEqual([
      { content: '志愿者：审核在 /kb/review', authorId: owner.id },
    ]);
  });

  it('志愿者的文案没配时不发，也不回退成核心用户那条', async () => {
    const owner = await makeUser({ role: 'owner' });
    await saveWelcomeDmSetting('core', '只有核心用户这条', owner.id);
    const volunteer = await makeUser({ role: 'volunteer' });

    expect(await sendWelcomeDm(volunteer.id)).toMatchObject({
      sent: false,
      reason: 'not_configured',
    });
    await expect(directMessagesOf(volunteer.id)).resolves.toEqual([]);
  });

  it('普通用户不在欢迎语档位里：不发，也不当成「没配置」', async () => {
    const owner = await makeUser({ role: 'owner' });
    await saveWelcomeDmSetting('core', '核心用户欢迎语', owner.id);
    const plain = await makeUser({ role: 'user' });

    expect(await sendWelcomeDm(plain.id)).toMatchObject({ sent: false, reason: 'not_eligible' });
    await expect(directMessagesOf(plain.id)).resolves.toEqual([]);
  });

  it('没有配置 / 没有站长 是两种正常的不发', async () => {
    const fresh = await makeUser({ role: 'core' });
    expect(await sendWelcomeDm(fresh.id)).toMatchObject({ sent: false, reason: 'not_configured' });

    // 有文案但没有站长账号
    await saveWelcomeDmSetting('core', '欢迎', fresh.id);
    expect(await sendWelcomeDm(fresh.id)).toMatchObject({ sent: false, reason: 'no_owner' });
  });

  it('发不出去也不抛 —— 注册主流程不能被它带崩', async () => {
    const owner = await makeUser({ role: 'owner' });
    await saveWelcomeDmSetting('core', '欢迎', owner.id);
    // 不存在的用户：查不到档位就回报 reason，不抛
    await expect(sendWelcomeDm('no-such-user')).resolves.toMatchObject({ sent: false });
  });
});
