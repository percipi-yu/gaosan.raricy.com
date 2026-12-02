// ─────────────────────────────────────────────────────────────────────────────
// welcome-dm.ts — 新用户注册后的「欢迎私聊」：文案存储 + 发送
//
// 【为什么是一条私聊，不是通知】通知进铃铛、要用户自己去点；私聊会真的在「私聊」里
// 出现一个会话，新用户点开就能回。而注册出来的账号是 **core**（见 account-service），
// 所以他有资格进 /chat —— 这一条能立刻被看到，不需要额外放宽任何门禁。
//
// 【谁发的】站长（`role='owner'`）。私聊消息必须有真实的 author_id（外键 + 申诉/删除
// 日志都靠它），所以不能是「系统」这个不存在的账号。
//
// 【文案存哪】`site_settings` 表的 `welcome_dm` 键（迁移 52）。**空串 = 没配置 =
// 不发** —— 没有单独的 enabled 列，两个字段表达同一件事迟早出现「开着但内容为空」。
//
// 【失败绝不影响注册】注册已经成功、会话已经签发；这条私聊是「尽量送达」。任何异常
// 都在这里吃掉并记一条 console.error —— 让新用户因为一条欢迎语而看到 500 是最坏的取舍。
//
// 【限频】发送走 `startDirectChannel`，它自带「发起会话 20/分钟」（按**发起者**=站长计数）。
// 也就是说一分钟内第 21 个新用户会收不到欢迎语。注册本身有邀请码 + 每 IP 密码预算两道
// 闸，正常不可能撞到；真撞到了就记日志，不为此开一条绕过限频的内部通道 —— 那等于给
// 注册流程留一个可以刷频道行的口子。
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db';
import { nowForDb } from './db-time';
import { sendMessage, startDirectChannel } from './chat-service';
import { CHAT_TEXT_MAX } from './chat-shared';

/** `site_settings` 里存欢迎私聊正文的键。 */
export const WELCOME_DM_KEY = 'welcome_dm';

export interface WelcomeDmSetting {
  /** 正文；空串 = 未配置（不发）。 */
  content: string;
  updatedAt: Date | null;
  /** 最后修改者的用户名（查不到时 null）。 */
  updatedBy: string | null;
}

/** 读当前配置（未配置时返回空内容）。 */
export async function getWelcomeDmSetting(): Promise<WelcomeDmSetting> {
  const row = await prisma.siteSetting.findUnique({
    where: { key: WELCOME_DM_KEY },
    select: { value: true, updatedAt: true, updatedBy: true },
  });
  if (!row) return { content: '', updatedAt: null, updatedBy: null };
  const editor = row.updatedBy
    ? await prisma.user.findUnique({ where: { id: row.updatedBy }, select: { username: true } })
    : null;
  return { content: row.value, updatedAt: row.updatedAt, updatedBy: editor?.username ?? null };
}

export type SaveWelcomeDmResult =
  | { ok: true; setting: WelcomeDmSetting }
  | { ok: false; message: string };

/**
 * 保存配置。**空串是合法值**（= 关掉欢迎语），与「没保存过」的差别只在
 * `updatedAt` 上 —— 界面上两者都表现为「不发」。
 */
export async function saveWelcomeDmSetting(
  raw: unknown,
  actorId: string
): Promise<SaveWelcomeDmResult> {
  const content = typeof raw === 'string' ? raw.trim() : '';
  if (content.length > CHAT_TEXT_MAX) {
    return { ok: false, message: `内容不能超过 ${CHAT_TEXT_MAX} 字` };
  }
  await prisma.siteSetting.upsert({
    where: { key: WELCOME_DM_KEY },
    create: { key: WELCOME_DM_KEY, value: content, updatedAt: nowForDb(), updatedBy: actorId },
    update: { value: content, updatedAt: nowForDb(), updatedBy: actorId },
  });
  return { ok: true, setting: await getWelcomeDmSetting() };
}

export type WelcomeDmOutcome =
  | { sent: true; channelId: string }
  | { sent: false; reason: 'not_configured' | 'no_owner' | 'self' | 'failed' };

/**
 * 给一个新注册的用户发欢迎私聊。
 *
 * 调用点：`POST /api/auth/register` 的成功分支（注册已提交、会话已签发之后）。
 * 返回结构只为可观测性 —— 调用方不需要据此回滚任何东西。
 */
export async function sendWelcomeDm(newUserId: string): Promise<WelcomeDmOutcome> {
  try {
    const { content } = await getWelcomeDmSetting();
    if (!content) return { sent: false, reason: 'not_configured' };

    const owner = await prisma.user.findFirst({
      where: { role: 'owner', archivedAt: null },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!owner) return { sent: false, reason: 'no_owner' };
    if (owner.id === newUserId) return { sent: false, reason: 'self' };

    const channel = await startDirectChannel(owner.id, newUserId);
    if (!channel.ok) {
      console.error(`[welcome-dm] 建会话失败（user=${newUserId}）: ${channel.message}`);
      return { sent: false, reason: 'failed' };
    }

    const message = await sendMessage({
      channelId: channel.channel.id,
      authorId: owner.id,
      content,
    });
    if (!message.ok) {
      console.error(`[welcome-dm] 发消息失败（user=${newUserId}）: ${message.message}`);
      return { sent: false, reason: 'failed' };
    }
    return { sent: true, channelId: channel.channel.id };
  } catch (e) {
    // 注册主流程优先：这里只留痕，不向上抛。
    console.error(`[welcome-dm] 未预期错误（user=${newUserId}）:`, e);
    return { sent: false, reason: 'failed' };
  }
}
