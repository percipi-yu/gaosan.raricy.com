# 2 核 2G 云服务器部署与运维

> 这是一份**按身份切分、可直接照抄**的落地手册，记录在阿里云 2 核 2G（40G 系统盘）实例上
> 实测跑通的步骤。通用流程与原理仍以 `docs/deploy.md` 为准；两者冲突时，本文以
> **这台机器的实测结果**为准，`docs/deploy.md` 以**机制解释**为准。
>
> 每条命令都标了执行身份：`[root]` 或 `[gaosan]`。搞错身份是本项目部署期绝大多数报错的来源。

## 0. 本机事实（换机器时先改这张表）

| 项 | 本机取值 |
| --- | --- |
| 站点域名 | `https://gaosan.raricy.com` |
| 公网 IP | `39.96.64.94`（注意不是 `36.96.64.94`，那是本机最常抄错的一处） |
| 仓库工作目录 | `/srv/gaosan` |
| 本机 git 中转裸仓库 | `/srv/gaosan.git`（Windows 用 `git push server main` 推这里） |
| 数据目录 | `/srv/gaosan/instance`（库、头像、图床、音频、故事、表情包） |
| 生产库 | `/srv/gaosan/instance/database/db.db` |
| 运行身份 | `gaosan`（uid 999） |
| 端口 | 主站 `127.0.0.1:3000`、实时服务 `127.0.0.1:3033`，均不对外 |
| swap | `/swapfile` + `/swapfile2`，合计 4G |
| 服务单元 | `gaosan.service` |

## 1. 身份分工（唯一规则）

| 身份 | 负责 | 绝不负责 |
| --- | --- | --- |
| Windows 本地 | 写代码、`git push server main` | — |
| `root` | `apt`、`/etc/nginx`、`systemd`、`chown`、`journalctl`、`sqlite3` 查数、备份 | **不在 `/srv/gaosan` 里跑 `git` / `npm` / `node`** |
| `gaosan` | 仓库内一切：`git pull`、`npm ci`、`npm run build`、`npm run migrate`、`npm run cli` | 不碰系统配置 |

```bash
su - gaosan     # 切到 gaosan（已配好家目录与 shell）
exit            # 切回 root
whoami          # 随时自检
```

破坏这条规则的三种典型后果，都在本机真实发生过：`attempt to write a readonly database`、
`detected dubious ownership in repository`、Next 运行时写不了 `.next/cache`。

## 2. 从零部署

### 2.1 系统准备

```bash
# [root]
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab        # 建议再加一个 /swapfile2，凑 4G

timedatectl set-timezone Asia/Shanghai

curl -fsSL https://deb.nodesource.com/setup_22.x | bash -   # 要求 Node >= 22.12
apt install -y nodejs git sqlite3 nginx fonts-wqy-microhei
fc-cache -fv && fc-list :lang=zh | head

useradd -r -m -d /home/gaosan -s /bin/bash gaosan
```

中文字体不是可选项：分享卡片与个人画报由服务端 sharp（librsvg + fontconfig）光栅化，
缺字体时图能生成、二维码也能扫，**只有字是豆腐块** —— 属于最容易被漏掉的「半坏」状态。

### 2.2 取代码（GitHub 不通时的通道）

服务器直连 `github.com` 会超时，因此代码经本机中转：

```bash
# [root] 服务器：建裸仓库
git init --bare /srv/gaosan.git

# Windows
git remote add server ssh://root@39.96.64.94/srv/gaosan.git
git push server main

# [root] 服务器：落地到工作目录
git init -b main && git remote add origin /srv/gaosan.git
git fetch origin && git reset --hard origin/main && git branch -u origin/main
```

`root` 需要一条例外，因为 SSH 推上来时服务端是 root 在跑 `receive-pack`：

```bash
# [root]
git config --global --add safe.directory /srv/gaosan
git config --global --add safe.directory /srv/gaosan.git
```

不要用 `safe.directory '*'` —— 那会把整项保护关掉。

### 2.3 数据目录与属主

```bash
# [root]
cd /srv/gaosan
node scripts/check-instance.mjs        # 建出 instance/{avatars,database,images,audio,stories,stickers,blogs}
chown -R gaosan:gaosan /srv/gaosan
```

