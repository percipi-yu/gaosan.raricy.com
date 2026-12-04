// ─────────────────────────────────────────────────────────────────────────────
// middleware.test.ts —— 中间件的两件事：CSRF 同源校验 + 协议闸（练手盘 / 玩具区）
//
// Round4 合并：原 middleware-csrf.test.ts 与 middleware-https.test.ts。两文件都是
// 同一个 `middleware()` 的接线测试，各带一份等价的 NextRequest 构造器与环境还原；
// 合并后共用一份 req()/isNext/isBlocked 与 beforeEach，判据本身仍在 https-guard.test.ts。
//
// 【CSRF 回归】2026-07-16 线上事故：反代（nginx）未透传原始 Host 时，中间件只看 `Host`，
// 拿到上游地址 127.0.0.1:3000，与浏览器 Origin 必然不符 → 正常登录请求被判跨源 403。
// 修复：对外 Host 判定改为 ALLOWED_ORIGINS → X-Forwarded-Host → Host。两侧边界都要守：
// 既不误杀正常请求，也不放过真跨站。
//
// 【协议闸回归】明文 http 下页面 308 / 接口 403；回环 Host 放行是 dev 与全部 e2e 的命门；
// 拿不到对外 Host 时宁 403 也不拼 308（308 会被浏览器永久缓存）。
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';

const ORIGINAL_ALLOWED = process.env.ALLOWED_ORIGINS;

/** 统一的请求构造器（两个域共用）：默认 POST + 协议闸路径；需要什么就传什么。 */
function req(opts: {
  method?: string;
  path?: string;
  host?: string;
  origin?: string;
  referer?: string;
  xForwardedHost?: string;
  xForwardedProto?: string;
}) {
  const headers = new Headers();
  if (opts.host) headers.set('host', opts.host);
  if (opts.origin) headers.set('origin', opts.origin);
  if (opts.referer) headers.set('referer', opts.referer);
  if (opts.xForwardedHost) headers.set('x-forwarded-host', opts.xForwardedHost);
  if (opts.xForwardedProto) headers.set('x-forwarded-proto', opts.xForwardedProto);
  return new NextRequest(`http://localhost${opts.path ?? '/api/blogs'}`, {
    method: opts.method ?? 'POST',
    headers,
  });
}

/** 中间件放行（NextResponse.next() / 安全方法早退）——Next 用这个头标记「交给下一页」。 */
function isNext(res: Response) {
  return res.headers.get('x-middleware-next') === '1';
}

/** 中间件拦截时返回 403 JSON。 */
function isBlocked(res: Response) {
  return res.status === 403;
}

