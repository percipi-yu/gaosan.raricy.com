import type { Metadata } from 'next';
import { getCurrentUser, isCoreUser } from '@/lib/auth';
import ToolMenu from './ToolMenu';

// 工具箱 —— 工具清单本体在 ToolMenu.tsx（它同时承担首页那张工具卡）。
// 投票箱仅对核心用户显示（core 及以上）。
//
// ⚠️ `/tool` 是顶栏常驻入口，**必须有自己的 metadata**：`/tool` 与两个子页
// （`/tool/convert`、`/tool/geometry`）都没有 layout.tsx，缺这条会落到根 layout 的
// 站点级标题，而子页这边是「… - 高三：？工具箱」。
export const metadata: Metadata = {
  title: '工具箱 - 高三：？工具箱',
  description: '云剪贴板、图床、音频床、投票箱、收藏夹、格式转换与几何计算等站内工具。',
};

export default async function ToolMenuPage() {
  const user = await getCurrentUser();
  return <ToolMenu isCore={isCoreUser(user)} />;
}
