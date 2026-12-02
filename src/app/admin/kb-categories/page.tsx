import { listKbCategoriesTree } from '@/lib/kb-category-service';
import AdminKbCategoryEditor from '@/app/components/AdminKbCategoryEditor';

export const dynamic = 'force-dynamic';

export const metadata = { title: '知识库栏目 - 管理端' };

// 知识库栏目管理（站长）。
//
// 与 /admin/categories 的分工：那边管**博客文章**的分区（带四个发文规则开关），
// 这边管**知识库**的学科树（两档、无规则开关）。两棵树各自独立 —— 共用一片表会让
// 「投知识库时看见博客栏目」重新出现（迁移 51 正是为了拆开）。
//
// 抬头与「+ 新建栏目」住在编辑器里（同一个组件持有弹窗状态），页面只给 .admin-container
// 外壳 —— 与 /admin/categories 同一个结构，样式也沿用同一族类名。
export default async function AdminKbCategoriesPage() {
  const categories = await listKbCategoriesTree();
  const parents = categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon }));

  return (
    <div className="admin-container">
      <AdminKbCategoryEditor initialCategories={categories} initialParents={parents} />
    </div>
  );
}