SQLite 在 WAL 模式下需要**同目录**写 `-wal` / `-shm`，所以 `chown` 必须覆盖目录本身，
只改 `db.db` 不够。

### 2.4 `.env.production`

```bash
# [root]
cd /srv/gaosan
cp .env.production.example .env.production
SECRET=$(openssl rand -base64 48)
FISHKEY=$(openssl rand -base64 32)
# 用编辑器写入下列内容（注释单独占行，不要跟在值后面）
chmod 600 .env.production && chown gaosan:gaosan .env.production
ln -sfn /srv/gaosan/.env.production /srv/gaosan/.env
chown -h gaosan:gaosan /srv/gaosan/.env
```

```ini
DATABASE_URL="file:/srv/gaosan/instance/database/db.db?connection_limit=1&socket_timeout=30"
SECRET_KEY="<openssl rand -base64 48>"
SITE_URL="https://gaosan.raricy.com"
ALLOWED_ORIGINS="gaosan.raricy.com"
COOKIE_SECURE=""
TURNSTILE_AVAILABLE="False"
NEXT_PUBLIC_TURNSTILE_AVAILABLE="False"
FISH_ENCRYPTION_KEY="<openssl rand -base64 32>"
FISH_WEBHOOK_DRAIN_MS="0"
MARKET_POLL_MS="0"
MARKET_STREAM_SILENCE_MS="0"
MARKET_LIQUIDATE_MS="0"
AVATARS_DIR="/srv/gaosan/instance/avatars"
IMAGE_UPLOAD_FOLDER="/srv/gaosan/instance/images"
AUDIO_UPLOAD_FOLDER="/srv/gaosan/instance/audio"
STORIES_DIR="/srv/gaosan/instance/stories"
STICKERS_DIR="/srv/gaosan/instance/stickers"
NODE_ENV="production"
```

**为什么必须有 `.env` 这个软链**：站点走 Next 的约定读 `.env.production`，而
`scripts/migrate.mjs` 与 `scripts/bootstrap-owner.mts` 只读 `.env`（`diagnose-deploy.mjs`
三个都读）。少了软链，站点能起来、但迁移与建号会报 `DATABASE_URL 未设置`。

四个 `proxy_set_header`、`COOKIE_SECURE` 与 `SITE_URL` 的取值理由见 `docs/deploy.md` §6/§8。
`MARKET_*` 三个变量关掉练手盘的三个后台循环（本站无该入口），`FISH_WEBHOOK_DRAIN_MS=0`
关掉鱼干回调投递。若仓库后续版本把这些功能整体下线，这几个变量会一起失效，删掉即可。

### 2.5 依赖与 Prisma Client

```bash
# [gaosan]
cd /srv/gaosan
npm config set registry https://registry.npmmirror.com
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --include=dev --no-audit --no-fund
npx prisma -v          # 必须 6.x；出现 "Need to install…" 说明不在项目目录
npx prisma generate
```

- `--include=dev` 不能省：迁移脚本走 `vite-node`。
- **不要加 `--omit=optional`**：`sharp` 的 linux 预编译二进制是 optional dependency。
- 不要 `--ignore-scripts`：`postinstall` 生成 `public/static/emoji` 与 `public/static/converter`。
- 一次 `npm ci` 在这台机器上要十几分钟，**只有 `package-lock.json` 变了才重跑**。

### 2.6 建库与迁移

```bash
# [gaosan]
npm run migrate -- status     # 列出 pending
npm run migrate -- up         # 建全表 + 写 _raricy_migrations
npm run migrate -- verify
ls -lh instance/database/db.db

BOOTSTRAP_PASSWORD='至少8位' npx tsx scripts/bootstrap-owner.mts   # 幂等
sqlite3 instance/database/db.db "select username, role from users;"
```

永远不要用 `prisma migrate deploy` / `dev` / `db push`：本项目用自己维护的
`_raricy_migrations`，Prisma 不认识它，会试图重放 `0_init` 然后冲突。

### 2.7 构建

见第 3 节（这是本机唯一出过两次事故的步骤）。

### 2.8 systemd

