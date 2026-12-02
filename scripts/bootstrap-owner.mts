// ─────────────────────────────────────────────────────────────────────────────
// bootstrap-owner.mts —— 在**空库**里建出第一个站长账号
//
// 【为什么需要它】`npm run cli -- user create` 要求审计主体是一个**真实站长**
// （admin_action_logs.admin_id 是指向 users.id 的外键，不能用伪造 ID；见
// scripts/cli/actor.ts 的头部）。而全新库里没有任何站长 ⇒ 那条命令直接拒绝执行，
// 于是「先有站长才能建站长」成了死循环。本脚本直接调注册内核 createUserAccount，
// 绕开「需要 actor」那一层。
//
// 【用法】
//   $env:BOOTSTRAP_PASSWORD = "至少8位"
//   npx tsx scripts/bootstrap-owner.mts
// 可选：BOOTSTRAP_USERNAME（默认「羽众」）、BOOTSTRAP_EMAIL（默认站长邮箱）。
//
// 幂等：库里已有站长时直接跳过并以 0 退出，可以放心重复执行。
//
// ⚠️ 只用于本地开发与首次部署引导。日常建号请用 `npm run cli -- user create`。
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';

// 环境变量必须在**导入 db 之前**就位：src/lib/db.ts 在模块求值时就读 DATABASE_URL，
// 所以下面用动态 import，不能写成顶层的静态 import。
if (!process.env.DATABASE_URL && fs.existsSync('.env')) {
  process.loadEnvFile('.env');
}
if (!process.env.DATABASE_URL) {
  console.error('缺少 DATABASE_URL：请在仓库根目录建 .env（cp .env.example .env），或临时设置该变量。');
  process.exit(1);
}

const { createUserAccount } = await import('../src/lib/account-service');
const { prisma } = await import('../src/lib/db');

const username = process.env.BOOTSTRAP_USERNAME ?? '羽众';
const email = process.env.BOOTSTRAP_EMAIL ?? 'wangyaozheng0917@gmail.com';
const password = process.env.BOOTSTRAP_PASSWORD ?? '';

// 「已有站长」先判：这样重复执行不需要再传密码，脚本恒等地什么都不做。
const existing = await prisma.user.findFirst({
  where: { role: 'owner' },
  select: { username: true },
});
if (existing) {
  console.log(`库里已有站长：${existing.username}，跳过。`);
  await prisma.$disconnect();
  process.exit(0);
}

if (!password || password.length < 8) {
  console.error('需要 BOOTSTRAP_PASSWORD（至少 8 位）');
  process.exit(1);
}

const res = await createUserAccount({
  username,
  email,
  password,
  role: 'owner',
  remoteRequiredLabel: '引导建号',
});

if (!res.ok) {
  console.error('建号失败：', res);
  await prisma.$disconnect();
  process.exit(1);
}

console.log(`✓ 已创建站长：${res.username}（${res.id}）`);
await prisma.$disconnect();
