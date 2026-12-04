// 全局测试环境：每个 vitest 进程用**独立**的临时 SQLite，
// 由 tests/helpers/db.ts 在首次 import 时按 prisma schema 建表。
//
// 关键 1：DATABASE_URL 必须在任何 `@/lib/db` 被 import 之前设置好，
//        否则 PrismaClient 会连到 .env 里的真实库 —— 测试绝不能碰真实数据。
//
// 关键 2：库文件名带 pid + 随机串。此前用固定的 test.db，多个 vitest 进程
//        （比如同时开几个终端跑、或 CI 并行分片）会同时读写并互相 rmSync 重建，
//        表现为随机的 "no such table" / "readonly database" / 唯一约束冲突 ——
//        看起来像被测代码不稳，实为测试基建自伤。

import path from 'node:path';
import fs from 'node:fs';
const TMP_DIR = path.resolve(import.meta.dirname, '.tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });

// 每进程独立：pid 防同机并发，随机串防 pid 复用
const TAG = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
const TEST_DB = path.join(TMP_DIR, `test-${TAG}.db`);

process.env.DATABASE_URL = `file:${TEST_DB}`;

// 限频快照同理，必须在任何 @/lib/rate-limit 被 import 之前改指。
// 它的默认落点是 instance/rate-limit-snapshot.json —— 那是**生产运行时状态**
// （重启不重置窗口，见该文件头部）。不重定向的话，任何触发清扫落盘的用例都会把它
// 覆盖成测试桶（实测：rate-limit.test.ts 里走真实 Date.now() 的那条会让 10 分钟节拍
// 立即满足 → flushSnapshot() 写默认路径）。playwright 侧早有同样做法，见
// playwright.config.ts 的 RATE_LIMIT_SNAPSHOT_PATH；vitest 侧此前漏了。
//
// 文件名必须**按进程唯一**（同 TEST_DB 的 pid + 随机串）：固定名会让同机并行的两个
// vitest 进程互相覆盖快照、退出后还留一个谁也不删的残留文件（R3-720）。
const RATE_LIMIT_SNAPSHOT = path.join(TMP_DIR, `rate-limit-snapshot-${TAG}.json`);
// 硬校验：测试快照必须写 tests/.tmp 下的自己的文件，绝不能落到生产默认落点。
// 配置改错时要当场炸，而不是静默污染 instance/ 下的运行时状态 —— 与 db.ts
// 「拒绝在非测试库上运行」同一条纪律。
const PROD_SNAPSHOT = path.resolve(process.cwd(), 'instance', 'rate-limit-snapshot.json');
if (
  RATE_LIMIT_SNAPSHOT === PROD_SNAPSHOT ||
  !RATE_LIMIT_SNAPSHOT.replace(/\\/g, '/').includes('/tests/.tmp/')
) {
  throw new Error(`拒绝使用测试目录以外的限频快照路径：${RATE_LIMIT_SNAPSHOT}`);
}
process.env.RATE_LIMIT_SNAPSHOT_PATH = RATE_LIMIT_SNAPSHOT;

process.env.SECRET_KEY = 'test-secret-key-do-not-use-in-prod';
// NODE_ENV 由 vitest 自动置为 'test'，无需（也不能，@types/node 标了 readonly）在此赋值。

// 鱼干记账已全部在站内（同一个 SQLite 事务），没有需要在这里关掉的远端。
// 这里原先置空 ACCOUNT_SERVICE_INTERNAL_TOKEN / ACCOUNT_SYSTEM_KEY 以强制走
// dev fallback 分支 —— 那两个变量已不再被任何代码读取，用例也就不用再摆姿态。


// 进程退出时清掉自己的库文件与限频快照，避免 .tmp 堆积
process.on('exit', () => {
  for (const file of [
    TEST_DB,
    `${TEST_DB}-wal`,
    `${TEST_DB}-shm`,
    RATE_LIMIT_SNAPSHOT,
  ]) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* 清理失败无所谓 */
    }
  }
});
