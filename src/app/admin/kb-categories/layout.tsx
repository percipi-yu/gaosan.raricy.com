import { requireOwner } from '@/lib/guard';

// 知识库栏目管理仅站长可进 —— 与 /admin/categories（博客栏目）同档：栏目是站点结构
// （投稿表单的选项、目录的筛选参数），且这套入口会直接改变读者看到的分类树。
//
// 父级 admin/layout 只判到 core+，侧栏对非站长隐藏入口也挡不住猜 URL —— 必须自己判。
export default async function KbCategoriesLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return <>{children}</>;
}
