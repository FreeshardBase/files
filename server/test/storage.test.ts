import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { homeRoot } from '../src/paths.ts';
import type { ConnectedBackend } from '../src/storage/backend.ts';
import { startTestApp, login, type TestApp } from './support/harness.ts';
import { startFakeProvider, type FakeProvider } from './support/fakeProvider.ts';
import { MemBackend } from './support/memBackend.ts';
import { basic, createAppPassword } from './support/dav.ts';

// #156: the storage overview and per-member quotas. The admin (role from the OIDC claim) sets a member's shard quota;
// every way bytes land in a home (tus creation, PUT, copy, trash restore, transfer and migration items) is refused with
// QUOTA_EXCEEDED before it is accepted. Members see their usage per source and their largest folders.

type S = { cookie: string; csrf: string; id: string };
type Job = { id: string; status: string; done: number; failed: { path: string; code: string }[] };
const ORIGIN = 'https://files.example.com';
const MB = 1_000_000;

const as = (t: TestApp, s: S, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => t.app.inject({
  method: method as 'GET', url,
  headers: { cookie: s.cookie, ...(method === 'GET' ? {} : { origin: ORIGIN, 'x-csrf-token': s.csrf }), ...headers },
  ...(payload !== undefined ? { payload: payload as object } : {}),
});
async function signIn(t: TestApp, user: string): Promise<S> {
  const s = await login(t, user);
  return { ...s, id: (await t.app.inject({ url: '/api/v1/me', headers: { cookie: s.cookie } })).json().id as string };
}
const b64 = (v: string) => Buffer.from(v).toString('base64');
const putBytes = (t: TestApp, s: S, path: string, bytes: Buffer) => as(t, s, 'PUT',
  `/api/v1/sources/home/content?path=${encodeURIComponent(path)}&onCollision=fail`, bytes, { 'content-type': 'application/octet-stream' });
/**
 * A PUT without Content-Length (`transfer-encoding: chunked`), which `inject` cannot send. It writes `bytes` and never
 * ends the body, so it cannot run into the socket the server closes after an early answer (as in sources.test.ts).
 */
async function chunkedPut(t: TestApp, path: string, headers: Record<string, string>, bytes: number) {
  if (!t.app.server.listening) await t.app.listen({ port: 0, host: '127.0.0.1' });
  const req = http.request({ port: (t.app.server.address() as AddressInfo).port, host: '127.0.0.1', method: 'PUT', path,
    headers: { ...headers, 'transfer-encoding': 'chunked' } });
  req.on('error', () => undefined); // handled: the destroy below aborts the unfinished body; the response decides the test
  const answered = once(req, 'response');
  req.write(Buffer.alloc(bytes));
  try {
    const [res] = (await Promise.race([answered,
      new Promise((_, rej) => setTimeout(() => rej(new Error('no answer to the chunked PUT')), 3000))])) as [http.IncomingMessage];
    const body = await new Promise<string>((resolve) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve(b)); });
    return { statusCode: res.statusCode, body };
  } finally { req.destroy(); }
}
// No file at `path` and no upload left behind anywhere in the home.
const leftNothing = (root: string, name: string) => {
  expect(existsSync(join(root, name))).toBe(false);
  expect(readdirSync(root, { recursive: true }).map(String).filter((n) => n.endsWith('.upload'))).toEqual([]);
};
const quotaOf = (t: TestApp, id: string) => t.db.prepare('SELECT quota_bytes FROM users WHERE id = ?').pluck().get(id);
async function settled(t: TestApp, s: S, id: string): Promise<Job> {
  const end = Date.now() + 10_000;
  for (;;) {
    const j = (await as(t, s, 'GET', `/api/v1/transfers/${id}`)).json() as Job;
    if (j.status !== 'running') return j;
    if (Date.now() > end) throw new Error(`job ${id} did not settle`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('quota enforcement (#156)', () => {
  let t: TestApp; let admin: S; let member: S; let cloud: MemBackend; let root: string; let trashId: string;
  const conns = new Map<string, ConnectedBackend[]>();

  beforeAll(async () => {
    t = await startTestApp({}, undefined, undefined, { connections: async (u) => conns.get(u.id) ?? [] });
    admin = await signIn(t, 'testuser');
    member = await signIn(t, 'member');
    cloud = new MemBackend();
    cloud.put('/two.bin', Buffer.alloc(2 * MB, 7)).put('/Album/two.bin', Buffer.alloc(2 * MB, 8));
    conns.set(member.id, [{ id: 'cloud1', backend: cloud }]);
    // 9 MB used: 5 MB of files, a 2 MB file to copy, and a 2 MB file in the trash.
    root = homeRoot(t.config.dataDir, member.id);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'fill.bin'), Buffer.alloc(5 * MB));
    writeFileSync(join(root, 'two.bin'), Buffer.alloc(2 * MB, 1));
    writeFileSync(join(root, 'gone.bin'), Buffer.alloc(2 * MB, 2));
    expect((await as(t, member, 'POST', '/api/v1/sources/home/delete', { paths: ['/gone.bin'] })).statusCode).toBe(204);
    trashId = (await as(t, member, 'GET', '/api/v1/trash')).json().items[0].id as string;
  });
  afterAll(async () => { await t.close(); });
  beforeEach(async () => {
    const r = await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: 10 * MB });
    expect(r.statusCode, r.body).toBe(200);
  });

  it('reports 9 MB used of a 10 MB quota, the trash included', async () => {
    const r = await as(t, member, 'GET', '/api/v1/storage');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().home).toMatchObject({ quota: 10 * MB, usage: { total: 9 * MB, files: 7 * MB, trash: 2 * MB, versions: 0 } });
  });

  it('refuses a 2 MB tus upload at creation', async () => {
    const r = await as(t, member, 'POST', '/api/v1/uploads', undefined, { 'tus-resumable': '1.0.0', 'upload-length': String(2 * MB),
      'upload-metadata': `source ${b64('home')},path ${b64('/tus.bin')}` });
    expect(r.statusCode).toBe(507);
    expect(r.json().code).toBe('QUOTA_EXCEEDED');
    expect(t.db.prepare('SELECT count(*) FROM uploads WHERE user_id = ?').pluck().get(member.id)).toBe(0);
  });

  it('refuses a 2 MB PUT', async () => {
    const r = await putBytes(t, member, '/put.bin', Buffer.alloc(2 * MB));
    expect(r.json().code).toBe('QUOTA_EXCEEDED');
    expect(existsSync(join(root, 'put.bin'))).toBe(false);
  });

  // #256: without a Content-Length nothing is reserved up front; only the streaming limiter holds the write to what is left.
  // 1 MB is left; one byte more is refused.
  it('refuses a chunked PUT (no Content-Length) one byte over the quota and leaves no file', async () => {
    const r = await chunkedPut(t, '/api/v1/sources/home/content?path=%2Fchunked.bin&onCollision=fail',
      { cookie: member.cookie, 'x-csrf-token': member.csrf, origin: ORIGIN, 'content-type': 'application/octet-stream' }, MB + 1);
    expect(r.statusCode, r.body).toBe(507);
    expect(JSON.parse(r.body).code).toBe('QUOTA_EXCEEDED');
    leftNothing(root, 'chunked.bin');
  });

  it('refuses a chunked WebDAV PUT one byte over the quota and leaves no file', async () => {
    const pw = await createAppPassword(t, member);
    const r = await chunkedPut(t, '/dav/chunked-dav.bin', { authorization: basic(pw) }, MB + 1);
    expect(r.statusCode, r.body).toBe(507);
    leftNothing(root, 'chunked-dav.bin');
  });

  it('refuses copying a 2 MB file, and copies it once the quota is removed', async () => {
    const r = await as(t, member, 'POST', '/api/v1/sources/home/copy', { from: '/two.bin', to: '/two copy.bin', onCollision: 'fail' });
    expect(r.statusCode).toBe(507);
    expect(r.json().code).toBe('QUOTA_EXCEEDED');
    expect(existsSync(join(root, 'two copy.bin'))).toBe(false);
    const staging = join(root, '.files', 'tmp');
    expect(existsSync(staging) ? readdirSync(staging) : []).toEqual([]);
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: null })).statusCode).toBe(200);
    expect((await as(t, member, 'POST', '/api/v1/sources/home/copy', { from: '/two.bin', to: '/two copy.bin', onCollision: 'fail' })).statusCode).toBe(201);
    expect((await as(t, member, 'POST', '/api/v1/sources/home/delete', { paths: ['/two copy.bin'] })).statusCode).toBe(204);
    const copied = ((await as(t, member, 'GET', '/api/v1/trash')).json().items as { id: string; name: string }[]).find((i) => i.name === 'two copy.bin')!;
    expect((await as(t, member, 'POST', '/api/v1/trash/delete', { ids: [copied.id] })).statusCode).toBe(204);
  });

  it('refuses restoring a 2 MB file from the trash, and restores it once the quota is removed', async () => {
    const r = await as(t, member, 'POST', '/api/v1/trash/restore', { id: trashId, onCollision: 'fail' });
    expect(r.statusCode).toBe(507);
    expect(r.json().code).toBe('QUOTA_EXCEEDED');
    expect(existsSync(join(root, 'gone.bin'))).toBe(false);
    expect((await as(t, member, 'GET', '/api/v1/trash')).json().items.map((i: { id: string }) => i.id)).toEqual([trashId]);
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: null })).statusCode).toBe(200);
    expect((await as(t, member, 'POST', '/api/v1/trash/restore', { id: trashId, onCollision: 'fail' })).statusCode).toBe(200);
    expect((await as(t, member, 'POST', '/api/v1/sources/home/delete', { paths: ['/gone.bin'] })).statusCode).toBe(204);
    trashId = (await as(t, member, 'GET', '/api/v1/trash')).json().items[0].id as string;
  });

  it('fails a 2 MB transfer item into the home with QUOTA_EXCEEDED and places nothing', async () => {
    const r = await as(t, member, 'POST', '/api/v1/transfers', { mode: 'copy', from: 'conn:cloud1', to: 'home', dir: '/',
      items: [{ path: '/two.bin', onCollision: 'keep-both' }] });
    expect(r.statusCode, r.body).toBe(201);
    const job = await settled(t, member, r.json().id as string);
    expect(job).toMatchObject({ status: 'completed_with_errors', done: 0, failed: [{ path: '/two.bin', code: 'QUOTA_EXCEEDED' }] });
    expect(readdirSync(root).sort()).toEqual(['.files', 'fill.bin', 'two.bin']);
  });

  it('fails a 2 MB migration item with QUOTA_EXCEEDED', async () => {
    const r = await as(t, member, 'POST', '/api/v1/migrations', { from: 'conn:cloud1', path: '/Album', dir: '/', name: 'Migrated' });
    expect(r.statusCode, r.body).toBe(201);
    const job = await settled(t, member, r.json().id as string);
    expect(job.failed).toEqual([{ path: '/Album/two.bin', code: 'QUOTA_EXCEEDED' }]);
    expect(existsSync(join(root, 'Migrated', 'two.bin'))).toBe(false);
  });
});

