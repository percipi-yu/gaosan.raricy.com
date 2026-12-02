import { getCurrentUser, isCoreUser } from '@/lib/auth';
import { resolveSailboatAnchor } from '@/lib/home-sea';
import HomeStage from './components/HomeStage';

// 首页 — 首屏是一次镜头推进（见 components/HomeStage.tsx）：
// 滚过一小段或点「开始探索」后，文字退场、山景靠近、三张卡浮到蒙层之上，
// 背景始终铺满视口，卡片视图之后的滚动继续走山景的竖直视差。
// 提问按档位分流：core+ 去站内 /blog，其余去对外公开列表 /explore。
//
// 【本站相对 raricy.com 的删减】没有玩具卡（`/game` 整块不挂入口），也没有
// `HomeFooterNote` 那段「去找智慧河的网站」的站外导流 —— 后者是 raricy 专属内容。
export default async function HomePage() {
  // 为分流取一次登录态。⚠️ 首页因此从同步组件变成 async，并比从前多一次
  // getCurrentUser()（读 cookie + 一次主键查询）。根 layout 已经查过一次，但那个
  // 函数没有 React cache()，两处不共享 —— 一次主键查询，可接受。要收口得给它加
  // cache()，那动的是全站鉴权路径，得单独一批做并单独验。
  const user = await getCurrentUser();
  const blogHref = isCoreUser(user) ? '/blog' : '/explore';

  // 帆船：横向位置由日期决定（见 lib/home-sea.ts 的 SAILBOAT_VOYAGE），这里只取
  // 缩放与「是否被 HOME_SAILBOAT_X 钉住」。后台滑块上线后换成读库即可 ——
  // 动画组件只认识 SailboatAnchor，换存储不动它一行。
  return <HomeStage blogHref={blogHref} anchor={resolveSailboatAnchor()} />;
}
