# src/lib 根目录索引

> 本文件由 `npm run lib:index` 生成（`scripts/lib-index.ts`），请勿手改；守卫见 `tests/unit/lib-index-guard.test.ts`。

范围：`src/lib` 根目录下全部 `*.ts`，不含 `md-editor/`、`reactive/` 等子目录。

- 文件数：117
- 合计行数：24024（含空行）

| 文件 | 行数 | 导出数 | 一句话职责 |
| --- | ---: | ---: | --- |
| `account-service.ts` | 451 | 16 | 账号 / 凭据事实：注册建号、邀请码核销与升级、改密。 |
| `admin-appeal-service.ts` | 317 | 6 | 申诉列表 + 裁决 |
| `admin-blog-service.ts` | 261 | 7 | 文章管理业务逻辑 |
| `admin-category-service.ts` | 223 | 8 | 栏目管理业务逻辑 |
| `admin-clipboard-service.ts` | 177 | 6 | 云剪贴板的管理端检索与恢复（**含已软删 / 已隐藏**） |
| `admin-comment-service.ts` | 113 | 3 | 评论的管理端检索（**含已软删**） |
| `admin-dm-service.ts` | 167 | 6 | 管理员**批量私聊**（给多个用户各发一条相同的私聊消息） |
| `admin-image-service.ts` | 161 | 5 | 图床的管理端检索与恢复 |
| `admin-log-extra.ts` | 60 | 3 | `admin_action_logs.extra` 的唯一读写入口 |
| `admin-stats-service.ts` | 135 | 2 | 站点概览 |
| `admin-user-service.ts` | 734 | 25 | 用户管理 / 禁言 |
| `admin-vote-service.ts` | 167 | 6 | 投票的管理端检索与恢复 |
| `anon-identity.ts` | 176 | 7 | 匿名评论的**化名**：名字表、发号、按名生成头像 |
| `archive-scope.ts` | 58 | 1 | （文件头未注明职责） |
| `audio-refs.ts` | 192 | 13 | `[@音频/<ID>]` 引用语法的（纯逻辑 + DOM 构造） |
| `audio-service.ts` | 215 | 10 | 音频床元信息读取 / 删除 / 配额 |
| `audio-upload.ts` | 337 | 11 | 音频床二进制上传 |
| `audit-actions.ts` | 390 | 21 | 管理操作日志的**动作词汇表**（中文名、分组、配色档、metadata 说法） |
| `audit-context.ts` | 57 | 3 | 「这条审计日志是谁写下的」 |
| `audit-service.ts` | 530 | 10 | 管理审计公示 + 申诉 |
| `auth.ts` | 148 | 10 | 服务端取当前用户 + 角色/禁言判定 |
| `avatar-refs.ts` | 37 | 2 | 头像地址的**唯一**出处（零依赖，浏览器侧也能 import） |
| `avatar.ts` | 48 | 3 | 头像解析（/api/avatar/[id] 与 OG 图渲染共用） |
| `blog-directory.ts` | 14 | 4 | 博客目录的范围词表；不依赖服务端模块，供筛选条和个人侧栏共用。 |
| `blog-excerpt.ts` | 313 | 6 | 把 Markdown / ReactiveMD 正文压成一段纯文本摘要（纯函数） |
| `blog-limits.ts` | 20 | 3 | 博客“标题 / 描述 / 正文”长度上限的**唯一定义** |
| `blog-public-scope.ts` | 70 | 5 | 「公开文章集合」的**唯一定义**（可索引 = visibility public） |
| `blog-service.ts` | 1698 | 49 | 博客业务逻辑（纯函数 + 显式参数；软删除：Blog.ignore = true 一律排除） |
| `blog-sort-pref.ts` | 18 | 3 | 博客列表排序偏好的存储键（零依赖，server/client 共用） |
| `blog-visibility.ts` | 32 | 1 | 文章可见性的**适配层**（零依赖） |
| `broadcast-groups.ts` | 24 | 3 | 群发通知的目标用户组（**单一真相源**） |
| `broadcast-service.ts` | 89 | 4 | 管理员群发通知 |
| `chat-bus.ts` | 173 | 8 | 讨论 SSE 的进程内订阅注册表（服务端专用） |
| `chat-generation-reducer.ts` | 353 | 13 | 讨论流「生成中临时预览」的纯状态机（零 React / 零 DOM） |
| `chat-generation-shared.ts` | 136 | 12 | 机器人生成任务的跨端协议（零运行时依赖） |
| `chat-markdown.ts` | 48 | 1 | 讨论正文的 Markdown → 安全 HTML（R1 回退路径） |
| `chat-message-interaction.ts` | 144 | 9 | 讨论消息的指针交互判据（零依赖） |
| `chat-presence.ts` | 78 | 4 | 「谁正在看哪个会话」（服务端专用，进程内） |
| `chat-service.ts` | 75 | 6 | 讨论域对外 API 聚合层（纯 barrel，实现在 src/lib/chat/） |
| `chat-shared.ts` | 239 | 25 | 讨论区「纯常量 + DTO 类型」，供服务端与客户端共享。 |
| `chat-sidebar-pref.ts` | 16 | 3 | 讨论侧栏折叠偏好的存储键（零依赖，server/client 共用） |
| `chat-viewport.ts` | 104 | 6 | 讨论区整屏工作台的「软键盘让位」纯逻辑（零依赖） |
| `clipboard-limits.ts` | 8 | 2 | 云剪贴板的**对外可见上限**（零依赖，服务端与客户端共用）。 |
| `clipboard-query.ts` | 93 | 3 | 云剪贴板的**只读**查询（含公开性判定） |
| `clipboard-service.ts` | 263 | 18 | 云剪贴板业务逻辑 |
| `comment-markdown.ts` | 49 | 1 | 评论正文的 Markdown → 安全 HTML |
| `comment-service.ts` | 1090 | 21 | 评论业务逻辑 |
| `comment-shared.ts` | 27 | 2 | 评论区「纯常量」，供服务端与客户端共享。 |
| `content-format.ts` | 42 | 8 | 正文语言的**派生标签**与请求值白名单。 |
| `content-refs.ts` | 370 | 23 | `[@<内容ID>]` 引用语法的**纯逻辑**（识别 / 替换 / 截断） |
| `credential-auth.ts` | 106 | 3 | 「用户名 + 密码」校验（两个门口共用） |
| `db-time.ts` | 83 | 6 | 写库时间戳的统一约定 |
| `db.ts` | 43 | 1 | （文件头未注明职责） |
| `docs-catalog.ts` | 549 | 14 | 站内文档页（/docs）的**登记表**与 URL 口径 |
| `docs-service.ts` | 218 | 4 | 把一份登记在案的文档读出来、渲染成 HTML（服务端专用） |
| `emoji-faces.ts` | 90 | 9 | 内置「黄脸表情」合集的清单与地址 |
| `favorite-refs.ts` | 92 | 8 | 收藏夹引用语法 `[@<六位收藏夹ID>]` 的**纯逻辑**（id 词汇 + 盖码） |
| `favorite-service.ts` | 737 | 25 | 收藏夹业务逻辑 |
| `feather-physics.ts` | 560 | 30 | 羽毛飘落：准定常气动动力学 + 羽面几何。零依赖，浏览器与 Node 共用。 |
| `focus-mode.ts` | 141 | 12 | 专注模式共享字面量 / 判定（零依赖，server/client 均可 import） |
| `focus-service.ts` | 132 | 7 | 专注模式的读路径（需要 prisma 的那部分） |
| `format.ts` | 59 | 6 | 序列化 / 展示辅助 |
| `guard.ts` | 98 | 5 | （文件头未注明职责） |
| `home-sea.ts` | 312 | 28 | 首页「海」的几何真相源（零依赖：服务端与浏览器共用） |
| `http-cache.ts` | 87 | 4 | 原始字节路由（图床 / 音频床）共用的**条件请求**词汇 |
| `identicon.ts` | 76 | 1 | 原生 GitHub 风格点阵头像（SVG） |
| `image-client.ts` | 263 | 10 | 浏览器侧「选图 → 图床上传」的公共部分（讨论与评论共用） |
| `image-service.ts` | 201 | 10 | 图床元信息读取 |
| `image-sniff.ts` | 338 | 13 | 「这串字节到底是什么图片」的**单一真相源**（零依赖、零 import） |
| `image-upload.ts` | 284 | 16 | 图床二进制上传 |
| `invite-code.ts` | 245 | 11 | 邀请码生成 |
| `json-ld.ts` | 37 | 1 | 结构化数据（schema.org）的安全出口 |
| `kb-category-service.ts` | 292 | 11 | 知识库栏目（`kb_categories`）的管理端读写口 |
| `kb-comment-service.ts` | 600 | 11 | 知识库评论（楼中楼 + 图片附件 + 点赞） |
| `kb-limits.ts` | 29 | 6 | 知识库「标题 / 摘要 / 正文 / 审核意见」长度上限的**唯一定义** |
| `kb-service.ts` | 912 | 31 | 知识库（本站把原来的故事区改造成知识库） |
| `kb-sort.ts` | 31 | 4 | 知识库目录排序的**唯一词表**（零依赖，服务端与客户端共用） |
| `kb-visibility.ts` | 95 | 10 | 知识库可见性的词表（零依赖，服务端与客户端共用） |
| `legacy-redirect.ts` | 10 | 1 | （文件头未注明职责） |
| `linkify.ts` | 66 | 2 | 纯文本里的 URL 识别（讨论消息正文用） |
| `mention-service.ts` | 52 | 1 | @ 选人读路径：只返回当前评论区 / 会话里可被提及的用户，不暴露角色或成员状态。 |
| `mention-shared.ts` | 24 | 4 | 评论与讨论共用的 @ 词汇；零依赖，客户端也可直接使用。 |
| `motion.ts` | 31 | 3 | 脚本侧要用的两档时长：样式在 src/styles-scss/abstracts/_variables.scss |
| `navigation-back.ts` | 48 | 4 | 文章页「返回上页」的落点判据（纯函数，**零依赖**） |
| `notification-service.ts` | 337 | 14 | 通知业务逻辑 |
| `oauth.ts` | 651 | 45 | OAuth 2.0 Authorization Code 核心库（本站作为 IdP） |
| `og-render.ts` | 473 | 14 | 文章分享卡片（OG 图）的 SVG 构造与光栅化 |
| `page-window.ts` | 20 | 1 | 分页页码窗口（window-of-3）：始终显示首尾页，当前页 ±window 的页码照常显示， |
| `pagination.ts` | 27 | 2 | 分页参数的**唯一归一入口**（R3-412 / C11） |
| `password-budget.ts` | 15 | 1 | 网络入口的密码计算预算：会话付款、登录、改密、签发凭据共用用户 ID 桶， |
| `password.ts` | 151 | 4 | 与 werkzeug 完全兼容的密码哈希校验/生成 |
| `profile-questions.ts` | 50 | 3 | 个人主页的「公开提问」列表（只读，服务端组件用） |
| `public-blog-search.ts` | 128 | 9 | 公开正文检索：写入时编译并提取自身静态可见文字，读取时仅查 FTS 候选。 |
| `rate-limit.ts` | 395 | 9 | 限频（进程内 limiter + 快照持久化） |
| `request-ip.ts` | 23 | 1 | 客户端 IP 只读取入口 nginx 覆盖的 X-Real-IP，绝不回退到客户端可控的 |
| `rich-text.ts` | 328 | 6 | 用户输入正文 → 安全 HTML 的**共享管线**（marked → DOMPurify → 后处理） |
| `safe-url.ts` | 73 | 3 | 登录回跳地址的安全校验 |
| `saved-message-service.ts` | 408 | 14 | 私聊消息保存箱 |
| `scroll-lock.ts` | 39 | 1 | 锁住页面滚动。 |
| `session.ts` | 90 | 5 | 基于 JWT 的会话 |
| `short-id.ts` | 20 | 1 | 短 ID 生成 |
| `site-docs.ts` | 231 | 4 | **站点文档**（面向站内读者的说明页） |
| `site-url.ts` | 98 | 3 | 站点对外地址的**唯一**解析处 |
| `spider-service.ts` | 240 | 7 | 机器人（站外爬虫 / 聚合器）只读 API 业务逻辑 |
| `sse.ts` | 51 | 5 | SSE 传输契约的唯一出处（响应头 + 帧格式 + 重连/背压常量） |
| `sticker-refs.ts` | 333 | 13 | 表情包引用语法 `[@合集/表情]` 的纯逻辑 |
| `sticker-service.ts` | 352 | 9 | 表情包素材的扫盘 / manifest / 查找（**server-only**） |
| `stream-session.ts` | 73 | 3 | （文件头未注明职责） |
| `topbar-bus.ts` | 177 | 7 | 顶栏指示器 SSE 的进程内订阅注册表（服务端专用） |
| `turnstile.ts` | 129 | 2 | Cloudflare Turnstile 服务端校验。 |
| `upload-quota.ts` | 34 | 3 | 网络上传落库时的存储配额拒绝；路由映射为现有的 400 文案。 |
| `user-archive-service.ts` | 103 | 2 | 归档/恢复仅限后台 CLI。状态、撤赞、撤凭据与审计必须一次提交。 |
| `user-refs.ts` | 274 | 12 | 用户名片引用语法 [@用户/<用户名>] 的**纯逻辑**（零依赖，可直接单测） |
| `user-service.ts` | 336 | 7 | 用户公开资料 / 本人资料更新。 |
| `visibility.ts` | 178 | 18 | 内容可见性的**唯一词表**（零依赖，服务端与客户端共用） |
| `vote-service.ts` | 323 | 14 | 投票业务逻辑 |
| `welcome-dm.ts` | 183 | 12 | 新用户注册后的「欢迎私聊」：按档位分别存文案 + 发送 |

头注释约定见 `docs/source-header-style.md`。