describe('admin only (#156)', () => {
  let t: TestApp; let admin: S; let member: S;
  beforeAll(async () => {
    t = await startTestApp();
    admin = await signIn(t, 'testuser');
    member = await signIn(t, 'member');
  });
  afterAll(async () => { await t.close(); });

  it('a member cannot read other members\' usage (403)', async () => {
    const r = await as(t, member, 'GET', '/api/v1/admin/members');
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('FORBIDDEN');
  });

  it('a member cannot set a quota, not even their own (403), and nothing changes', async () => {
    for (const id of [admin.id, member.id]) {
      const r = await as(t, member, 'PUT', `/api/v1/admin/members/${id}/quota`, { quotaBytes: 5 });
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe('FORBIDDEN');
      expect(quotaOf(t, id)).toBeNull();
    }
  });

  it('the admin lists every member with usage and quota, sets and removes a quota, and the member sees it', async () => {
    expect((await putBytes(t, member, '/m.txt', Buffer.from('twelve bytes'))).statusCode).toBe(201);
    const set = await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: 50 * MB });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json()).toMatchObject({ id: member.id, quota: 50 * MB, used: 12 });
    expect(quotaOf(t, member.id)).toBe(50 * MB);
    const list = (await as(t, admin, 'GET', '/api/v1/admin/members')).json().items as { id: string }[];
    expect(list).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: admin.id, displayName: 'Test User', role: 'admin', quota: null }),
      expect.objectContaining({ id: member.id, displayName: 'Test Member', role: 'member', quota: 50 * MB, used: 12 }),
    ]));
    expect(list).toHaveLength(2);
    expect((await as(t, member, 'GET', '/api/v1/storage')).json().home.quota).toBe(50 * MB);
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: null })).statusCode).toBe(200);
    expect((await as(t, member, 'GET', '/api/v1/storage')).json().home.quota).toBeNull();
  });

  it('refuses a negative or fractional quota and an unknown member', async () => {
    for (const quotaBytes of [-1, 1.5, '10']) {
      expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes })).statusCode).toBe(400);
    }
    const unknown = await as(t, admin, 'PUT', '/api/v1/admin/members/00000000-0000-4000-8000-000000000000/quota', { quotaBytes: 1 });
    expect(unknown.statusCode).toBe(404);
    expect(quotaOf(t, member.id)).toBeNull();
  });

  it('the role comes from the claim: without the claim config the IdP admin is a member and gets 403', async () => {
    const u = await startTestApp({ FILES_OIDC_ROLE_CLAIM: undefined, FILES_OIDC_ADMIN_VALUE: undefined });
    try {
      const s = await signIn(u, 'testuser');
      expect((await as(u, s, 'GET', '/api/v1/admin/members')).statusCode).toBe(403);
    } finally { await u.close(); }
  });
});

