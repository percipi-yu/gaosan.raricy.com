import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getCurrentUser, isCoreUser } from '@/lib/auth';
import { getPublicProfile } from '@/lib/user-service';
import { listPublicQuestionsByAuthor } from '@/lib/profile-questions';
import { ymd } from '@/lib/format';
import Avatar from '@/app/components/Avatar';

// 个人主页 —— 一张朴素、匿名可达的对外名片。
//
// 【它是什么】头像 + 用户名 + 角色徽章（按查看者档位）+ 简介 + 注册时间，下面接一段
// 「公开提问」列表（只列 public 档，见 profile-questions.ts）。没有编辑态、没有拖拽、
// 没有底色定制、没有头像框与画报 —— 这些装饰能力已整体移除。
//
// 【为什么匿名可达】主页链接会被贴到站外，落地时第一眼必须知道这是谁。
// 【noindex】主页是可被传播的个人名片，不进索引；这同时保护 link 档提问不被
// 搜索引擎把题录带走（link 的语义是「可读、不列举、不索引」）。
export const dynamic = 'force-dynamic';

const ROLE_LABEL: Record<string, string> = {
  user: '用户',
  core: '核心用户',
  volunteer: '志愿者',
  admin: '管理员',
  owner: '站长',
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // 只取用户名，别为了一份 metadata 把整页数据拉一遍。
  const profile = await getPublicProfile(id, null);
  return {
    title: profile ? `${profile.username} 的主页` : '个人主页',
    robots: { index: false, follow: false },
  };
}

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // 本页匿名可达；profile 里哪些字段给游客由 getPublicProfile 决定（role 对游客是 null）。
  const currentUser = await getCurrentUser();
  const profile = await getPublicProfile(
    id,
    currentUser
      ? { id: currentUser.id, isCore: isCoreUser(currentUser), role: currentUser.role ?? undefined }
      : null
  );
  if (!profile) notFound();

  const isOwnProfile = currentUser?.id === profile.id;
  // 只列公开档；查询失败时返回空数组（空态兜住，页面不 500）。
  const questions = await listPublicQuestionsByAuthor(profile.id);

  return (
    <div className="profile-page container">
      <section className="profile-hero">
        <Avatar userId={profile.id} alt={profile.username} className="profile-hero__avatar" />
        <div className="profile-hero__info">
          <div className="profile-hero__name-row">
            <h1 className="profile-hero__username">{profile.username}</h1>
            {profile.role && (
              <span className={`profile-hero__role-badge profile-hero__role-badge--${profile.role}`}>
                {ROLE_LABEL[profile.role] ?? profile.role}
              </span>
            )}
          </div>
          <p className={`profile-hero__bio${!profile.bio ? ' profile-hero__bio--empty' : ''}`}>
            {profile.bio || '这个人还没有写简介…'}
          </p>
          <div className="profile-hero__meta">
            {profile.createdAt && (
              <span>
                <span className="icon icon-person" aria-hidden="true" />
                注册于 <span className="numeric">{ymd(new Date(profile.createdAt))}</span>
              </span>
            )}
          </div>
        </div>

        {isOwnProfile && (
          <div className="profile-hero__actions">
            <Link href="/settings" className="profile-actions__btn">
              <span className="icon icon-gear" aria-hidden="true" />
              账号设置
            </Link>
          </div>
        )}
      </section>

      <section className="profile-questions" aria-labelledby="profile-questions-heading">
        <h2 className="profile-questions__title" id="profile-questions-heading">
          公开提问
        </h2>
        {questions.length === 0 ? (
          <p className="profile-questions__empty">
            {isOwnProfile ? '你还没有公开的提问。' : 'TA 还没有公开的提问。'}
          </p>
        ) : (
          <ul className="profile-questions__list">
            {questions.map((q) => (
              <li className="profile-questions__item" key={q.id}>
                <Link className="profile-questions__link" href={`/blog/${q.id}`}>
                  <span className="profile-questions__q-title">{q.title}</span>
                  <span className="profile-questions__meta">
                    {q.category && <span className="profile-questions__cat">{q.category.name}</span>}
                    {q.createdAt && (
                      <span className="numeric profile-questions__date">
                        {ymd(new Date(q.createdAt))}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
