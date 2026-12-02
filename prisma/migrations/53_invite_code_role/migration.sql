-- 53_invite_code_role —— 邀请码分档：一种码兑 core，另一种兑 volunteer。
--
-- 【为什么是加一列而不是两张表】码的形状、核销方式、撤销规则完全相同，差别只有
-- 「兑出来的档位」一个字段。拆两张表等于把「一码兑一号」的并发约束写两遍。
--
-- 【默认 core】迁移前的存量码都是「填了即升 core」，加列时按默认值补齐即可 ——
-- 不给存量码改变语义（否则已经发出去的码会突然变成能造志愿者）。
--
-- 【值只有两档】白名单在 src/lib/invite-code.ts 的 INVITE_ROLES，读侧一律过
-- normalizeInviteRole()。**不建 CHECK 约束**：加档是代码 + 迁移的事，而手改库
-- 写成 'owner' 时读侧回落成 core 就够了 —— CHECK 会让那种手改直接写不进去，
-- 反而在排障时更难办。
--
-- 【形态必须与 prisma db push 生成的一致】NOT NULL 带默认值，SQLite 的
-- ALTER TABLE ADD COLUMN 允许（无默认值的 NOT NULL 会直接被拒）。

ALTER TABLE "invite_codes" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'core';