describe('overview (#156)', () => {
  let t: TestApp; let fake: FakeProvider; let a: S; let b: S;
  beforeAll(async () => {
    fake = await startFakeProvider();
    t = await startTestApp({}, undefined, undefined, { providers: [fake.provider()] });
    a = await signIn(t, 'testuser');
    b = await signIn(t, 'member');
  });
  afterAll(async () => { await t.close(); await fake.close(); });

  it('shows the provider quota per connection, only to its owner, and a failing provider as its error code', async () => {
    const auth = await as(t, a, 'POST', '/api/v1/connections/authorize', { provider: 'fake' });
    const back = await fake.consent(auth.json().url as string);
    const source = /^\/(conn:[0-9a-f]{32})$/.exec(String((await as(t, a, 'GET', back.pathname + back.search)).headers.location))![1]!;
    fake.quota = { used: 3 * MB, total: 15_000 * MB };
    const r = await as(t, a, 'GET', '/api/v1/storage');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().connections).toEqual([{ source, quota: { used: 3 * MB, total: 15_000 * MB } }]);
    expect((await as(t, b, 'GET', '/api/v1/storage')).json().connections).toEqual([]);
    fake.quota = { used: 4 * MB };
    expect((await as(t, a, 'GET', '/api/v1/storage')).json().connections).toEqual([{ source, quota: { used: 4 * MB } }]);
    fake.revokeRefreshTokens();
    fake.expireAccessTokens();
    const failing = await as(t, a, 'GET', '/api/v1/storage');
    expect(failing.statusCode).toBe(200);
    expect(failing.json().connections).toEqual([{ source, error: { code: 'CONNECTION_REAUTH' } }]);
    expect(failing.json().home.usage).toBeDefined();
  });

  it('lists the largest folders of the home, biggest first, without the trash', async () => {
    for (const [p, n] of [['/Big/a.bin', 3000], ['/Big/Sub/b.bin', 2000], ['/Small/c.bin', 10], ['/Bin/d.bin', 9000], ['/top.bin', 50_000]] as const) {
      expect((await putBytes(t, b, p, Buffer.alloc(n))).statusCode).toBe(201);
    }
    expect((await as(t, b, 'POST', '/api/v1/sources/home/delete', { paths: ['/Bin'] })).statusCode).toBe(204);
    const home = (await as(t, b, 'GET', '/api/v1/storage')).json().home;
    expect(home.largest).toEqual([{ path: '/Big', size: 5000 }, { path: '/Big/Sub', size: 2000 }, { path: '/Small', size: 10 }]);
    expect(home.usage).toMatchObject({ files: 55_010, trash: 9000, total: 64_010 });
    expect(home.quota).toBeNull();
  });
});

