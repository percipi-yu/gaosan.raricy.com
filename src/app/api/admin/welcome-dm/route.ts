import { getCurrentUser, isOwner } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import {
  getWelcomeDmSettings,
  isWelcomeDmRole,
  saveWelcomeDmSetting,
  WELCOME_DM_ROLE_LABEL,
  type WelcomeDmSetting,
} from '@/lib/welcome-dm';

// /api/admin/welcome-dm —— 新用户欢迎私聊的正文（**仅站长**）
//
// 【为什么收在站长这一档，而不是跟批量私聊一起给管理员】这条私聊是以**站长本人**的
// 名义发出的（发送者就是 `role='owner'` 的账号，见 src/lib/welcome-dm.ts），文案等于
// 替站长说第一句话。批量私聊是管理员的日常运营手段，两者的权限面不同：
//   · `/api/admin/dm`（现在给这批人发一条）→ 管理员及以上
//   · `/api/admin/welcome-dm`（以后每个新用户收到什么）→ 仅站长
// 页面上的两块欢迎语面板同样按 owner 渲染（src/app/admin/dm/page.tsx）——
// 不渲染「点了必然 403」的控件。
//
// 【按档位分两条】`core` / `volunteer` 各一份文案，注册时按新用户实际档位选一条发
// （判定在 src/lib/welcome-dm.ts）。GET 一次返回两档；PUT 必须显式带 `role` ——
// 不给默认值：漏传就改错档位，而那个错是静默的（他不会报错，只是发错文案）。
//
// 【空串 = 不发】没有 enabled 开关：清空某一档就是关掉它。理由见 src/lib/welcome-dm.ts。
async function requireOwnerUser() {
  const user = await getCurrentUser();
  return isOwner(user) ? user : null;
}

/** 两档共用的响应形状（`updated_*` 让界面能交代「谁什么时候改的」）。 */
function serialize(setting: WelcomeDmSetting) {
  return {
    content: setting.content,
    updated_at: setting.updatedAt ? setting.updatedAt.toISOString() : null,
    updated_by: setting.updatedBy,
  };
}

// GET — 两档各自的文案 + 最后修改者
export async function GET() {
  if (!(await requireOwnerUser())) return apiErr(403, '需要站长权限');
  const settings = await getWelcomeDmSettings();
  return apiOk({
    core: serialize(settings.core),
    volunteer: serialize(settings.volunteer),
  });
}

// PUT — 保存某一档的文案（body: { role: 'core' | 'volunteer', content: string }；空串 = 关闭）
export async function PUT(req: Request) {
  const user = await requireOwnerUser();
  if (!user) return apiErr(403, '需要站长权限');

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiErr(400, '请求体格式错误');
  }

  // 非白名单值（含缺省、旧版的单文案调用）→ 400：调用方必须当场知道，而不是被默默
  // 当成某一档保存。
  const role = body.role;
  if (!isWelcomeDmRole(role)) return apiErr(400, '无效的档位');

  const result = await saveWelcomeDmSetting(role, body.content, user.id);
  if (!result.ok) return apiErr(400, result.message);

  const label = WELCOME_DM_ROLE_LABEL[role];
  return apiOk(
    { role, ...serialize(result.setting) },
    // 空串是合法的「关掉」：文案要说清它生效的方式，免得站长以为保存失败了。
    result.setting.content
      ? `已保存，${label}注册后会收到这条私聊`
      : `已清空，${label}注册时不会收到私聊`
  );
}
