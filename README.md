# 高三：？

面向高三同学的答疑交流平台：**高三学生提问、大一志愿者答疑，沉淀下来的答案进入共享知识库。**

- 开源仓库：<https://github.com/percipi-yu/gaosan.raricy.com>
- 联系方式：wangyaozheng0917@gmail.com ｜ 站长：羽众
- 标语：纷兮繁兮，众生如羽

技术上是 [raricy.com](https://github.com/percipi-yu/raricy.com)（聪明山）那套 Next.js 实现的
分叉：**框架与内容渲染沿用上游，产品面砍掉鱼干与玩具区，换成「知识库 / 提问 / 私聊」三块。**

## 主要功能

| 模块 | 说明 |
| --- | --- |
| **知识库** `/kb` | 经过审核的答疑沉淀。核心用户及以上可投稿，志愿者审核通过后才进目录；条目只有「仅核心用户及以上 / 公开」两档可见性；支持栏目、搜索、三种排序、点赞与评论 |
| **提问** `/blog` | 本站的核心交互。发布即生效（无审核），可见范围四档：凭链接可读 / 仅志愿者及以上 / 仅核心用户及以上 / 公开；评论区支持匿名化名、楼中楼、点赞，可收藏到收藏夹 |
| **私聊** `/chat` | 一对一交流。未读在顶栏「私聊」上提示、不进铃铛；支持保存消息、静音、会话内搜索；私聊里的 @ 提及才进通知 |
| **工具箱** `/tool` | 云剪贴板、图床、音频床、投票箱、格式转换器（本地处理）、几何计算器、开发者工具合集 |
| **账号与权限** | `user < core < volunteer < admin < owner` 五档；注册必须邀请码，邀请码分「核心用户 / 志愿者」两档；禁言、审计日志与申诉流程 |
| **文档** `/docs` | 站点文档：往 `content/site-docs/` 丢一个 `.md` 就出现在索引里，文件名序号只决定顺序、不进 URL |

面向读者的说明见站内 `/docs`（《致高三同学的一封信》与三份使用指南）；
面向开发者的文档全在 `docs/`。

> **已退役的功能**：鱼干 / 练手盘 / 签到 / 每日一言 / 玩具区 / 故事。入口一律 410，
> 相关后台任务（行情轮询、每日一言发布、Webhook 派发）不再启动；代码与库内数据保留，
> 便于日后恢复或迁移。实时游戏进程仍随主站启停，但站内已无可达入口。

## 技术栈

- **框架**：Next.js 15 App Router + React 19 + TypeScript
- **ORM / 数据库**：Prisma 6 + SQLite。开发库 `instance/database/dev.db`，生产库按部署环境配置，**两者不是同一个文件**
- **Node**：`>=22.12`（`package.json` 的 `engines`；`reactive-md` 要求）
- **会话**：JWT（`jose`）+ `session_version` 失效机制
- **密码**：加盐哈希（新密码 scrypt，兼容历史哈希）
- **内容渲染**：提问与云剪贴板共用 ReactiveMD（服务端首屏 + 浏览器接管）；评论走 marked + DOMPurify；
  站内引用在编译后按当前读者权限展开
- **实时服务**：`services/realtime/` 是随主站共同启停的独立进程（`npm run dev` / `npm start` 一起管）。
  它原本服务于玩具区的联机游戏，本站已不挂玩具区入口，保留代码但站内没有可达路径
- **CSRF**：`src/middleware.ts` 做 Origin / Referer 同源校验（反代下读 `X-Forwarded-Host`）

## 目录

| 目录 | 说明 |
| --- | --- |
| `src/app/` | App Router 页面与 API 路由 |
| `src/lib/` | 业务逻辑层（根目录索引见 `docs/src-lib-index.md`，由 `npm run lib:index` 生成） |
| `src/styles-scss/` | 样式源码，`main.scss` 是唯一入口，由 Next 直接编译 |
| `src/games/`、`shared/` | 玩具区的客户端与共享契约（**保留但无站内入口**，属死代码） |
| `services/realtime/` | 独立 WebSocket 服务，见 `docs/realtime.md` |
| `content/site-docs/` | **站点文档**（面向读者）：`/docs` 的正文来源 |
| `prisma/` | `schema.prisma` + `migrations/`（手写 SQL，见 `docs/deploy.md`） |
| `scripts/` | 自检 / 运维 / 数据补偿脚本 |
| `tests/` | vitest 单测 + Playwright e2e |
| `docs/` | 开发者文档；索引见 `docs/README.md` |
| `instance/` | 运行时数据（gitignored）：avatars / database / images / audio / stories / stickers |
| `public/` | 静态资源；`static/{emoji,converter}/` 是 `npm ci` 时生成并拷贝的 |

## 快速开始

```bash
node scripts/check-instance.mjs   # 首次创建 instance/{avatars,database,images,audio,stories,stickers}
npm ci                            # 严格按 lockfile 安装（不要 npm install）
cp .env.example .env              # 至少填 SECRET_KEY（会话签名密钥）
npm run prisma:generate           # 生成 Prisma Client
npm run migrate -- up             # 应用手写 SQL 迁移（建表 + 种子栏目）
npm run dev                       # http://localhost:3000
```

空库没有站长账号时，先建一个（幂等，已有站长会直接跳过）：

```powershell
$env:BOOTSTRAP_PASSWORD = "至少8位"
npx tsx scripts/bootstrap-owner.mts   # 默认用户名「羽众」、默认站长邮箱，可用 BOOTSTRAP_USERNAME / BOOTSTRAP_EMAIL 覆盖
```

之后发邀请码：`npm run cli -- invite generate -r core|volunteer -n 1`。

> ⚠️ `AGENTS.md` 是指向 `CLAUDE.md` 的软链接（「两份名字、一份内容」）。Git for Windows 默认
> `core.symlinks=false`，检出时会被展开成一个 9 字节的普通文本文件，而 `git status` 依旧干净 ——
> 症状只打在「只读 `AGENTS.md`」的 agent 上。修复：
>
> ```bash
> git config --global core.symlinks true
> rm AGENTS.md && git checkout -- AGENTS.md
> ```
>
> `tests/unit/agent-instructions.test.ts` 会把这个退化状态判红。别把它改成两份真文件。

`.env.example` 里还留着上游的鱼干 / 行情变量（`FISH_*`、`MARKET_*`）：对应功能已退役，
留空即可，不影响启动。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` / `start` | 本地开发 / 生产启动，主站与实时服务共同启停 |
| `npm run build` | 生产构建（先删 `.next/types` 再构建，避免陈旧路由类型引发幻影报错） |
| `npm run typecheck` | 只查源码类型，不读 `.next/types` |
| `npm test` | 全量单测（行为测试；不含静态守卫 / 迁移验收 / 慢车道） |
| `npm run test:fast` | 精选风险面快层，改一次代码后的日常门禁 |
| `npm run test:related -- <文件>` | 只跑与改动相关的用例 |
| `npm run guards` | 静态守卫：源码 / 文档 / 素材与台账 |
| `npm run test:migrations` | 空库全量迁移验收（改了 `schema.prisma` 或 `migrations/` 后跑） |
| `npm run test:slow` | 启动生命周期与子进程用例 |
| `npm run e2e` | Playwright（跑**现有** `.next` 构建；改完源码先 `npm run build` 或用 `npm run e2e:ci`） |
| `npm run probe:page -- /路径` | 开真浏览器看一眼页面（可 `--as core`、`--shot <名>`），不做断言 |
| `npm run migrate -- up\|status\|verify` | 手写 SQL 迁移的应用 / 查看 / 校验 |
| `npm run cli` | 运维台：角色、用户、内容检索与恢复、邀请码、审计、申诉、概览 |
| `npm run lib:index` | 重新生成 `docs/src-lib-index.md`（改过 `src/lib/*.ts` 文件头必跑） |
| `npm run smoke` / `diagnose` / `check:secrets` | 只读冒烟 / 部署自检 / 密钥是否进过版本库 |
| `npm run search:rebuild` | 诊断用：强制重建公开正文索引 |
| `npm run prepare:converter` | 生成格式转换器引擎资产（约 65MB，不入库） |

## 数据库与迁移

**不要**跑 `prisma migrate dev` / `db push`：生产库没有 `_prisma_migrations` 表，
它们会提议 reset 整个库。正常升级与改 schema 都走 `npm run migrate -- up`（只执行手写 SQL），
步骤见 `docs/deploy.md`。测试库由 `prisma db push` 从 schema 现建，模板按 schema 哈希复用。

## 部署 / 运行

- 站内反代：`proxy_pass http://127.0.0.1:3000`，**务必**透传 `Host` / `X-Forwarded-Host` / `X-Forwarded-Proto`。
- `instance/` 在部署机器上必须是**真实目录**（头像、图床、音频、数据库都落在这里）。
- 环境变量：`SECRET_KEY` 必填；`SITE_URL` / `ALLOWED_ORIGINS` 配成对外域名（CSRF 与绝对 URL 都依赖它）。

## 关键约定

改代码前**先读 `CLAUDE.md`** —— 时间戳语义、软删除、iframe 刻意允许嵌入、可见性白名单、
知识库审核边界等反直觉决策都在那里。此处的 README 不复述，避免第三份会 drift 的副本。

## 许可

代码沿用上游的 MIT 许可（见 `LICENSE`，版权归 raricycms）。第三方素材（字体、表情、图标、
转换器引擎等）**不自动适用 MIT**，授权与再分发条件见 `NOTICE.md` 与 `docs/assets-licenses.md`。