```bash
# [root]
cat > /etc/systemd/system/gaosan.service <<'EOF'
[Unit]
Description=gaosan.raricy.com (Next.js)
After=network.target

[Service]
Type=simple
User=gaosan
Group=gaosan
WorkingDirectory=/srv/gaosan
Environment=NODE_ENV=production
Environment=TZ=Asia/Shanghai
ExecStart=/usr/bin/node /srv/gaosan/scripts/start.mjs start
KillMode=control-group
TimeoutStopSec=10
Restart=always
RestartSec=3
StartLimitBurst=5
StartLimitIntervalSec=60
StandardOutput=journal
StandardError=journal
SyslogIdentifier=gaosan
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=/srv/gaosan/instance

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload && systemctl enable --now gaosan
systemctl status gaosan --no-pager
journalctl -u gaosan -n 50 --no-pager
```

`npm start` 会同时拉起主站与 `services/realtime/`，后者缺失时启动器直接报
`缺少实时服务构建，请先运行 npm run build`。

启动日志里这三行是**预期的**（对应 2.4 的 `MARKET_*=0`）：

```
[market-poller] MARKET_POLL_MS=0，行情轮询已关闭。
[market-stream] MARKET_STREAM_SILENCE_MS=0，行情流已关闭。
[market-liquidator] MARKET_LIQUIDATE_MS=0，强平引擎已关闭（杠杆开仓同时关闭）。
```

### 2.9 nginx 与 TLS

```bash
# [root]
cat > /etc/nginx/sites-available/gaosan.conf <<'EOF'
server {
    listen 80;
    server_name gaosan.raricy.com;
    client_max_body_size 12m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host              $http_host;
        proxy_set_header X-Forwarded-Host  $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header CF-Connecting-IP  "";
    }
}
EOF

ln -sf /etc/nginx/sites-available/gaosan.conf /etc/nginx/sites-enabled/gaosan.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

certbot --nginx -d gaosan.raricy.com --redirect -n --agree-tos -m 你的邮箱
```

| 缺哪个头 | 症状 |
| --- | --- |
| `Host` / `X-Forwarded-Host` | 所有 POST 403「跨源请求被拒绝 (CSRF)」 |
| `X-Forwarded-Proto` | 登录接口 200 但刷新仍未登录（cookie 被浏览器丢弃） |
| `client_max_body_size` | 传图 413 |

证书签发成功、`curl https` 返回 200 后，`.env.production` 的 `COOKIE_SECURE`
**保持留空**（不要写 `false`）—— 留空才会按透传协议自动加 `Secure`。

## 3. 构建：本机唯一的事故点

`npm run build` = 校验 PWA 图标 → `prisma generate` → 复制转换器资产 →
`next build`（V8 堆上限 1280MB）→ 编译实时服务。产物是 `.next/` 与
`services/realtime/dist/`。

### 3.1 三条铁律

1. **不要 `sudo`**：`.next` 会变成 root 属主，之后 Next 写不了 `.next/cache`，图片优化 500。
2. **不要在前台、也不要只靠 tmux 跑**：SSH 一断构建就死，且日志随之消失。
3. **不要因为「十几分钟没输出」就杀它**：`Linting and checking validity of types`
   阶段完全不打印，这是正常的。正常总耗时 **20–40 分钟**。

### 3.2 受控后台构建（推荐）

```bash
# [root]
rm -rf /srv/gaosan/.next

systemd-run --unit=gaosan-build --collect \
  --uid=gaosan --gid=gaosan --working-directory=/srv/gaosan \
  -p CPUQuota=160% \
  /bin/bash -lc 'BUILD_MAX_OLD_SPACE_MB=1280 npm run build 2>&1 | tee /tmp/build.log'
```

| 手段 | 解决什么 |
| --- | --- |
| `CPUQuota=160%` | 最多占 1.6 核，留 0.4 核给 SSH / VNC，不会「敲不进命令」 |
| 独立 systemd 单元 | SSH 断开不影响构建，可 `systemctl status gaosan-build` 查 |
| `tee /tmp/build.log` | 输出落盘，事后可查（排障的第一现场） |

### 3.3 判读与对策

