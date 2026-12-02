// 知识库栏目的管理端写口（kb-category-service）—— 站长在 /admin/kb-categories 用它。
//
// 这里钉的是「结构约束」而不是文案：两级上限、slug 唯一、被引用就删不掉、
// 停用只影响选项与筛选（存量条目的分类名照常）。
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createKbCategory,
  deleteKbCategory,
  listKbCategoriesTree,
  toggleKbCategoryActive,
  updateKbCategory,
} from '@/lib/kb-category-service';
import { listKbCategoryOptions } from '@/lib/kb-service';
import { makeKbCategory, makeKbEntry, prisma, resetDb } from '../helpers/db';

beforeEach(resetDb);

describe('知识库栏目：新建与层级', () => {
  it('能建根与子栏目，树只回两层且按 sortOrder 排', async () => {
    const root = await createKbCategory({ name: '学科', slug: 'subjects', sortOrder: 10, icon: '📘' });
    expect(root.ok).toBe(true);
    if (!root.ok) return;
    const child = await createKbCategory({
      name: '数学',
      slug: 'math',
      parentId: root.data.id,
      sortOrder: 20,
    });
    expect(child.ok).toBe(true);

    const tree = await listKbCategoriesTree();
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ slug: 'subjects', child_count: 1, entry_count: 0 });
    expect(tree[0].children?.map((c) => c.slug)).toEqual(['math']);
  });

  it('拒绝第三层：父栏目自己就是子栏目', async () => {
    const root = await createKbCategory({ name: '学科', slug: 'subjects' });
    if (!root.ok) throw new Error(root.message);
    const child = await createKbCategory({ name: '数学', slug: 'math', parentId: root.data.id });
    if (!child.ok) throw new Error(child.message);

    const third = await createKbCategory({ name: '导数', slug: 'derivative', parentId: child.data.id });
    expect(third).toMatchObject({ ok: false });
  });

  it('slug 撞车折成人话，不冒 500', async () => {
    await createKbCategory({ name: '学科', slug: 'subjects' });
    const dup = await createKbCategory({ name: '另一棵', slug: 'subjects' });
    expect(dup).toMatchObject({ ok: false });
    if (dup.ok) return;
    expect(dup.message).toContain('subjects');
  });

  it('slug 形态受约束、名称必填', async () => {
    expect(await createKbCategory({ name: '', slug: 'x' })).toMatchObject({ ok: false });
    expect(await createKbCategory({ name: '中文名', slug: '数学' })).toMatchObject({ ok: false });
    expect(await createKbCategory({ name: '大写', slug: 'Math' })).toMatchObject({ ok: false });
  });
});

describe('知识库栏目：停用与删除', () => {
  it('停用后不进投稿选项与目录筛选，但存量条目的分类名照常显示', async () => {
    const category = await makeKbCategory({ name: '数学', slug: 'math' });
    const entry = await makeKbEntry({ categoryId: category.id });
    expect((await listKbCategoryOptions()).some((c) => c.id === category.id)).toBe(true);

    const off = await toggleKbCategoryActive(category.id);
    expect(off.ok).toBe(true);
    expect((await listKbCategoryOptions()).some((c) => c.id === category.id)).toBe(false);

    // 存量条目仍然挂着它（停用 ≠ 解绑）
    expect((await prisma.kbEntry.findUnique({ where: { id: entry.id } }))?.categoryId).toBe(category.id);
  });

  it('有存量条目 / 子栏目时拒绝删除', async () => {
    const root = await makeKbCategory({ name: '学科', slug: 'subjects' });
    await makeKbCategory({ name: '数学', slug: 'math', parentId: root.id });
    expect(await deleteKbCategory(root.id)).toMatchObject({ ok: false });

    const leaf = await makeKbCategory({ name: '英语', slug: 'english' });
    await makeKbEntry({ categoryId: leaf.id });
    expect(await deleteKbCategory(leaf.id)).toMatchObject({ ok: false });

    const empty = await makeKbCategory({ name: '空', slug: 'empty' });
    expect(await deleteKbCategory(empty.id)).toMatchObject({ ok: true });
  });

  it('有子栏目的栏目不能挂到别的栏目下（防第三层）', async () => {
    const a = await makeKbCategory({ name: '甲', slug: 'a' });
    const b = await makeKbCategory({ name: '乙', slug: 'b' });
    await makeKbCategory({ name: '甲子', slug: 'a-child', parentId: a.id });

    expect(await updateKbCategory(a.id, { parentId: b.id })).toMatchObject({ ok: false });
  });
});
