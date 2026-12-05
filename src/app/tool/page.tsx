import type { Metadata } from 'next';
import { getCurrentUser, isCoreUser } from '@/lib/auth';
import ToolMenu from './ToolMenu';

// 工具箱 —— 工具清单本体在 ToolMenu.tsx。
// 投票箱仅对核心用户显示（core 及以上）。
//
// ⚠️ `/tool` 是顶栏常驻入口，**必须有自己的 metadata**：`/tool` 没有 layout.tsx，
// 缺这条会落到根 layout 的站点级标题（不是「… - 高三：？工具箱」）。
export const metadata: Metadata = {
  title: '工具箱 - 高三：？工具箱',
  description: '云剪贴板、图床、音频床、投票箱与收藏夹等站内工具。',
};

export default async function ToolMenuPage() {
  const user = await getCurrentUser();
  return <ToolMenu isCore={isCoreUser(user)} />;
}
