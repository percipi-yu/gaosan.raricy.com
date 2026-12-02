import { requireAdmin } from '@/lib/guard';

// 批量私聊页仅管理员及以上可进。
//
// 父级 admin/layout 只判到 core+，所以这里必须自己再判一次 —— 与 /admin/broadcast
// 同一条纪律：侧栏藏起链接不等于挡住 URL。
export default async function AdminDmLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return <>{children}</>;
}
