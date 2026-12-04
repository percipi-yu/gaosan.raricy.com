# 子系统修改约定

本文收纳从根指引移出的业务边界与实现注意事项，供修改对应模块时查询。
通用工作流和验证要求以 `../CLAUDE.md` 为准；不要每次任务都通读本文。
先按功能名、路径或符号搜索，读取相关边界与小节，再按需要查看链接的源码和文档。
业务约束变更时更新对应小节，不把单次故障经过重新追加到根指引。

## 1. 跨模块边界

以下规则按所改功能适用；涉及权限、净化、账户或推送时查看对应条目。

- **不加 `X-Frame-Options` / CSP `frame-ancestors`**（应用层与 nginx 层都不要），也别把它当成
  「待补的安全响应头」—— 本站**刻意**允许被第三方 iframe 嵌入，有一部分用户只能从 iframe 进主站。
- **别为 iframe 跳出去改 session cookie 的 `SameSite=None`** —— 那会把跨站 POST 的会话一并放进来。
- **别把 `img` 加进评论 / 讨论的净化白名单**（哪怕名义是「支持图片」）—— 那里的图床图是
  **绕开**白名单插进来的，一放开就把外链图放行（跟踪像素 / 访客 IP 泄露）。
- **永不物理删除**（站长手动例外）。新增任何「删除」功能时，默认都是写软删标记，不是 `DELETE`。
- **讨论未读不进铃铛数字**：铃铛数必须**等于** `/notifications` 数出来的条目数，讨论未读另出
  `chatUnread` 走小红点。**别「统一未读语义」把它并回 `count`** —— 那会让铃铛写 5、点进去只有 2 条。
- **表情包语法的正则里一个 `\s*` 都不能有**，字符集必须是白名单 —— 宽一点就是
  **向任意同名用户凭空发通知**（`extractMentions` 跑在原始正文上）。
- **OAuth 三条限频不在 `RULES` 里**（内联在 `oauth/*/route.ts`）—— 做全站限频审计时最容易漏。
- **档位阶梯：页面与接口必须同档（每层都自己判），但入口不跟着藏。** 顶栏「讨论」与首页讨论卡
  对所有人渲染是**站长明确要的**，别当「自相矛盾」顺手藏回去。
  **⚠️ 这条只管「档位」—— 专注模式是例外，它用不了的东西整段不渲染。** 判据是
  「他还能不能自己把这一块打开」：档位不够是「你现在不配用」（core 点受限功能撞 403 是就地
  403，不是功能下线），所以入口照给；专注模式是**本人一键可关的账号偏好**（设置页就在
  那里），留一条点了 403 的灰链只是噪音，也没有「以为功能下线」的误导风险。
  现行落点：讨论侧栏的大区行（仅在「屏蔽讨论大区」时）由调用方条件渲染 —— **连 `<p>` 一起**
  （`p + p` 的行距命中的是「有没有那个 `<p>`」，留个空壳会凭空多出一段空白）。别改回
  「置灰保留」，也别给 `<Link>` 挂个类名了事（灰了却点得动比不灰更糟）。

### 数据、推送与权限变更

- **库内时间戳**取当前值用 `nowForDb()`，展示用 `db-time.ts` 的格式化函数或 `getUTC*`；
  不与真实 UTC 的 `Date.now()` 相减，也不经 `toLocale*` 或本地 getter 再平移时区。
  真实 UTC 时间、客户端计时器等不应套用数据库时钟；具体范围与例外见
  `tests/unit/db-time-guard.test.ts` 和 `src/lib/db-time.ts`。
- **含数据变换的迁移（如 ×10 整数化）只允许执行一次**，由跟踪表保证，**绝不手工重跑**。
- **顶栏推送两条纪律**：`hasSubscriber` 必须在任何 `await` **之前**同步早退；
  **算值必须放在吞异常的 `try` 内**（调用点写的是 `void pushX(id)`）。写错 → 异常逃逸 →
  `blog-service.toggleLike` 回滚 `notificationSent` → **下次点赞重发一条通知**。
- **`admin-user-service` / `user-service` 不能 import `chat-service`**（成环）：拒绝方向推精确值，
  放开方向推 `{refresh:true}`。
- **兜底快照 `GET /api/notifications/count` 不能删** —— SSE 有「连着但收不到」的半死状态，
  只有轮询能纠正，且它在本地开发时完全看不出来。
