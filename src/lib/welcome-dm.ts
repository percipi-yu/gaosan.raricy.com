// ─────────────────────────────────────────────────────────────────────────────
// welcome-dm.ts — 新用户注册后的「欢迎私聊」：按档位分别存文案 + 发送
//
// 【为什么是一条私聊，不是通知】通知进铃铛、要用户自己去点；私聊会真的在「私聊」里
// 出现一个会话，新用户点开就能回。而注册出来的账号是 **core 或 volunteer**（见
// account-service），两者都有资格进 /chat —— 这一条能立刻被看到，不需要额外放宽门禁。
//
// 【为什么按档位分两条】注册时的档位由邀请码决定（`invite-code.ts` 的 INVITE_ROLES），
// 而两类新用户要做的事不同：核心用户要的是「站内功能怎么用」，志愿者要的是「审核怎么走」。
// 一条写给所有人的欢迎语只能取交集，等于对谁都没说到点上。文案因此按档位分别存：
//   `welcome_dm_core` / `welcome_dm_volunteer`（`site_settings` KV，键名即语义）。
// 迁移 55 把旧键 `welcome_dm` 的正文**原样复制**进这两个键 —— 升级后行为不变，
// 站长再去后台分别改写。旧键保留但本文件不再读它（回滚时旧代码还认它）。
//
// 【哪一档有文案】只有 core / volunteer。`user` 是「有账号但没有成员资格」的档位，
// 它连 /chat 都进不去（requireCoreUser），发私聊等于写进一个他打不开的会话 ——
// 所以 `not_eligible` 是**正常分支**，不是错误，也不写日志。
// 同理，把普通用户**后来**提拔成 core / volunteer 也不补发：本函数只服务「注册」这一件事，
// 提权走的是站长在用户管理里的动作，那里已经有通知/私聊的常规入口。
//
// 【谁发的】站长（`role='owner'`）。私聊消息必须有真实的 author_id（外键 + 申诉/删除
// 日志都靠它），所以不能是「系统」这个不存在的账号。
//
// 【空串 = 没配置 = 不发】每个档位一个 key，没有单独的 enabled 列 —— 两个字段表达
// 同一件事迟早出现「开着但内容为空」。某档留空只关掉那一档，另一档不受影响。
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

/**
 * 有欢迎私聊的档位 —— **只有这两档**，与 `invite-code.ts` 的 INVITE_ROLES 同集合。
 *
 * 保持同集合是刻意的：注册只会产出这两个档位，所以「能注册出来的档位」与「有欢迎语的
 * 档位」不该分叉。加档时两处一起改（另见本文件头的 `not_eligible` 说明）。
 */
export const WELCOME_DM_ROLES = ['core', 'volunteer'] as const;

export type WelcomeDmRole = (typeof WELCOME_DM_ROLES)[number];

/**
 * 档位 → `site_settings` 键。**键名不能再改**：改了就等于把已配置的文案丢在旧键里
 * 静默失效（`site_settings` 是 KV，没有别处登记这些键）。
 */
export const WELCOME_DM_KEYS: Record<WelcomeDmRole, string> = {
  core: 'welcome_dm_core',
  volunteer: 'welcome_dm_volunteer',
};

/** 人类可读的档位名（管理端面板标题与提示共用）。 */
export const WELCOME_DM_ROLE_LABEL: Record<WelcomeDmRole, string> = {
  core: '核心用户',
  volunteer: '志愿者',
};

/** 请求里的档位是否合法；不认识的一律 false（由调用方报 400，不静默挑一档）。 */
export function isWelcomeDmRole(raw: unknown): raw is WelcomeDmRole {
  return typeof raw === 'string' && (WELCOME_DM_ROLES as readonly string[]).includes(raw);
}

export interface WelcomeDmSetting {
  /** 正文；空串 = 该档未配置（不发）。 */
  content: string;
  updatedAt: Date | null;
  /** 最后修改者的用户名（查不到时 null）。 */
  updatedBy: string | null;
}

/** 读某一档的配置（未配置时返回空内容）。 */
export async function getWelcomeDmSetting(role: WelcomeDmRole): Promise<WelcomeDmSetting> {
  const row = await prisma.siteSetting.findUnique({
    where: { key: WELCOME_DM_KEYS[role] },
    select: { value: true, updatedAt: true, updatedBy: true },
  });
  if (!row) return { content: '', updatedAt: null, updatedBy: null };
  const editor = row.updatedBy
    ? await prisma.user.findUnique({ where: { id: row.updatedBy }, select: { username: true } })
    : null;
  return { content: row.value, updatedAt: row.updatedAt, updatedBy: editor?.username ?? null };
}

/** 一次读齐两档（管理端页面用；两档各判各的，不互相回退）。 */
export async function getWelcomeDmSettings(): Promise<Record<WelcomeDmRole, WelcomeDmSetting>> {
  const [core, volunteer] = await Promise.all(
    WELCOME_DM_ROLES.map((role) => getWelcomeDmSetting(role))
  );
  return { core, volunteer };
}

export type SaveWelcomeDmResult =
  | { ok: true; setting: WelcomeDmSetting }
  | { ok: false; message: string };

/**
 * 保存某一档的配置。**空串是合法值**（= 关掉这一档的欢迎语），与「没保存过」的差别只在
 * `updatedAt` 上 —— 界面上两者都表现为「不发」。
 */
export async function saveWelcomeDmSetting(
  role: WelcomeDmRole,
  raw: unknown,
  actorId: string
): Promise<SaveWelcomeDmResult> {
  const content = typeof raw === 'string' ? raw.trim() : '';
  if (content.length > CHAT_TEXT_MAX) {
    return { ok: false, message: `内容不能超过 ${CHAT_TEXT_MAX} 字` };
  }
  const key = WELCOME_DM_KEYS[role];
  await prisma.siteSetting.upsert({
    where: { key },
    create: { key, value: content, updatedAt: nowForDb(), updatedBy: actorId },
    update: { value: content, updatedAt: nowForDb(), updatedBy: actorId },
  });
  return { ok: true, setting: await getWelcomeDmSetting(role) };
}

export type WelcomeDmOutcome =
  | { sent: true; channelId: string }
  | {
      sent: false;
      reason: 'not_configured' | 'no_owner' | 'self' | 'failed' | 'not_eligible';
    };

/**
 * 给一个新注册的用户发欢迎私聊 —— **按他实际落到的档位选文案**。
 *
 * 档位在这里从库里读，而不是由调用方传进来：注册的档位来自邀请码，谁传错一份都是静默
 * 发错文案（或干脆漏发），而这里多一次主键查询就能让「文案 = 这个人的档位」恒成立。
 *
 * 调用点：`POST /api/auth/register` 的成功分支（注册已提交、会话已签发之后）。
 * 返回结构只为可观测性 —— 调用方不需要据此回滚任何东西。
 */
export async function sendWelcomeDm(newUserId: string): Promise<WelcomeDmOutcome> {
  try {
    const target = await prisma.user.findUnique({
      where: { id: newUserId },
      select: { role: true },
    });
    if (!target) return { sent: false, reason: 'failed' };
    if (!isWelcomeDmRole(target.role)) return { sent: false, reason: 'not_eligible' };

    const { content } = await getWelcomeDmSetting(target.role);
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