// files#439 (factory #478): the overview says how much the member may still store, the smaller of the rest of their quota
// and the disk's bytes above the reserve. That one figure is all a member learns about the disk: not its size, not its
// free bytes, not the reserve (those stay the admin's, #320). The disk comes from a fake free-space provider.
describe('free space in the overview (#478)', () => {
  const MiB = 1024 ** 2;
  // A 100 MiB volume with 30 MiB free and a 10 MiB reserve: 20 MiB may still be written on the shard.
  const disk = { total: 100 * MiB, free: 30 * MiB };
  let t: TestApp; let admin: S; let member: S; let root: string;
  beforeAll(async () => {
    t = await startTestApp({ FILES_DISK_RESERVE: '10MiB' }, undefined, undefined, { diskSpace: async () => ({ ...disk }) });
    admin = await signIn(t, 'testuser');
    member = await signIn(t, 'member');
    root = homeRoot(t.config.dataDir, member.id);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'three.bin'), Buffer.alloc(3 * MB));
  });
  afterAll(async () => { await t.close(); });
  beforeEach(async () => {
    disk.free = 30 * MiB;
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: null })).statusCode).toBe(200);
  });
  const overview = async () => {
    const r = await as(t, member, 'GET', '/api/v1/storage');
    expect(r.statusCode, r.body).toBe(200);
    return r;
  };

  it('without a quota, free is what the disk has left above the reserve', async () => {
    const home = (await overview()).json().home;
    expect(home.quota).toBeNull();
    expect(home.free).toBe(20 * MiB);
  });

  it('with a quota, free is the smaller of the quota\'s rest and the disk\'s', async () => {
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: 10 * MB })).statusCode).toBe(200);
    expect((await overview()).json().home.free).toBe(7 * MB); // 10 MB quota, 3 MB stored, the disk has 20 MiB
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: 1000 * MB })).statusCode).toBe(200);
    expect((await overview()).json().home.free).toBe(20 * MiB); // now the disk is the tighter limit
  });

  it('is 0, never negative, once the disk is down to the reserve', async () => {
    disk.free = 4 * MiB;
    expect((await overview()).json().home.free).toBe(0);
  });

  it('gives a member no other disk figure: not the size, the free bytes or the reserve', async () => {
    const r = await overview();
    const body = r.json();
    expect(Object.keys(body).sort()).toEqual(['connections', 'home']);
    expect(Object.keys(body.home).sort()).toEqual(['free', 'largest', 'quota', 'usage']);
    expect(Object.keys(body.home.usage).sort()).toEqual(['files', 'total', 'trash', 'uploads', 'versions']);
    for (const secret of [disk.total, disk.free, 10 * MiB]) expect(r.body).not.toContain(String(secret));
    expect((await as(t, member, 'GET', '/api/v1/admin/disk')).statusCode).toBe(403);
  });
});