- **专注模式 = 总开关 + 大区屏蔽 + 逐栏目隐藏**。判定一律走
  `src/lib/focus-mode.ts` 的 `isFocusLobbyBlocked` 与 `focus-service.ts` 的
  `resolveFocusHiddenCategoryIds`，**绝不手写 `user.focusMode && …`**（漏总开关或漏子项都静默错）。
  `users.focus_hide_categories` 的 **NULL（未自定义 → 用站长 `categories.focus_hidden`
  默认集合）与 `'[]'`（明确一个都不屏蔽）不可合并** —— 合并会让存量用户升级后突然看到
  全部水区。`categories.focus_hidden` 只是**默认集合**，不是真相。
  设置页在 `/settings#focus-mode`（`FocusPanel.tsx`）；对外接口见 `docs/bot/account-bot.md` §4，
  公开形状只有 `{ enabled, blockLobby }`（`focusBlockGames` / `focusBlockFishTrade` 两个子项
  已从接口删除，库列保留）。
- **权限变更分两类**：禁言 / 重置密码 / 强制下线递增 `sessionVersion`（会话已废）→
  `kickUser` + `kickTopbarUser` **成对**出现；改角色 / 专注模式**不递增 sessionVersion**。
  专注模式里只有**大区可见性**变化（总开关或 `focusBlockLobby`）才额外踢讨论 SSE
  （重连按新值决定收不收大区广播）并推顶栏红点；改博客栏目不踢流。
  顶栏流一律不踢（会话没废，铃铛照常收推送）。
- **改 `RULES` 的数值要同步对外文档** —— `docs/bot/` **九份**都是自包含的（站外读者要能独立
  对接），其中每一份都复述了限频 / 配额数值；`docs/guide/` 的图床 / 音频床 / 收藏夹 /
  表情包指南同样复述。清单与口径见 `docs/README.md`「bot/」节，不同步就是下一次 drift。

## 2. 子系统修改入口

修改某个子系统时，只读对应小节及需要的源码说明；不要求通读本文或链接的整份文档。

### 2.1 数据与时间

`src/lib/db-time.ts` 头部（「UTC+8 墙上时间贴 Z 标签」的来龙去脉、反推证据、混钟后果）。
密码哈希与历史 werkzeug **双向互通**（用户无需重设密码）见 `docs/architecture.md` §1/§6.1。

### 2.2 认证与角色

公开注册必须提供有效一次性邀请码，账号直接落到**该码的档位**并登录（`core` 或 `volunteer`，
白名单见 `src/lib/invite-code.ts` 的 `INVITE_ROLES`；邀请码不发放 admin / owner）；
历史 user 可补码认证，同样只升不降。
取消成员资格不撤销账号安全与既有内容，只收回角色档位。

`docs/access-control.md` §2（角色阶梯、页面鉴权入口、`/admin/*` 的分档）与 `docs/architecture.md` §6.1（会话 cookie、
登出只有 `POST /api/auth/logout`）。申诉闸门见 `src/lib/admin-appeal-service.ts` 头部。

### 2.3 CSRF / 中间件

`src/middleware.ts` 校验写方法的来源。反代设置见 `docs/deploy.md` §6/§13（nginx 的
`Host` 与 `X-Forwarded-Host` 都没透传就会全站 POST 403）。

### 2.4 iframe 嵌入

`src/app/components/FrameBuster.tsx` 头部（同站/跨站判定、两段跳出与那个 500ms 的含义、
为什么两段都失效时不再找「更狠的跳法」、为什么故意不记忆）。

### 2.5 数据库迁移

`docs/deploy.md`「修改 schema 后」节 + `prisma/migrations/<n>_<name>/migration.sql` 头部。不用 `prisma migrate`（`schema.prisma` 头禁了），走 `npm run migrate`
（`status` / `up` / `mark <name>` / `verify`）；跟踪表 `_raricy_migrations` 自维护，
新迁移用 `CREATE TABLE IF NOT EXISTS` 保持幂等。

`up` 只执行手写 SQL，不编译或改写正文。ReactiveMD 直接从源码按需编译，复用内存
缓存，不读写数据库快照。旧源码修订升级与公开索引修复由独立命令执行，不能再次绑回
SQL 入口。`status` / `verify` 仍只读。

### 2.6 写路径与事务边界

**HTTP 绝不能在 SQLite 事务内** —— 写锁会被占满整个超时，并发写直接 `database is locked`。
任何「写库 + 调外部 HTTP」的新功能都照此办理：投递行与业务写入同事务、投递在事务外。

写路径默认单事务完成、失败即回滚；需要重试的外部副作用各自登记幂等键，别把两次尝试算成两笔。
权限变更与通知的联动见本文「数据、推送与权限变更」。

### 2.7 静态素材与第三方授权

**第三方素材不入库**（表情包留在 `instance/stickers/`，git 历史删不干净）—— 只有当授权
**明确允许再分发**时才可入库。这条**只管第三方**：自行创作的素材该入库（例如内置黄脸由
构建期从锁版本 npm 包生成，见 §2.14）—— 判据是「授权与来源」，不是「是不是图片」。
素材的许可清单与生成脚本见 `docs/assets-licenses.md`。

