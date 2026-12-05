import type { Metadata } from 'next';
import AdminPageHeader from '@/app/components/AdminPageHeader';
import AdminDmSender from '@/app/components/AdminDmSender';
import AdminWelcomeDm from '@/app/components/AdminWelcomeDm';
import { getWelcomeDmSettings } from '@/lib/welcome-dm';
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
// 【三块面板，两件事】最上面是「现在给这批人发一条」（动作），下面两块是「以后每个
// 新注册的人收到哪一条」（配置）。配置按注册档位分 core / volunteer 两块 —— 两类新
// 用户要做的事不同，一条通用欢迎语只能取交集。两块各存各的，互不回退。
export default async function AdminDmPage() {
  const welcome = await getWelcomeDmSettings();

  const initial = (role: 'core' | 'volunteer') => ({
    content: welcome[role].content,
    updatedAt: welcome[role].updatedAt ? welcome[role].updatedAt.toISOString() : null,
    updatedBy: welcome[role].updatedBy,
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
        <AdminWelcomeDm role="core" initial={initial('core')} />
        <AdminWelcomeDm role="volunteer" initial={initial('volunteer')} />
      </div>
    </>
  );
}
