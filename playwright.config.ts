import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

// 用 __dirname 而非 import.meta.dirname：Playwright 会把配置与用例转成 CJS 再加载，
// import.meta 在那里是语法错误（SyntaxError: Cannot use 'import.meta' outside a module）。
// vitest 侧是原生 ESM，故 vitest.config.ts / tests/setup.ts 里的 import.meta.dirname 没问题 ——
// 两套 runner 的加载方式不同，别照抄。

// E2E 配置。
//
// 【为什么需要 E2E】1000+ 后端用例抓不到这类问题 —— 今天线上三个 bug 全是例证：
//   · CSRF 中间件在反代下误杀正常请求（要真发 HTTP 才看得见）
//   · HTTP 站点下 Secure cookie 被浏览器丢弃（要真跑浏览器才看得见）
//   · base.js 在 DOMContentLoaded 之后加载 → 汉堡菜单/头像下拉是死的
//     （页面 200、样式对、图标在，只有真去点才知道）
// 后端测试证明「逻辑对」，E2E 证明「用户真能用」。
//
// 【数据安全】webServer 用独立的 e2e 测试库（tests/.tmp/e2e-*.db），
// 由 global-setup 从 schema 建表 + 造种子数据，绝不碰 instance/ 与 prisma/prod.db。

// ★ 库名每轮唯一 ★
//
// Playwright **先起 webServer、再跑 globalSetup**（实测：globalSetup 里探到 3100/3102
// 都已占用）。库名若是固定的 e2e.db，那么服务器一启动就可能把上一轮留下的同名文件
// 打开，紧接着 globalSetup 把它 rmSync 掉重建 —— 服务器手里攥着已删除的 inode，
// 之后所有写入都报「attempt to write a readonly database」，用例成片地挂。
// 是竞态而非必现：服务器恰好还没碰库就没事。实测同一份代码跑出 154 / 51 / 54 三种结果，
// 排查时极易误判成「测试本身 flaky」。
//
// 名字唯一 → globalSetup 建的是一个谁都没开过的新文件，竞态从根上不存在。
// 路径经 process.env.E2E_DB 传给 global-setup / teardown（它们与本文件同进程）。
// worker 会再次加载配置；复用主进程传入的路径，避免夹具连接到另一份空库。
const E2E_DB = process.env.E2E_DB ?? path.resolve(
  __dirname,
  `tests/.tmp/e2e-${process.pid}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.E2E_DB = E2E_DB;

// 表情素材目录同理要经 process.env 传 —— globalSetup 与 webServer 是两个进程，
// 只写在 webServer.env 里的话 globalSetup 读不到（它要往这个目录造素材）。
const E2E_STICKERS_DIR = path.resolve(__dirname, 'tests/.tmp/e2e-stickers');
process.env.STICKERS_DIR = E2E_STICKERS_DIR;

const PORT = 3110; // 避开开发用的 3000，也避开本机其他仓库占着的 3100

/**
 * 真正仍按视口分支的 spec —— mobile project 只跑这些（见下方 projects 的注解）。
 *
 * 判据是「用例是否真的按视口 / 指针分支」，不是「文件里有没有 mobile 字样」：
 *   · 用了 isMobile / viewportSize() 按布局分支的
 *   · 依赖抽屉 / 侧栏折叠 / 汉堡菜单的
 *
 * 2026-11 前端样式类测试清理后，mobile 只保留这批。已删除的 spec（page-gutter /
 * navbar-capsule / chat-codeblock / file-converter-layout / theme-transition / motion）
 * 与「文件还在但已无 viewport 分支」的 spec（blog-timestamps / chat-bubble /
 * comment-layout / admin-ui / hinge / hinge2 / hinge3 / yiwen）都已从本表移除 ——
 * 别再把只 goto 页面断言内容的 spec 加回来。唯一的例外是 daily-quote：它虽然也没有
 * isMobile 分支，但断言「整页不许横向滚动」，那条判据只在窄视口才真的会红（见下表注释）。
 *
 * 注意 testMatch 匹配的是**文件路径**，匹配不了 describe 名（实测：
 * /^x\.spec\.ts:.*某describe/ 这种写法不报错但一个用例都选不中，是静默失效）。
 * 所以粒度只能到文件 —— 一个文件里只要有用例要双跑，整个文件就都得双跑。
 *
 * 加新 spec 时的判断：用例里碰了汉堡菜单 / 抽屉 / 侧栏折叠 / viewport 尺寸，
 * 就加进来；只是 goto 一个页面再断言内容，就不加。
 */
const RESPONSIVE_SPECS: RegExp[] = [
  /frontend-ia\.spec\.ts$/,
  // 每日一言：虽然已无 isMobile 分支，但用例里断言「整页不许横向滚动」
  // （documentElement.scrollWidth ≤ clientWidth，见 daily-quote.spec.ts:227/246/429）——
  // 这是真视口属性：390px 的窄屏才会把操作行撑出视口，桌面那一遍几乎恒真。故保留双跑。
  /daily-quote\.spec\.ts$/,
  /blog-directory\.spec\.ts$/,
  // 首页山景的窄屏构图、SVG 视差与减少动态效果偏好。
  /home-hero\.spec\.ts$/,
  /chat-features\.spec\.ts$/,
  /chat-sidebar\.spec\.ts$/,
  // Markdown 编辑器：视图三档在窄屏要少给「并排」那一档，且窄屏的栏宽是被
  // 真视口挤出来的 —— 只有 mobile 那一遍才量得到。文件里还有主题与工具条用例，
  // 桌面同样要跑（反过来就成了「桌面分支无人验证」）。
  /\/editor\.spec\.ts$/,
  // 「插入引用」面板：五颗标签 + 一个搜索框挤在 560px 封顶的对话框里，窄屏才量得到
  // 「标签有没有折出对话框、条目与关闭钮还点不点得到」。桌面那一遍同样要跑 ——
  // 插五类资源的正向链路不该只在移动端验一遍。
  /\/editor-resources\.spec\.ts$/,
  // 窄屏工具条（只留三件核心动作 + 「更多工具」）与 Shift+Enter 的单行换行。
  // 工具条那部分是**样式表在 767px 以下**才生效的分支，桌面那一遍正好反过来验
  // 「宽屏没被顺势改窄」（用例自己 setViewportSize 钉视口，两个 project 跑同一件事）。
  /\/editor-mobile-toolbar\.spec\.ts$/,
  /chat-avatar-menu\.spec\.ts$/,
  /chat-sse\.spec\.ts$/,
  // 只有「移动端汉堡红点」那 2 条是移动端专属，另外 3 条是通用的未读角标语义。
  // 粒度到不了 describe，整个文件跟着双跑 —— 多跑 3 条，换「不会漏掉那条
  // test.skip(!isMobile) 的用例」。
  /chat-unread-mark\.spec\.ts$/,
  // 评论输入区与讨论共用 RichComposer：触屏下 useCoarsePointer 会把 Enter 从「发送」
  // 改成「换行」，发送只剩右下角按钮 —— 那是只可能在移动端跑出来的分支。
  /comment-rich\.spec\.ts$/,
  // @ 提示的点击、键盘确认与浮层几何需要同时覆盖桌面和触屏。
  /mention-picker\.spec\.ts$/,
  // 收藏夹：几何断言已按 2026-11-04 前端样式测试清理计划移除，保留的是窄屏管理菜单的
  // inert / 焦点行为与操作结果，按 viewportSize() 分档（<360px 有兜底）。
  // 桌面那一遍同样要跑 —— 宽屏分支不能无人验证。
  /favorite-layout\.spec\.ts$/,
  // iOS「添加到主屏幕」适配：触屏字段字号、根文档 manifest / Apple 元数据与图标、
  // 返回落点。字号那条的**正向**分支只有 mobile（coarse 指针）才验得到；桌面那一遍
  // 同时验「桌面值没被改动」这条反向分支，两遍都要跑。
  /ios-app\.spec\.ts$/,
];

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false, // 共用一个测试库，串行更稳
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  timeout: 30_000,
  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',

  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },

  // ── project 划分 ────────────────────────────────────────────────────────
  //
  // 两个 project 都把**每个**用例各跑一遍是旧的默认口径：绝大多数 spec 是
  // 「goto 一个页面 → 断言 DOM / 打接口」，布局影响不到它们，mobile 那一遍纯属重复。
  //
  // 所以：desktop 跑全部，mobile 只跑 RESPONSIVE_SPECS（仍按视口 / 指针分支的那批，
  // 见上表）。这份表随样式类 spec 清理持续收缩，只留「mobile 真的能测出不同结果」的。
  //
  // 为什么不反过来（把通用用例从 mobile 里排除）——两者等价，但那样要写 testIgnore，
  // 而 testIgnore 在 project 级上会同时作用于两个 project（踩过：desktop 和 mobile
  // 一起被排除，用例一条不剩）。desktop 保持默认全跑，没有这个坑。
  //
  // 【为什么不按 describe 细分】testMatch 只匹配文件路径，匹配不了 describe 名
  // （实测 /^x\.spec\.ts:.*某describe/ 不报错但选不中任何用例，静默失效 ——
  // 比报错更危险）。粒度只能到文件。
  //
  // 【为什么响应式的用例仍需 desktop 那一遍】这批用例大量写成
  // `if (isMobile) 点抽屉菜单 else 点展开的侧栏` —— 同一个 test 覆盖两种布局，
  // 只在 mobile 跑就等于桌面分支无人验证。所以 desktop 必须保留全量。
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      use: { ...devices['iPhone 13'] },
      testMatch: RESPONSIVE_SPECS,
    },
  ],

  webServer: [
    {
    // 用统一生产入口而非 dev，同时覆盖主站与实时服务的共同启动，
    // 且 dev 模式的 Fast Refresh 会干扰「脚本加载时序」这类用例。
    command: `node scripts/start.mjs start -p ${PORT}`,
    port: PORT,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'production',
      DATABASE_URL: `file:${E2E_DB}`,
      SECRET_KEY: 'e2e-test-secret-key',
      // 站点走 http://127.0.0.1 —— 若下发 Secure cookie，浏览器会丢弃它，
      // 登录会「成功但不粘」。这正是线上踩过的坑；此处显式关掉，
      // 另有专门用例验证该判定逻辑本身。
      COOKIE_SECURE: 'false',
      // 分享图 / OG 图的绝对地址取自 SITE_URL（见 src/lib/site-url.ts）。
      // 不显式给的话会回落到 .env 里的 http://localhost:3000 —— 图照样能出，
      // 但绝对地址指向的是开发端口而不是这个测试服务器，等于测了个假的。
      SITE_URL: `http://127.0.0.1:${PORT}`,
      // 限频桶的快照落盘/回灌必须隔离到 tests/.tmp —— 不设它就会读写项目真实的
      // instance/rate-limit-snapshot.json：跑一次 e2e 就把测试用户的配额写进
      // 那边的持久状态（实测攒出 e2e-user-core 的 like 桶），且下一次启动还会
      // 回灌进来。测试不该碰 instance/ 下的任何东西（同 DATABASE_URL 的纪律）。
      RATE_LIMIT_SNAPSHOT_PATH: path.resolve(__dirname, 'tests/.tmp/e2e-rate-limit.json'),
      AVATARS_DIR: path.resolve(__dirname, 'tests/.tmp/e2e-avatars'),
      IMAGE_UPLOAD_FOLDER: path.resolve(__dirname, 'tests/.tmp/e2e-images'),
      // ⚠️ 音频这个**尤其不能漏**：没设它的话，e2e 的每次音频上传都会静默写进
      // 开发者本机的真实 instance/audio/ —— 没有报错、没有警告，只是测试数据混进了
      // 生产数据目录。图床漏了同理，但音频文件大得多、也更难事后分辨。
      AUDIO_UPLOAD_FOLDER: path.resolve(__dirname, 'tests/.tmp/e2e-audio'),
      // 表情素材同理：不设它就会去扫项目真实的 instance/stickers（本机可能真有素材），
      // 「空素材」这类用例会因此随机通过或失败。
      STICKERS_DIR: E2E_STICKERS_DIR,
      // 发文日限额：生产是 20（src/lib/blog-service.ts）。全量 e2e 共用一个库，几十个
      // 用例各发一篇，会在长跑中途 429（不是产品回归，见 docs/known-red.md §11）。
      // 放宽只在测试服务生效：必须同时有 E2E_TEST=1 且 DATABASE_URL 在 tests/.tmp 下，
      // 只设 BLOG_DAILY_LIMIT 在生产不生效（见 resolveBlogDailyLimit）。
      E2E_TEST: '1',
      BLOG_DAILY_LIMIT: '500',
    },
    },
  ],
});