### 2.8 软删除

`docs/access-control.md` §1；
「已删除且无回复的评论从楼中楼隐藏」在 `docs/bot/comment-bot.md` §6.1。

### 2.9 顶栏两个指示器（铃铛数字 + 讨论红点）

`src/lib/topbar-bus.ts` 头部（投递语义、单进程前提、调用方纪律）。
客户端侧在 `public/static/js/core/base.js`：`applyTopbar` 的 merge 语义与两档兜底轮询
（流连着 60s、没连上 20s —— **改间隔等于改 SSE 失效时的最坏表现**）。已知缺口（由兜底
收敛）：`softDeleteMessage` 减少未读时不推、`/notifications` 列表页本身不实时。

### 2.10 讨论与通知的关系

`src/lib/chat-service.ts` 头部（讨论未读口径、红点三道闸门、依赖方向）。
`/admin/*` 的分档见 `docs/access-control.md` §2；角色的权限分档（**涉及 admin / owner 的
任何方向仅站长**）见 `src/lib/admin-user-service.ts` 的 `setRole`；@ 提及的逐条闸门见
`chat-service.notifyChannelMentions`。

**@ 通知「读了就清、在看就不发」**：读到某个会话（进频道 / 停在里面看新消息）会把**该会话**的
@ 通知一并标已读；**正在看这个会话时那条通知根本不产生**（红点与未读徽标照常亮）。判据在
`src/lib/chat-presence.ts`（客户端报到 + 讨论流连接 + TTL，判不出就照常发）。这不是「讨论未读
混进铃铛」—— 铃铛有数 = 有 @ 且他还没看那个会话。

### 2.11 限频

`docs/architecture.md` §6.5 + `src/lib/rate-limit.ts` 的 `RULES`（多数配额的唯一权威）。
对外复述清单见 `docs/README.md` 的「bot/」节。单进程语义，多实例需换 Redis。

### 2.12 文件落盘

`docs/deploy.md` §2（部署目录及环境覆盖）+
`src/lib/image-sniff.ts` 头部（**零依赖**：magic bytes / SVG 文本头 / HEIC·AVIF·MOV 的
ftyp 品牌 / 声明归一化 / `planImageUpload` —— 服务端与浏览器共用同一份）+
`src/lib/image-upload.ts` 头部（`sanitizeFilename` 的白名单防线、配额常量的来由）。

音频床那一路另有一层坑，见 `src/lib/audio-upload.ts` 头部：**MIME 别名归一化**
（`.m4a` 的声明值三种平台三个样，还可能是空串；归一化只用来补浏览器没给的那格，
权威始终是字节，且落库的必须是**认过的规范形**），以及**为什么刻意不转码**。
`src/lib/audio-refs.ts` 头部是 `[@音频/<ID>]` 的全部口径。
⚠️ `/api/audio/[id]/raw` 的 **Range 是硬需求不是优化**：Safari 会先发
`Range: bytes=0-1` 探测，拿不到 `206` 直接不播；而仓库里那两处流是无界 SSE、
刻意没有 `Content-Length`，形状正好相反，**不可复用**。见本文 §2.16。

### 2.13 Markdown / 内容渲染

`docs/content-rendering.md`+ `docs/guide/内容引用语法指南.md`
（`[@8位/9位/10位]` 及博客、评论、讨论各自的引用规则）。

**ReactiveMD 渲染器（2026-10）**：主副本是 `docs/content-rendering.md` §1，文件头在
`src/lib/reactive/`（`read-render.ts` 决策、`diagnostics.ts` 回退、`ref-adapter.ts`
引用、`compile.ts` 缓存）。三条不能破：reactive 源码**永不**交给旧 Markdown 解析器
（认不出或编译失败 → `unavailable`；可读正文由本次请求编译）；`<site-embed>` 标签与
`${kind}:${ref}` 的 hostData **原子成对**（缺数据只保留字面量，绝不发半套）；`external`
模式**零业务请求**（剪贴板、投票与收藏夹均保留字面量）。阅读路径的渲染选择只住
`reactive/read-render.ts`；**reactive 是唯一正文渲染路径**（Markdown 与 Reactive 同引擎，
编译失败/认不出 → `unavailable`），旧 Markdown 回退管线已整条退役（`REACTIVE_MD_MODE`
不再被读取）；别在页面里另判模式或恢复第二套渲染器。

讨论渲染在 `src/lib/chat-rmd/`：`options.ts` 限制解析预算与能力，
`document-policy.ts` 保留 Markdown 与公式，`compile-manager.ts` 调度每页 Worker，
`references.ts` 生成 `chat-ref` 槽位。维持聊天自己的 URL、图片和宿主数据策略。正文读取失败时保留源文。
发布回退可恢复 `ChatMarkdown` 调用；评论继续沿用 `rich-text.ts`。