| 结局 | 依据 | 下一步 |
| --- | --- | --- |
| 成功 | `✓ Compiled successfully` + 页面清单 + `[build] 完成` | 进 2.8 或 `systemctl restart gaosan` |
| 内存不足 | `JavaScript heap out of memory` / `Killed` | 升配到 2 核 4G，再 `BUILD_MAX_OLD_SPACE_MB=1536` |
| 其他报错 | 具体错误行 | 把 `/tmp/build.log` 末尾 40 行贴出来 |
| 真卡死 | 进程在、`.next` 半小时不涨、CPU ≈ 0 | `systemctl stop gaosan-build` 后重新构建 |

判断「在动」还是「真卡」：

```bash
watch -n 30 'pgrep -af "next build" | head -2; du -sh /srv/gaosan/.next; tail -2 /tmp/build.log'
```

### 3.4 关于「连不上机器」

本机曾两次把「SSH 无响应」误判为整机僵死。判据应是日志而不是感觉：

```bash
journalctl --list-boots | tail -3
journalctl -b -1 --no-pager | tail -60
journalctl -b -1 -k | grep -iE 'out of memory|hung task|blocked for more than|I/O error'
sar -u -f /var/log/sysstat/sa$(date +%d) -s 14:00:00 -e 14:15:00    # sysstat 已在跑
```

若上一次启动的日志里，定时任务（`sysstat-collect` 每 10 分钟一次）仍准点触发，
说明系统一直是活的 —— 问题在访问链路（客户端网络、SSH 密码、VNC 会话超时），
不在服务器。紧急入口是阿里云控制台的 **VNC**（带外通道，不依赖 sshd）。

## 4. 站长、邀请码与验收

```bash
# [gaosan]
npm run cli -- invite generate -n 5 -r core        # 核心用户
npm run cli -- invite generate -n 3 -r volunteer   # 志愿者（额外能审知识库）
npm run cli -- invite list
npm run cli -- user reset-password 羽众            # 忘记密码时
```

**注册必须填有效邀请码**，没有码谁也用不了；生成命令要求库里已有站长（2.6）。

上线自检：

```bash
# [gaosan]
npm run diagnose -- --url https://gaosan.raricy.com
```

| 段 | 期望 |
| --- | --- |
| 0 运行时、1 环境变量、2 数据库文件、3 时间戳、5 中文字体、7 线上活体 | 必须全绿 |
| 4 回调签名密钥 | 库里没有密文时只会给「无法验证」的警告，本站无此功能，忽略 |
| 6 练手盘行情源 | 与本站无关，红黄均忽略 |

功能验收（脚本测不到）：登录 → 退出 → 用邀请码注册 → 发一条纯文字提问 →
发一条带图提问 → 两个账号互发私聊 → `/kb` 投稿并用志愿者账号审核 → `/docs` 打开站点文档。

## 5. 日常发版

| 步 | 身份 | 命令 |
| --- | --- | --- |
| ① 提交 | Windows | `git add <具体路径>` → `git commit` |
| ② 推服务器 | Windows | `git push server main` |
| ③ 同步 GitHub（可选） | Windows | `git push origin main` |
| ④ 拉代码 | gaosan | `cd /srv/gaosan && git pull` |
| ⑤ 依赖变了才装 | gaosan | `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --include=dev` + `npx prisma generate` |
| ⑥ 迁移 | gaosan | `npm run migrate -- status` → `up` → `verify` |
| ⑦ 构建 | root | 3.2 的 `systemd-run` |
| ⑧ 重启 | root | `systemctl restart gaosan` |
| ⑨ 看日志 | root | `journalctl -u gaosan -f` |

⑤ 的判据：`git pull` 输出里有没有 `package-lock.json`。没有就别装。

含 `DROP COLUMN` 或数据变换的迁移必须停服执行，顺序是 **停服 → 备份 → `migrate up` → 换代码 → 起服务**，
理由见 `docs/deploy.md` §4「含数据变换的迁移」。

## 6. 备份

