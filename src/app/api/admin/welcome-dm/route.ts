import { getCurrentUser, hasAdminRights } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import {
  getWelcomeDmSettings,
  isWelcomeDmRole,
  saveWelcomeDmSetting,
  WELCOME_DM_ROLE_LABEL,
  type WelcomeDmSetting,
} from '@/lib/welcome-dm';

// /api/admin/welcome-dm —— 新用户欢迎私聊的正文（**管理员及以上**）
//
// 【为什么和 /api/admin/dm 同档】两者都是「以站务身份私聊用户」的能力，权限面相同：
// 能群发的人自然也能改这条欢迎语。页面闸门在 admin/dm 的 layout（requireAdmin），
// 这里再判一次 —— 只藏按钮挡不住 curl。
//
// 【按档位分两条】`core` / `volunteer` 各一份文案，注册时按新用户实际档位选一条发
// （判定在 src/lib/welcome-dm.ts）。GET 一次返回两档；PUT 必须显式带 `role` ——
// 不给默认值：漏传就改错档位，而那个错是静默的（他不会报错，只是发错文案）。
//
// 【空串 = 不发】没有 enabled 开关：清空某一档就是关掉它。理由见 src/lib/welcome-dm.ts。
async function requireAdminUser() {
  const user = await getCurrentUser();
  return hasAdminRights(user) ? user : null;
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
  if (!(await requireAdminUser())) return apiErr(403, '需要管理员权限');
  const settings = await getWelcomeDmSettings();
  return apiOk({
    core: serialize(settings.core),
    volunteer: serialize(settings.volunteer),
  });
}

// PUT — 保存某一档的文案（body: { role: 'core' | 'volunteer', content: string }；空串 = 关闭）
export async function PUT(req: Request) {
  const user = await requireAdminUser();
  if (!user) return apiErr(403, '需要管理员权限');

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
    // 空串是合法的「关掉」：文案要说清它生效的方式，免得管理员以为保存失败了。
    result.setting.content
      ? `已保存，${label}注册后会收到这条私聊`
      : `已清空，${label}注册时不会收到私聊`
  );
}