### 2.14 表情包

`src/lib/sticker-refs.ts` 头部（正则纪律与分隔符选择）+ `sticker-service.ts` 头部
（扫盘缓存三层）+ 字节路由读取前再次复核格式，拒绝 SVG。
其机制（`sendWith(token, { keepDraft: true })`，以及为什么正文必须从参数来而不是读 state）
在 `src/app/chat/ChatApp.tsx` 的 `sendWith` 上方。

**两个来源共用一条管道**，行为口径见 `docs/guide/表情包使用指南.md`：

- 站长放的图片表情（`instance/stickers/`）—— 讨论点一下**直接发送**；
- **内置黄脸**（`emoji-faces.ts` 的编译期清单 → `public/static/emoji/`，
  `scripts/copy-emoji-assets.mjs` 从 npm 包拷）—— **和文字一样大**（叠一个
  `rich-emoji-ref` 类压到 1.2em，见 `_markdown-body.scss`）；**整条正文只有它一张**时
  是例外，叠 `rich-emoji-solo` 退回表情包那一档（4em，判据在 `sticker-refs.ts` 的
  `markSoloEmojiFaces`）。且点一下**插进输入框**，讨论区也不例外。评论端两类都插。

三条容易踩的：

- **黄脸 img 必须保留 `rich-sticker-ref` 类**（只叠不加换）——降级链是按那个类名过滤的
  （`RichContentBody.tsx`），换掉它缺图时会显示裂图而不是原文 token。
- **`markSoloEmojiFaces` 必须跑在所有 `embed*` 之后**（`rich-text.ts` 的 `render()` 末行）
  —— 它判的是「**最终** DOM 里是不是只有这一张」，往后加新 `embed*` 时插到它下面，
  新元素就漏出判断：表现只是尺寸偶尔不对，不报错、不写日志。
  「一样大」本身只在 `_markdown-body.scss` 定义一处（靠 `:not(.rich-emoji-solo)` 让落回
  表情包那条规则），所以**别把 4em 抄进黄脸那一档** —— 抄一遍就会静默漂成两档。
- **别照拷 npm 包里那份 LICENSE**：`@twemoji/svg` 只写了打包者自己的 MIT，
  素材实际是 **CC BY 4.0**（出处 `jdecked/twemoji` 的 `LICENSE-GRAPHICS`）。复制脚本
  自己生成正确的 `LICENSE.txt`，署名落在源码注释里（Twemoji 官方接受这种形式）。
- **这里的 SVG 不违反那条「拒绝 SVG」的闸门**：那条防的是 `instance/stickers/` 这个
  无上游校验的运行时目录；黄脸是构建期从锁版本 npm 包生成、且只以 `<img src>` 引用。
  复制脚本里有安全哨兵（脚本 / 事件属性 / 外链 → 构建失败）盯着，理由写在它文件头。

### 2.15 用户名片

`[@用户/<用户名>]` —— 讨论区与评论区里的一枚行内名片（头像 + 用户名，
点进 `/u/<id>`）。`src/lib/user-refs.ts` 头部是全部口径，`docs/architecture.md` §6.7
是管线位置。四条最容易踩的：

- **`用户` 是保留合集名**：名片 token 与 `[@合集/表情]` 形状同构，所以表情那条正则带
  一条 `(?!用户/)` 让开它，`sticker-service.ts` 的扫盘也跳过同名目录。**两端必须一起
  改** —— 只改一端会得到「面板里挑得出、一渲染却变成别人的名片」。
- **带名片 token 的正文不进渲染缓存**（`rich-text.ts` 的 `USER_REF_PROBE` 判断）。
  缓存以正文为键而名片数据会变，走缓存会把「数据到了之后」那份吃掉，症状是
  **名片永远不出现**，不报错。
- **头像必须手搭 DOM 且与 `<Avatar>` 同构**（`avatar` 盒子 + `avatar__img`）—— 正文管线是
  字符串进字符串出，塞不进组件。头像落点台账为此开出第二档（`avatar-sites-guard.test.ts`
  的 `AVATAR_DOM_SITES`，判据是「有没有那个 img」而不是「有没有用组件」）。
- **它不算 @ 提及**：不发通知、红点不动。token 里**一个空格都不能有**（同表情那条纪律
  —— `extractMentions` 跑在原始正文上，有空白就能凭空给同名人发通知）。

取数口是 `GET /api/users/<id 或用户名>`：**按 id 匿名可达，按名字要 core+**
（名字可枚举，id 不可）。句柄是 id 还是名字由**实际命中了哪一列**决定，
别改成拿 UUID 正则去认 —— id 不保证是 UUID。

### 2.16 音频床

