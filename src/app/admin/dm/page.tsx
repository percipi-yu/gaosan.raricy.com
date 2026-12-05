import type { Metadata } from 'next';
import AdminPageHeader from '@/app/components/AdminPageHeader';
import AdminDmSender from '@/app/components/AdminDmSender';
import AdminWelcomeDm from '@/app/components/AdminWelcomeDm';
import { getCurrentUser, isOwner } from '@/lib/auth';
import { getWelcomeDmSettings, type WelcomeDmSetting } from '@/lib/welcome-dm';
import { MessageCircle } from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: '批量私聊 - 管理端' };

// 批量私聊（管理员及以上）。
//
// 门禁在 `layout.tsx`（requireAdmin）与 `/api/admin/dm` 两处 —— 页面只负责版式。
// 与「通知发送」分开成一页而不是塞进那张工作台：通知发送是**站长专属**（群发忽略
// 接收者的通知偏好），批量私聊是管理员日常运营手段，两者的权限面不同，放在同一页
// 只能要么放宽群发、要么收窄私聊。
//
// 【面板分两档权限】最上面是「现在给这批人发一条」（管理员及以上，本页母版已判）。
// 下面两块是「以后每个新注册的人收到哪一条」（**仅站长**）—— 那条私聊以站长本人的
// 名义发出，文案等于替站长说话，所以接口也是 owner 专属（见 /api/admin/welcome-dm）。
// 非站长不渲染这两块：不存在的权限就不给一个点了必然 403 的表单。
//
// 配置按注册档位分 core / volunteer 两块 —— 两类新用户要做的事不同，一条通用欢迎语
// 只能取交集。两块各存各的，互不回退。
export default async function AdminDmPage() {
  // 非站长连配置都不读（少两次查询），两块面板也不渲染。
  const canEditWelcome = isOwner(await getCurrentUser());
  const welcome = canEditWelcome ? await getWelcomeDmSettings() : null;

  const initial = (setting: WelcomeDmSetting) => ({
    content: setting.content,
    updatedAt: setting.updatedAt ? setting.updatedAt.toISOString() : null,
    updatedBy: setting.updatedBy,
  });

  return (
    <>
      <AdminPageHeader
        eyebrow={
          <>
            <MessageCircle aria-hidden="true" />
            运营
          </>
        }
        title="批量私聊"
        subtitle="给多位核心用户各发一条私聊消息：会在「私聊」里建/复用会话，收件人可直接回复。"
      />
      <div className="admin-container">
        <section className="admin-panel">
          <AdminDmSender />
        </section>
        {welcome && (
          <>
            <AdminWelcomeDm role="core" initial={initial(welcome.core)} />
            <AdminWelcomeDm role="volunteer" initial={initial(welcome.volunteer)} />
          </>
        )}
      </div>
    </>
  );
}