beforeEach(() => {
  delete process.env.ALLOWED_ORIGINS;
});
afterEach(() => {
  if (ORIGINAL_ALLOWED === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = ORIGINAL_ALLOWED;
});

// ── 退役闸优先于协议闸（鱼干 / 玩具区已 410，不再走 https 跳转）──
describe('退役页面：410 先于 https 闸', () => {
  it('退役页面一律 410，不再 308 跳 https', () => {
    for (const path of [
      '/fish/trade',
      '/fish/trade/stats',
      '/game',
      '/game/atamas',
      '/game/collections/test',
      '/game/collections/test/craft',
      '/game/quandi',
      '/game/quandi/play',
    ]) {
      const res = middleware(
        req({
          path,
          method: 'GET',
          xForwardedProto: 'http',
          xForwardedHost: 'example.com',
          host: '127.0.0.1:3000',
        })
      );
      expect(res.status, path).toBe(410);
      expect(res.headers.get('location'), path).toBeNull();
    }
  });

  it('退役页面带查询串也还是 410（不会被 https 闸吃掉查询串再跳走）', () => {
    const res = middleware(
      req({ path: '/fish/trade?a=1&b=2', method: 'GET', xForwardedProto: 'http', xForwardedHost: 'example.com' })
    );
    expect(res.status).toBe(410);
    expect(res.headers.get('location')).toBeNull();
  });
});

describe('退役接口：410 JSON 先于 https 闸', () => {
  for (const [name, path, method] of [
    ['quote', '/api/fish/trade/quote', 'GET'],
    ['buy', '/api/fish/trade/buy', 'POST'],
    ['sell', '/api/fish/trade/sell', 'POST'],
    ['candles', '/api/fish/trade/candles', 'GET'],
    ['wand launch', '/api/game/wand/launch', 'POST'],
    ['wand2 launch', '/api/game/wand2/launch', 'POST'],
    ['quandi launch', '/api/game/quandi/launch', 'POST'],
    ['public-space launch', '/api/game/public-space/launch', 'POST'],
    ['feed', '/api/blogs/x/feed', 'POST'],
    ['feeders', '/api/blogs/x/feeders', 'GET'],
  ] as const) {
    it(`${name} → 410 JSON`, async () => {
      const res = middleware(
        req({ path, method, xForwardedProto: 'http', xForwardedHost: 'example.com' })
      );
      expect(res.status).toBe(410);
      expect(res.headers.get('location')).toBeNull();
      const body = await res.json();
      expect(body.code).toBe(410);
    });
  }
});

describe('★ 放行的那几路（本地开发与 e2e 全靠这里活着）', () => {
  it('★ 明文 + 回环 Host → 非退役路径照常交给下一页', () => {
    // 退役闸只认自己的路径；其它页面/接口不能被它顺手拦掉。
    for (const path of ['/', '/blog', '/settings']) {
      const res = middleware(req({ path, method: 'GET', xForwardedProto: 'http', host: 'localhost:3000' }));
      expect(isNext(res), path).toBe(true);
    }
  });

  it('接口在本机也放行（后面还有 core 档位等各自的判定）', () => {
    const res = middleware(
      req({ path: '/api/blogs', method: 'GET', xForwardedProto: 'http', host: '127.0.0.1:3100' })
    );
    expect(isNext(res)).toBe(true);
  });
});

describe('边界：退役闸只管它那几条路径', () => {
  it('前缀不误伤：/games、/gameplay 不在退役清单里', () => {
    for (const path of ['/games', '/gameplay']) {
      const res = middleware(req({ path, xForwardedProto: 'http', xForwardedHost: 'example.com' }));
      expect(isNext(res), path).toBe(true);
    }
  });

  it('/fish/* 的整段都退役（含 /fish/trades、/fish/market）', () => {
    for (const path of ['/fish/trades', '/fish/market', '/fish']) {
      const res = middleware(req({ path, method: 'GET', xForwardedProto: 'http', xForwardedHost: 'example.com' }));
      expect(res.status, path).toBe(410);
    }
  });

  it('回归：其它路径的写请求仍走 CSRF 分支（加了一道闸不能把原来那道挤没）', async () => {
    // 带 XFP=http 但打的是 /api/auth/login —— 闸不该认它，应照旧落到 CSRF 判定上。
    const res = middleware(
      req({
        path: '/api/auth/login',
        method: 'POST',
        xForwardedProto: 'http',
        host: 'zk.raricy.com',
        origin: 'https://evil.example',
      })
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(String(body.message)).toContain('CSRF');
  });

  it('回归：安全方法早退对非闸路径仍然生效（GET 不会被 CSRF 拦）', () => {
    const res = middleware(
      req({ method: 'GET', path: '/api/blogs', origin: 'https://evil.example', xForwardedProto: 'http' })
    );
    expect(isNext(res)).toBe(true);
  });
});

// ── CSRF 同源校验（原 middleware-csrf.test.ts，Round4 合并）──
describe('安全方法不校验（GET/HEAD/OPTIONS）', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    it(`${method} 即使 Origin 是恶意域也放行（读请求无副作用）`, () => {
      const res = middleware(
        req({ method, host: '127.0.0.1:3000', origin: 'https://evil.example' })
      );
      expect(isBlocked(res)).toBe(false);
    });
  }
});

describe('回归：反代场景（nginx 未透传 Host，只有 X-Forwarded-Host）', () => {
  it('✅ 正常请求必须放行 —— 这是 2026-07-16 事故的核心用例', () => {
    const res = middleware(
      req({
        host: '127.0.0.1:3000', // nginx 转发后 Next 看到的是上游地址
        origin: 'https://zk.raricy.com', // 浏览器带的真实 Origin
        xForwardedHost: 'zk.raricy.com', // nginx 透传的对外 Host
      })
    );
    expect(isBlocked(res), '反代下的正常写请求被误判为 CSRF（线上事故重现）').toBe(false);
  });

  it('❌ 真跨站攻击仍须拦截（修 bug 不能把防护修没）', () => {
    const res = middleware(
      req({
        host: '127.0.0.1:3000',
        origin: 'https://evil.example', // 攻击者的域
        xForwardedHost: 'zk.raricy.com',
      })
    );
    expect(isBlocked(res)).toBe(true);
  });

  it('X-Forwarded-Host 为 "a.com, b.com" 时取第一个', () => {
    const res = middleware(
      req({
        host: '127.0.0.1:3000',
        origin: 'https://first.example',
        xForwardedHost: 'first.example, second.example',
      })
    );
    expect(isBlocked(res)).toBe(false);
  });
});