使用与配额见 `docs/guide/音频床使用指南.md`。实现入口为 `audio-upload.ts`
（嗅探与别名归一化）、`audio-service.ts`（**独立配额聚合**）、`audio-refs.ts`
（`[@音频/<ID>]`，**零 import** —— 要被 chat-shared 拉进客户端包）。

**`音频` 是保留合集名，与 `用户` 完全同构的问题** —— 表情那条正则的形状也是
`[@A/B]`。**两端必须一起改**：`sticker-refs.ts` 的 `RESERVED_CARD_COLLECTIONS`
让开它，`sticker-service.ts` 的扫盘跳过同名目录。只改一端 = 「面板里挑得出、
一渲染却变成播放器」。加第三个保留名时照这个走。

评论在净化后的 DOM 中挂载音频；讨论在编译后的 AST 中登记 hostData；博客由引用适配和授权读口准备媒体。

**展开发开上限是 3，不是图片的 50**：单文件 10MB × 配额 50MB ⇒ 一个 core 用户最多
5 个满额文件；图片每个引用是一次小文件读，音频是 MB 级传输。上限仍是正文长度的
确定性函数，所以不破坏渲染缓存。

### 2.17 分享卡片（OG）

公开文章被社交平台 unfurl 时由 `GET /api/og/blog/:id` 出图，实现入口 `src/lib/og-render.ts`
（sharp 光栅化）。只对 `public` 文章返回 200，其余一律 404（不存在 / 已软删 / `link` /
`volunteer` / `core` 同形，判定走 `getExternallyVisibleBlog`，别手写 where）—— 分享卡片会进
CDN 与社交平台缓存，属于「可列举 / 可扩散」的出口，与「不进任何索引」相冲突。
**别改用 `next/og` 的 Satori**（它不读系统字体栈，中文要自带字体二进制 = 第二条字体管线）。
改版式几何前先跑 `tests/unit/og-card.test.ts`。

### 2.18 前端样式

**产品文案只写必要信息**：不要主动添加抒情、装饰性或凑气氛的副标题与“小话”，
例如“一些思考，一点日常。慢慢写，也慢慢读。”。功能名称、操作提示与状态说明照常保留。

**`docs/frontend-styles.md` 是唯一权威**（含按钮三档、输入框圆角判据、容器阶梯、
胶囊滑块的适用范围）。改样式前按组件或场景读相关小节。容易踩的：

- **按钮只有三档**（`abstracts/_mixins.scss` 的 `btn-primary` / `btn-secondary` /
  `btn-tab`），别另抄一份；任何一档都不做垂直位移。
- **输入框圆角当且仅当「一行文字」时是胶囊**，多行走 20px。聚焦一律用
  `--shadow-focus-brand`，**绝不用 `border`**（会让字段随焦点变高、下方内容位移）。
- **写 `var(--x)` 前确认它存在**。变量不存在时不报错，整条声明静默失效 ——
  已经踩过 `--color-brand-primary-rgb`、`--color-bg-primary`、`--r-pill`、
  拼错的 `--color-background-card-unrend` 等六处。
- **正文里的通用 `.类 img` 会漏进每一个内联元素**（`.chat-msg__md img` /
  `.comment-content__md img`，见 `components/_markdown-body.scss`）。新增内联引用
  （表情 / 黄脸 / 名片）时**逐条清零** `margin` / `border` / `border-radius` /
  `background` / `cursor` —— 漏一条就静默坏一处。

### 2.19 文章可见性（四档，两种性质）

公开目录与 sitemap 只枚举 public。作者永远读得到自己的文章；发文省略可见性时默认为
`core`。词表与判定在 `src/lib/visibility.ts`，读写口与不变量见 `src/lib/blog-service.ts` 头部。

四档 **`link` / `volunteer` / `core` / `public`** 分两种性质：

- **角色维度三档**（`volunteer` / `core` / `public`）按档位判，`canReadVisibility` 是唯一入口；
  core+ 并不全读 —— 志愿者档对核心用户**不可见**，这是刻意的档位设计。
- **`link`（凭链接可读）不由角色授予**：它只认「手里有没有那串 URL」，所以
  `canReadVisibility('link', 任意角色)` 恒 false。任何 `visibility in readableVisibilities(role)`
  的查询因此天然排除它 —— 列表、搜索、**管理后台**、收藏夹、sitemap、分享卡片全都不用另写
  一行。放行它的只有 blog-service 的 `readScopeWhere`（详情页 / 评论 / 点赞 / 投喂共用）。
  它**不是**「读者更少的一档」，而是「不可列举的一档」：知道 id 的人（含游客）都能读，
  包括管理员。想让某篇只给自己看，本站没有这个功能。