// #197: parallel writes reserve their bytes, so together they never take more than the quota leaves.
describe('quota under concurrent writes (#197)', () => {
  let t: TestApp; let admin: S; let member: S; let root: string; let davPw: string;
  const SIZE = 900_000;
  const usedTotal = async () => (await as(t, member, 'GET', '/api/v1/storage')).json().home.usage.total as number;
  // Five writes of 900 kB with 1 MB free: exactly one fits, the other four are refused, and usage stays within the quota.
  async function expectOneFits(write: (i: number) => Promise<{ statusCode: number; body: string }>) {
    const rs = await Promise.all([0, 1, 2, 3, 4].map(write));
    expect(rs.filter((r) => r.statusCode === 201).length, rs.map((r) => r.statusCode).join()).toBe(1);
    for (const r of rs.filter((x) => x.statusCode !== 201)) {
      expect(r.statusCode, r.body).toBe(507);
      if (r.body) expect(JSON.parse(r.body).code).toBe('QUOTA_EXCEEDED');
    }
    expect(await usedTotal()).toBeLessThanOrEqual(10 * MB + SIZE);
  }

  beforeAll(async () => {
    t = await startTestApp();
    admin = await signIn(t, 'testuser');
    member = await signIn(t, 'member');
    davPw = await createAppPassword(t, member);
    root = homeRoot(t.config.dataDir, member.id);
    mkdirSync(root, { recursive: true });
    // 9.9 MB used of 10.9 MB: 1 MB free, room for one 900 kB file.
    writeFileSync(join(root, 'fill.bin'), Buffer.alloc(9 * MB));
    writeFileSync(join(root, 'src.bin'), Buffer.alloc(SIZE, 3));
  });
  afterAll(async () => { await t.close(); });
  beforeEach(async () => {
    expect((await as(t, admin, 'PUT', `/api/v1/admin/members/${member.id}/quota`, { quotaBytes: 10 * MB + SIZE })).statusCode).toBe(200);
    for (const name of readdirSync(root)) if (!['fill.bin', 'src.bin', '.files'].includes(name)) rmSync(join(root, name));
    rmSync(join(root, '.files'), { recursive: true, force: true });
    t.db.prepare('DELETE FROM uploads WHERE user_id = ?').run(member.id);
    expect(await usedTotal()).toBe(9 * MB + SIZE);
  });

  it('parallel PUT /content: one 201, the rest QUOTA_EXCEEDED', async () => {
    await expectOneFits((i) => putBytes(t, member, `/p${i}.bin`, Buffer.alloc(SIZE, i)));
  });

  it('parallel WebDAV PUT with an app password: one 201, the rest 507', async () => {
    await expectOneFits((i) => t.app.inject({ method: 'PUT', url: `/dav/d${i}.bin`, payload: Buffer.alloc(SIZE, i),
      headers: { authorization: basic(davPw) } }));
  });

  it('parallel copies: one 201, the rest QUOTA_EXCEEDED', async () => {
    await expectOneFits((i) => as(t, member, 'POST', '/api/v1/sources/home/copy', { from: '/src.bin', to: `/c${i}.bin`, onCollision: 'fail' }));
  });

  it('a tus upload created while PUTs run takes from the same free space', async () => {
    await expectOneFits((i) => i === 2
      ? as(t, member, 'POST', '/api/v1/uploads', undefined, { 'tus-resumable': '1.0.0', 'upload-length': String(SIZE),
        'upload-metadata': `source ${b64('home')},path ${b64('/tus.bin')}` })
      : putBytes(t, member, `/t${i}.bin`, Buffer.alloc(SIZE, i)));
  });
});