describe('ALLOWED_ORIGINS 显式配置（反代配置不确定时的兜底）', () => {
  it('只配 ALLOWED_ORIGINS、无 X-Forwarded-Host 时放行', () => {
    process.env.ALLOWED_ORIGINS = 'zk.raricy.com';
    const res = middleware(
      req({ host: '127.0.0.1:3000', origin: 'https://zk.raricy.com' })
    );
    expect(isBlocked(res)).toBe(false);
  });

  it('配了 ALLOWED_ORIGINS 但 Origin 是恶意域 → 仍拦截', () => {
    process.env.ALLOWED_ORIGINS = 'zk.raricy.com';
    const res = middleware(
      req({ host: '127.0.0.1:3000', origin: 'https://evil.example' })
    );
    expect(isBlocked(res)).toBe(true);
  });

  it('接受 "https://x.com" 与 "x.com" 两种写法', () => {
    for (const cfg of ['https://zk.raricy.com', 'zk.raricy.com']) {
      process.env.ALLOWED_ORIGINS = cfg;
      const res = middleware(
        req({ host: '127.0.0.1:3000', origin: 'https://zk.raricy.com' })
      );
      expect(isBlocked(res), `配置写法: ${cfg}`).toBe(false);
    }
  });

  it('支持逗号分隔的多来源', () => {
    process.env.ALLOWED_ORIGINS = 'a.example, https://b.example';
    for (const o of ['https://a.example', 'https://b.example']) {
      expect(isBlocked(middleware(req({ host: 'up:3000', origin: o }))), o).toBe(false);
    }
    expect(isBlocked(middleware(req({ host: 'up:3000', origin: 'https://c.example' })))).toBe(true);
  });
});

describe('直连场景（无反代）', () => {
  it('Origin 与 Host 相符 → 放行', () => {
    const res = middleware(
      req({ host: 'zk.raricy.com', origin: 'https://zk.raricy.com' })
    );
    expect(isBlocked(res)).toBe(false);
  });

  it('Origin 与 Host 不符 → 拦截', () => {
    const res = middleware(
      req({ host: 'zk.raricy.com', origin: 'https://evil.example' })
    );
    expect(isBlocked(res)).toBe(true);
  });
});

describe('Referer 兜底与缺失处理', () => {
  it('无 Origin 时用 Referer 判定：同源放行', () => {
    const res = middleware(
      req({ host: 'zk.raricy.com', referer: 'https://zk.raricy.com/blog' })
    );
    expect(isBlocked(res)).toBe(false);
  });

  it('无 Origin 时用 Referer 判定：跨源拦截', () => {
    const res = middleware(
      req({ host: 'zk.raricy.com', referer: 'https://evil.example/attack' })
    );
    expect(isBlocked(res)).toBe(true);
  });

  it('Origin 与 Referer 都缺失 → 保守放行（部分原生客户端不带，靠 SameSite 兜底）', () => {
    const res = middleware(req({ host: 'zk.raricy.com' }));
    expect(isBlocked(res)).toBe(false);
  });

  it('Origin 优先于 Referer（Origin 恶意即拦，哪怕 Referer 同源）', () => {
    const res = middleware(
      req({
        host: 'zk.raricy.com',
        origin: 'https://evil.example',
        referer: 'https://zk.raricy.com/blog',
      })
    );
    expect(isBlocked(res)).toBe(true);
  });

  it('畸形 Origin 不导致崩溃', () => {
    const res = middleware(req({ host: 'zk.raricy.com', origin: 'not-a-url' }));
    expect(res.status).toBeLessThan(500);
  });
});

describe('拦截响应的形态', () => {
  it('返回 JSON（不是 HTML），含 code/message', async () => {
    const res = middleware(
      req({ host: 'zk.raricy.com', origin: 'https://evil.example' })
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe(403);
    expect(String(body.message)).toContain('CSRF');
  });
});

describe('端口差异视为不同源', () => {
  it('同域不同端口 → 拦截（host 含端口）', () => {
    const res = middleware(
      req({ host: 'zk.raricy.com:3000', origin: 'https://zk.raricy.com:4000' })
    );
    expect(isBlocked(res)).toBe(true);
  });
});