- **判「对外可见」永远用白名单**（`EXTERNAL_VISIBILITIES` / `EXTERNAL_VISIBLE_BLOG_WHERE`），
  **绝不写 `{ not: 'volunteer' }` 或 `visibility !== 'volunteer'`** —— 加第五档时那两种写法会
  **静默把新档一起放出去**，而放出去不可逆（有静态守卫盯：`tests/unit/blog-visibility-guard.test.ts`）。
  后台列表同理：用 `ROLE_VISIBILITIES`（角色档白名单），别写 `{ not: 'link' }`。
- **不带查看者的读口必须走具名出口**（`getExternallyVisibleBlog` / `listIndexableBlogs` /
  `listPublicBlogs`），别各自手写 where —— 名字就是静态台账认得它的凭证。
  `getExternallyVisibleBlog` 只认 public：`link` 虽然游客凭链接读得到，但它不是对外发布。
- **「对外可读」与「可列举 / 可索引」是两件事**：`link` 读得到，但不进 sitemap、不许索引
  （分享卡片也不出 —— 那是会被 CDN 与社交平台缓存的出口）。
- **对外视图按资源类型展开引用**（`contentRefs='external'`）：图床与音频维持 raw
  路由的公开规则；**所有剪贴板、投票、收藏夹均保留字面量**。剪贴板仅站内共享，
  external 不读取正文、标题或版本，也不随 RSC 下发。引用数据按当前请求的权限准备。
- **sitemap 与 `/explore` 必须列同一个集合**（都用 `INDEXABLE_BLOG_WHERE`）。这不是洁癖：
  多一层过滤就会出现「搜索引擎收录了一篇，读者在公开列表上翻不到」，而那条差异
  **不会有任何报错**。同理 `exclude_from_all` 与专注模式的栏目屏蔽**不作用于对外列表** ——
  它们是站内陈列规则与账号级偏好（`focus_hide_categories` 为用户自选，未自定义时用站长
  标记的 `focus_hidden` 作默认集合；有静态守卫盯：`tests/unit/explore-visibility-guard.test.ts`）。
- **改档位必须记账**（`blog_visibility_logs`，迁移 19）：`updateBlog` / `setBlogVisibility`
  都在**同一个事务**里写日志。分开写会得到「档位改了但没账」，而那只能靠人工比对发现。
  `updateBlog` 的 `actorId` 是**必传**的 —— 新增加可见性写路径时别忘了。（`public` 不可逆，
  这是它唯一的账。）
- ⚠️ **`/api/spider/*` 的读口必须按查看者过滤可见性**：它是 core+ 网关下的只读命名空间，
  但「能进这个命名空间」不等于「能读每一篇」。评论 / 博客的读口一律把
  `{ id, role }` 传给 spider-service，由它按 `readableVisibilities` 与作者身份过滤；
  `link` 档在 spider 只放行作者本人 —— 这条接口没有「手里有没有那串 URL」的上下文，
  整档放出去等于把所有凭链接可读的文章交给任意 core+。
  另：`/api/spider/favorites/:id` 同时是**我们自家前端**的数据源（`[@六位]` 卡片）。
- **`listBlogs` 按 `viewerRole` 过滤可见性**（`readableVisibilities`）。它是**站内**列表，
  但站内也有核心用户：调用方不传角色时会退化成游客，把 `core` / `volunteer` 档整批漏掉。
  对外列表另走 `listPublicBlogs`（只 public），两条路别合并。
- **对外正文仅经公开索引检索**（`public-blog-search.ts`）：不往匿名查询添加原始正文
  LIKE。FTS 候选、计数、分页与片段都受当前 public 白名单约束。原文、`syntax_version`、可见性与软删除
  改动先由 SQL 触发器撤旧索引，服务写入后重建；历史数据的索引回填与修复使用 `npm run search:rebuild`，
  不把正文编译或索引回填绑回 SQL 迁移入口。
  索引不完整时明确降级为元数据查询，绝不索引引用资源、隐藏数据或失败的 Reactive 源码。
- 词汇（四档的名字 / 白名单 / 解析 / **文案表**）住在 `src/lib/visibility.ts`，
  `src/lib/blog-visibility.ts` 是文章域的薄适配层（保留旧导出名）。两处都是**零依赖**模块：
  发文表单与文章卡片都是客户端组件，而 `blog-service` 拖着 prisma 进不了客户端包。
  文案表都是穷尽 `Record`，加档时 tsc 会因缺键报错。
- **访客的「博客」入口按档位分流**（core+ → `/blog`，其余 → `/explore`）。这**不违反**
  本文「跨模块边界」中的「入口不跟着藏」—— 那条反对的是「因档位不够就把入口藏掉」；这里入口照旧对所有人
  渲染。**别把它「统一」回 `/blog`**，那等于让访客点进一张登录页。