```bash
# [root]
mkdir -p /backup
sqlite3 /srv/gaosan/instance/database/db.db ".backup '/backup/db-$(date +%F).db'"
tar czf /backup/assets-$(date +%F).tar.gz /srv/gaosan/instance/{avatars,images,audio,stories,stickers}
install -m 600 /srv/gaosan/.env.production /backup/env-$(date +%F)

sqlite3 /backup/db-$(date +%F).db "select count(*) from users;"   # 备份要验
```

- 库用 `.backup`，**不要 `cp`**：WAL 模式下 `cp` 会漏掉 `-wal` 里未检查点的写入。
- `.env.production` 单独存：里面的 `SECRET_KEY` 丢了，所有人要重新登录。
- 别把备份长期放同一块盘，定期同步到 OSS 或打快照。

## 7. 故障速查

| 症状 | 真因 | 修法 |
| --- | --- | --- |
| `attempt to write a readonly database` | 库或所属目录属主是 root | `chown -R gaosan:gaosan /srv/gaosan/instance` |
| `detected dubious ownership` | 仓库属主与当前用户不一致 | `chown` 统一 + `safe.directory <路径>` |
| `DATABASE_URL 未设置`（`.env.production` 里明明有） | 运维脚本只读 `.env` | `ln -sfn .env.production .env` |
| `Need to install … prisma@8.x` | 不在项目目录，`npx` 去公网下了最新版 | `cd /srv/gaosan`，不要按 y |
| `curl 28 … github.com` | 本机连不上 GitHub | 用 `git push server main` |
| `ssh: connect … port 22: Connection timed out` | IP/端口写错 | 核对 `~/.ssh/known_hosts` |
| `Could not read from remote repository` | git 的固定尾巴，无信息量 | 往上找第一行 `fatal` |
| 所有 POST 403（CSRF） | nginx 没传 `Host`，或 `ALLOWED_ORIGINS` 不含该 host（含端口） | 补 header |
| 登录 200 但刷新未登录 | `COOKIE_SECURE` 或 `X-Forwarded-Proto` | 见 2.9 |
| 传图 413 | nginx 默认 1MB | `client_max_body_size 12m` |
| `EACCES .next/cache`、图片优化 500 | 用 `sudo` 构建过 | `chown -R gaosan:gaosan /srv/gaosan/.next` |
| 构建十几分钟无输出 | 类型检查阶段静默，正常 | 等，别杀（3.3） |
| 构建 `heap out of memory` | 2G 物理内存不足 | 升配到 4G |

## 8. 安全

```bash
# [root]
apt install -y fail2ban && systemctl enable --now fail2ban   # 22 端口长期被扫描爆破
```

- 阿里云**安全组只放 22 / 80 / 443**；3000 与 3033 只监听回环。
- 不要给 `gaosan` 设密码——它只需要本地 `su`，不需要远程登录。
- 首次登录后改掉 `bootstrap-owner` 用的引导密码，并清历史：`history -c`。

## 9. 明确不要做的事

| 不要 | 原因 |
| --- | --- |
| `sudo npm run build` | `.next` 变 root 属主，运行时写不进去 |
| `prisma migrate deploy` / `dev` / `db push` | 与 `_raricy_migrations` 冲突，会重放 `0_init` |
| `cp .env.example .env` | 指向 `dev.db`，会在旁边建空库，站点「看起来全空」 |
| 在服务器跑 `npm test` / `npm run e2e` / `npm run dev` | 2G 内存不够；`dev` 还会覆盖 `.next` 生产产物 |
| 删 `node_modules` 腾空间 | 省 1.2G，但重装要十几分钟且站点停摆；优先清 `.next/cache`、`npm cache clean`、`journalctl --vacuum-size=200M` |
| 构建途中「重启试试」 | 会丢掉日志，排障第一现场就没了 |
| 在 `/srv/gaosan` 里用 root 跑 git/npm | 属主再次错乱，回到第 1 节 |

## 10. 相关文档

- `docs/deploy.md` —— 通用部署机制：`.env` 变量详解、迁移矩阵、systemd/nginx 原理、备份与排障
- `docs/cli.md` —— 运维 CLI（角色、用户、邀请码、内容检索与恢复）
- `docs/known-red.md` —— 测试与构建排障口径
- `docs/realtime.md` —— 与主站共同启停的实时服务
