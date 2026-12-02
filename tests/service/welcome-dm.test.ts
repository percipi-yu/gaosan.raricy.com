// 新用户欢迎私聊：文案存储 + 站长自动发出一条私聊。
//
// 这条链路跨了两套东西（site_settings 配置 / chat 会话与消息），所以钉的是**结果**：
// 收件人侧栏里真的多了一个会话、消息的正文与作者都对、关掉时不发。
import { beforeEach, describe, expect, it } from 'vitest';
import { makeUser, prisma, resetDb } from '../helpers/db';
import { listChannelsForUser } from '@/lib/chat-service';
import { CHAT_TEXT_MAX } from '@/lib/chat-shared';
import {
  getWelcomeDmSetting,
  saveWelcomeDmSetting,
  sendWelcomeDm,
} from '@/lib/welcome-dm';

beforeEach(resetDb);

describe('欢迎私聊：配置', () => {
  it('保存后读得回来，且记下最后修改人', async () => {
    const admin = await makeUser({ role: 'admin' });
    const saved = await saveWelcomeDmSetting('欢迎来到高三：？', admin.id);
    expect(saved.ok).toBe(true);

    const setting = await getWelcomeDmSetting();
    expect(setting.content).toBe('欢迎来到高三：？');
    expect(setting.updatedBy).toBe(admin.username);
    expect(setting.updatedAt).not.toBeNull();
  });

  it('空串是合法的「关掉」，超长被拒', async () => {
    const admin = await makeUser({ role: 'admin' });
    await saveWelcomeDmSetting('先写点东西', admin.id);
    const cleared = await saveWelcomeDmSetting('   ', admin.id);
    expect(cleared.ok).toBe(true);
    expect((await getWelcomeDmSetting()).content).toBe('');

    const tooLong = await saveWelcomeDmSetting('字'.repeat(CHAT_TEXT_MAX + 1), admin.id);
    expect(tooLong).toMatchObject({ ok: false });
  });
});

describe('欢迎私聊：发送', () => {
  it('新用户收到站长的一条私聊，侧栏里真的多出这个会话', async () => {
    const owner = await makeUser({ role: 'owner' });
    const fresh = await makeUser({ role: 'core' });
    await saveWelcomeDmSetting('有问题可以先看知识库', owner.id);

    const outcome = await sendWelcomeDm(fresh.id);
    expect(outcome).toMatchObject({ sent: true });

    const direct = (await listChannelsForUser(fresh.id, true)).filter((c) => c.kind === 'direct');
    expect(direct).toHaveLength(1);
    const messages = await prisma.chatMessage.findMany({
      where: { channelId: direct[0].id },
      select: { content: true, authorId: true },
    });
    expect(messages).toEqual([{ content: '有问题可以先看知识库', authorId: owner.id }]);
  });

  it('没配置 / 没有站长 / 自己注册是不发的三种正常情况', async () => {
    const fresh = await makeUser({ role: 'core' });
    expect(await sendWelcomeDm(fresh.id)).toMatchObject({ sent: false, reason: 'not_configured' });

    // 有文案但没有站长账号
    await saveWelcomeDmSetting('欢迎', fresh.id);
    expect(await sendWelcomeDm(fresh.id)).toMatchObject({ sent: false, reason: 'no_owner' });

    // 站长自己（理论上不会有第二条 owner，仍然是防御分支）
    const owner = await makeUser({ role: 'owner' });
    expect(await sendWelcomeDm(owner.id)).toMatchObject({ sent: false, reason: 'self' });
  });

  it('发不出去也不抛 —— 注册主流程不能被它带崩', async () => {
    const owner = await makeUser({ role: 'owner' });
    await saveWelcomeDmSetting('欢迎', owner.id);
    // 不存在的用户：建会话会失败，但函数只回报 reason
    await expect(sendWelcomeDm('no-such-user')).resolves.toMatchObject({ sent: false });
  });
});