- **JSON-LD 一律过 `src/lib/json-ld.ts` 的 `jsonLdScript()`**，别手写 `dangerouslySetInnerHTML`
  —— 本站**没有 CSP**，一个含 `</script>` 的文章**标题**就是对外可索引页面上的一发 XSS。
  机器读的时间戳一律过 `db-time.ts` 的 `isoWithOffset()`，不是裸 `toISOString()`。

### 2.20 匿名评论（只做评论区，讨论区不做）

`src/lib/anon-identity.ts` 头部是名字表与发号
（27×26=702，第 703 个是 `You Win #703` —— 前缀表 = 空串 + A–Z，末位 `Zealous Zach`
正好是字面的 ZZ；**别删掉 Z 那一项**，删了总数掉到 676、边界提前且不再字面成立）。

**四条「破了就破诺」的纪律**（每条都是静默的 —— 页面照常渲染，只是匿名不再是匿名）：

- **真身份只许从 `serializeCommentBase` 一处抹**（站内树与 spider 对外接口的共同出口）：
  `author.id → null`、`username → 化名`、`is_admin → false`、
  头像按**化名**哈希（`anon~<md5>`；种子里的 `~` 落在 `resolveAvatar` 的文件名字符集之外，
  所以那张图必然是现算的 identicon，站长放个同名 png 也盖不掉）。
- **通知的 `actorId` 必须传 null**（匿名时），身份改由 `detail` 里的化名交代 ——
  传了真身，收件人在 `/notifications` 看到真名 + `/u/<id>` 链接，评论树那边白抹。
- **`AdminActionLog.hide_target`**：删/恢复匿名评论照旧公示、照旧可申诉，但
  `listPublicLogs` / `getLogDetail` 抹掉 `target_user`（`/audit` 是 core+ 都能看的）。
  运维 CLI 不看这个标志 —— 「管理员能从日志里查到原作者」靠 `targetUserId` 仍是真身。
  ⚠️ **它连申诉人一起管**：`createAppeal` 只许当事人本人申诉，所以隐藏日志的申诉人
  就是那个匿名作者 —— `getLogDetail` 必须把 `appellant` 一并抹掉。只抹 `target` 而
  放着申诉人，等于匿名作者一申诉就把自己交出去（真名会印在 core+ 都能开的 `/audit/<id>` 上）。
- **匿名评论不进个人主页**（`getPublicProfile` 的评论计数：`/api/users/:id` core+ 都能用，
  列在那里一比对就对上号了）。新增主页区块时同理：**统计块不许加评论数**。

另外三条：

- **归属一律用服务端算的 `CommentNode.is_mine`**，别拿 `currentUserId === author.id` ——
  匿名评论的 `author.id` 是 null，那样比会让作者**删不掉自己的评论**（按钮不出现，不报错）。
- **判据冻在 `blog_comments.anon_seq` 上**，权威是 `blog_anon_identities` 那一行。
  别改成读时现算（删评论或作者注销都会让化名**无声改名**）。
- **开关 `Blog.allowAnonymousComments` 的闸门在 `createComment`**（前端只是不渲染勾选项）；
  `PUT /api/blogs/:id` 对**缺键**是「这一列不动」—— 否则旧客户端一次普通保存就会把
  作者关掉的匿名**悄悄打开**。同理 `ValidatedBlogData.allowAnonymousComments` 可选 ≠ 必填。

### 2.21 收藏夹

`docs/guide/收藏夹使用指南.md` 和 `src/lib/favorite-service.ts` 头部（**六条不变量**，
尤其是「private 的 `public_id` 恒为 NULL —— 没有句柄而不是藏起来」、
「判对外可见永远用 `isPublic` 而非 `publicId != null`」、「不继承站长的越权读」）。
`[@六位]` 的纯逻辑在 `src/lib/favorite-refs.ts` 头部（为什么卡片是成品 HTML 而不是
占位 + `data-*`，为什么替换按区间切片）。对外见 `docs/bot/favorite-bot.md`（含限频数值，
改 `RULES` 要同步）与 `docs/guide/收藏夹使用指南.md`。

**篇数口径**（R3-239）：列表 / 详情 / 条目增删 API 的 `itemCount` 都是「当前查看者能
打开的文章数」—— 未软删的收藏条目 **且** `blog.ignore=false`，与 `loadItems` 同判据；
服务层两个函数分工明确（`countVisibleItems` 给展示、`countItems` 只数记录、继续用于
`FAVORITE_ITEMS_MAX` 容量判定）。容量语义不变：博客软删只从展示里消失，收藏记录不腾空、
仍占上限。

