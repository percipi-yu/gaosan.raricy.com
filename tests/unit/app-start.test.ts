import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { appEnvironment } from '../../scripts/app-env.mjs';
import { runAppProcesses } from '../../scripts/app-processes.mjs';

const cleanups: (() => unknown | Promise<unknown>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  vi.unstubAllEnvs();
});

describe('主站启动的环境配置', () => {
  it('按启动模式叠加 NODE_ENV，其余变量原样继承，且不修改源对象', () => {
    const source = { SITE_URL: 'https://example.com/', SECRET_KEY: 'session-secret', DATABASE_URL: 'file:private.db' };
    const env = appEnvironment(source, { development: true });
    expect(env).toMatchObject({ ...source, NODE_ENV: 'development' });
    expect(appEnvironment(source, { development: false }).NODE_ENV).toBe('production');
    expect(source).not.toHaveProperty('NODE_ENV');
  });
});

async function runningPair(grandchild = false) {
  // 从本文件位置推路径，不依赖 runner 的 cwd（IDE 单文件运行 / 子目录 shell）。
  const dir = mkdtempSync(path.resolve(import.meta.dirname, '../.tmp/app-start-'));
  const signals = new EventEmitter();
  const files = [path.join(dir, 'first.json'), path.join(dir, 'second.json')];
  const fixture = path.resolve(import.meta.dirname, '../fixtures/app-child.mjs');
  const done = runAppProcesses(files.map((file, index) => ({
    name: `fixture-${index}`, args: [fixture],
    env: { ...process.env, APP_TEST_READY: file, APP_TEST_GRANDCHILD: grandchild && index === 0 ? '1' : '0' },
  })), { signals, graceMs: 1000 });
  cleanups.push(async () => { signals.emit('SIGTERM'); await done; rmSync(dir, { recursive: true, force: true }); });
  const read = (file: string): { port: number; pid: number } => JSON.parse(readFileSync(file, 'utf8'));
  for (const file of [...files, ...(grandchild ? [`${files[0]}.child`] : [])]) {
    await vi.waitFor(() => expect(read(file).port).toBeGreaterThan(0), { timeout: 5000 });
  }
  return { signals, done, peers: [...files, ...(grandchild ? [`${files[0]}.child`] : [])].map(read) };
}

describe('共同启动的进程生命周期', () => {
  it('停止统一入口会回收两个服务以及开发孙进程，释放全部端口', async () => {
    const { signals, done, peers } = await runningPair(true);
    for (const peer of peers) expect((await fetch(`http://127.0.0.1:${peer.port}`)).status).toBe(200);
    signals.emit('SIGTERM');
    expect(await done).toBe(0);
    for (const peer of peers) await expect(fetch(`http://127.0.0.1:${peer.port}`)).rejects.toThrow();
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  }, 10000);

  it('一个服务崩溃时停止另一个，以失败状态交给外层统一重启', async () => {
    const { done, peers } = await runningPair();
    await fetch(`http://127.0.0.1:${peers[0].port}/exit`);
    expect(await done).toBe(17);
    await expect(fetch(`http://127.0.0.1:${peers[1].port}`)).rejects.toThrow();
  }, 10000);
});
