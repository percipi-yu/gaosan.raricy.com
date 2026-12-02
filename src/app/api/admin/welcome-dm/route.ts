import { getCurrentUser, hasAdminRights } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import { getWelcomeDmSetting, saveWelcomeDmSetting } from '@/lib/welcome-dm';

// /api/admin/welcome-dm —— 新用户欢迎私聊的正文（**管理员及以上**）
//
// 【为什么和 /api/admin/dm 同档】两者都是「以站务身份私聊用户」的能力，权限面相同：
// 能群发的人自然也能改这条欢迎语。页面闸门在 admin/dm 的 layout（requireAdmin），
// 这里再判一次 —— 只藏按钮挡不住 curl。
//
// 【空串 = 不发】没有 enabled 开关：清空内容就是关掉它。理由见 src/lib/welcome-dm.ts。
async function requireAdminUser() {
  const user = await getCurrentUser();
  return hasAdminRights(user) ? user : null;
}

// GET — 当前文案 + 最后修改者（界面上用来交代「谁什么时候改的」）
export async function GET() {
  if (!(await requireAdminUser())) return apiErr(403, '需要管理员权限');
  const setting = await getWelcomeDmSetting();
  return apiOk({
    content: setting.content,
    updated_at: setting.updatedAt ? setting.updatedAt.toISOString() : null,
    updated_by: setting.updatedBy,
  });
}

// PUT — 保存文案（body: { content: string }；空串 = 关闭）
export async function PUT(req: Request) {
  const user = await requireAdminUser();
  if (!user) return apiErr(403, '需要管理员权限');

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiErr(400, '请求体格式错误');
  }

  const result = await saveWelcomeDmSetting(body.content, user.id);
  if (!result.ok) return apiErr(400, result.message);

  return apiOk(
    {
      content: result.setting.content,
      updated_at: result.setting.updatedAt ? result.setting.updatedAt.toISOString() : null,
      updated_by: result.setting.updatedBy,
    },
    // 空串是合法的「关掉」：文案要说清它生效的方式，免得管理员以为保存失败了。
    result.setting.content ? '已保存，新注册用户会收到这条私聊' : '已清空，新注册用户不会收到私聊'
  );
}