**改收藏夹按钮的样式前先在受影响页面与视口做实页检查**（`favorite-layout.spec.ts` 已按
2026-11-04 前端样式测试清理计划移除几何断言，只保留操作与无障碍行为；该文件仍登记在
`playwright.config.ts` 的 `RESPONSIVE_SPECS` 里，desktop 与 mobile 都要过）：
星标**未收藏时不许亮**（颜色只由 `.favorite-btn.favorited` 的 `color` 给，别再给
`.icon-star-fill` 写死 `background-color`）；所有视口保持**返回圆钮 / 互动胶囊 / 管理胶囊
同一行、外壳等高 48px**。互动胶囊内按钮高 40px，只留图标与同行数字，无文字标签；
管理向右展开，窄屏只滚动操作区，不撑宽整页。选择器里**名称独占一行、两颗创建按钮并排**。
尺寸与理由见 `docs/frontend-styles.md` §7.2。

### 2.22 用户主页与头像

公开主页（`/u/<id>`）只展示朴素名片与本人公开提问，没有布置 / 主题 / 装饰编辑；
匿名访客按 id 可达，按用户名查要 core+。读口是 `src/lib/user-service.ts` 的
`getPublicProfile`，返回字段受现行主页范围约束，别把评论列表或管理信息带出去。

**头像一律走 `src/app/components/Avatar.tsx`**，落点台账在
`tests/unit/avatar-sites-guard.test.ts` —— **新增渲染头像的页面要往那张表里添一行**，
否则那一处既不在台账里、也不违反「唯一 URL 口径」，于是静默漏掉头像。
头像落点与 identicon 的来由见 `docs/source-design-notes.md`。

### 2.23 格式转换器（`/tool/convert`）

玩家操作与公布的限额见 `docs/guide/格式转换器使用指南.md`。转换方向由 `categories/` 登记，`registry.ts` 依据输入和运行时能力过滤。队列、识别与预算实现位于 `src/lib/file-converter/`。

实现注释中的 roadmap 和 format-converter-implementation 段号对应归档中的历史设计。维护当前行为查下面的实现入口。

**地基：文件字节绝不出站。** 八个能力区（图片 / 音频 / 视频 / 文档 PDF / 表格 / 文本字幕 /
电子书 / 压缩包）全在浏览器本地转换 —— 没有服务端路由、没有库表、没有限频、没有审计。
**新增任何「上传到服务端再转」的路径前先停下来**：那会一次性推翻这条，并且是**不可逆**的
（用户按「不上传」在用它）。服务端方向（LibreOffice / Calibre）在登记表里只写
`status:'planned'`。

- **重引擎一律在 runner 体内 `await import(...)`**（ffmpeg / pdfjs / xlsx / mammoth / docx /
  pptxgenjs / tesseract / utif / heic2any / node-unrar-js / 7z-wasm / iconv-lite / fflate…）
  —— 静态 import 会把几十 MB 卷进**每个页面**的主包。
- **契约层 `types.ts` 零 import、零运行时代码** —— 它要被 node 单测直接 import。
  共享的运行时常量住 `formats.ts`；词汇（格式表 / 限额）也只有那一份，
  **页面提示与校验读同一个数**。
- **`LIMITS` 是硬上限，改它要核对玩家指南和页面提示**（与 `RULES` 的纪律同源）。
- **`planned` 的边不许有 `run`，`live` 的不许缺 `run`** —— `registryProblems()` 静态拦。
  **菜单里看不到 = 那件事现在做不到**，别用「给个能点的入口、点了报错」代替。
- **`notices[]` 是必填的诚实说明**（有损重编码 / 透明压平 / 元数据不保留 / 动画丢失 /
  公式只求值 / 文字层被栅格化…）。写不出「这次丢了什么」= 这条边没写完。
- **引擎资产不入库**（`public/static/converter/`，约 65MB）—— `postinstall` 与 `build`
  经 `scripts/copy-converter-assets.mjs` 生成；少了它音视频 / PDF / OCR **报「引擎加载失败」**。
- **串输出必须展开再回读**：抽帧类边传的是模式（`frame-%04d.png`）而 exec 按字面名回读，
  不展开就永远拿到空 Map —— 症状是「退出码 0、结果区空着」，不报错。
  `ffmpeg.ts` 的 `expandSeqPattern` 干这件事，单测钉住**宽度是硬判据**。
- **取消 / 超时要杀掉整个 ffmpeg 核心**（0.12 没有软中断），下次要重新加载 ——
  别把它当便宜操作。
- **e2e 输出一律按字节魔数断言**（不是「有下载按钮就算过」）：转换出一条空文件 / 错格式，
  按钮照样能点。样本自举（内嵌 1×1 PNG + 现算 WAV），**不往仓库放二进制样本**。

### 2.24 私聊消息保存

`src/lib/saved-message-service.ts` 只保存私聊消息指针。读取时重新检查会话成员身份和消息是否已删除，失去资格后只返回占位。保存箱只对本人开放，独立于可以分享和导出的收藏夹。
