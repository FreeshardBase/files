import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, loadConfig } from '../src/config.ts';
import { homeRoot } from '../src/paths.ts';
import { startTestApp, login, type TestApp } from './support/harness.ts';

// files#449 (factory #516): further folders beside the homes, generic (FILES_EXTRA_ROOTS), only for the admin. On the
// shard: its shared folder rw and every app's data ro without Files' own data dir. AppData is never reachable through a
// change, a share, a public link, a file request, a transfer or another route than the source routes. The AppData
// fixture is writable on purpose, so only the server stops a change (the package's `:ro` mount is the other layer).

type S = { cookie: string; csrf: string; id: string };
const ORIGIN = 'https://files.example.com';
const as = (t: TestApp, s: S, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => t.app.inject({
  method: method as 'GET', url,
  headers: { cookie: s.cookie, ...(method === 'GET' ? {} : { origin: ORIGIN, 'x-csrf-token': s.csrf }), ...headers },
  ...(payload !== undefined ? { payload: payload as object } : {}),
});
async function signIn(t: TestApp, user: string): Promise<S> {
  const s = await login(t, user);
  return { ...s, id: (await t.app.inject({ url: '/api/v1/me', headers: { cookie: s.cookie } })).json().id as string };
}
const q = (p: string) => encodeURIComponent(p);
const names = (r: { json(): unknown }) => (r.json() as { entries: { name: string }[] }).entries.map((e) => e.name).sort();
const b64 = (v: string) => Buffer.from(v).toString('base64');

function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => { for (const n of readdirSync(d, { withFileTypes: true })) {
    out.push(rel + '/' + n.name);
    if (n.isDirectory()) walk(join(d, n.name), rel + '/' + n.name);
  } };
  walk(dir, '');
  return out.sort();
}

describe('extra roots for the admin (files#449)', () => {
  let t: TestApp; let admin: S; let member: S; let base: string; let shard: string; let appdata: string;
  let before: string[];

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'files-449-'));
    shard = join(base, 'shared'); appdata = join(base, 'app_data');
    mkdirSync(join(shard, 'Docs'), { recursive: true });
    writeFileSync(join(shard, 'Docs', 'note.txt'), 'shard note');
    mkdirSync(join(appdata, 'photos'), { recursive: true });
    writeFileSync(join(appdata, 'photos', 'config.json'), '{"a":1}');
    mkdirSync(join(appdata, 'files', 'homes', 'someone'), { recursive: true });
    writeFileSync(join(appdata, 'files', 'homes', 'someone', 'private.txt'), 'member secret');
    writeFileSync(join(appdata, 'files', 'files.db'), 'db');
    symlinkSync(join(appdata, 'files', 'files.db'), join(appdata, 'photos', 'db-link'));
    symlinkSync(join(appdata, 'photos'), join(shard, 'to-appdata'));
    t = await startTestApp({ FILES_EXTRA_ROOTS: JSON.stringify([
      { id: 'shard', label: 'Shard', path: shard, mode: 'rw' },
      { id: 'appdata', label: 'AppData', path: appdata, mode: 'ro', hide: ['files'] },
    ]) });
    admin = await signIn(t, 'testuser');
    member = await signIn(t, 'member');
    before = tree(appdata);
  });
  afterAll(async () => { await t.close(); rmSync(base, { recursive: true, force: true }); });

  it('the admin lists both roots with their access; AppData without Files\' own folder (files#449)', async () => {
    const s = await as(t, admin, 'GET', `/api/v1/sources/root:shard/list?path=/`);
    expect(s.statusCode).toBe(200);
    expect(s.json().access).toBe('edit');
    expect(names(s)).toEqual(['Docs']); // symlinks are not listed
    const a = await as(t, admin, 'GET', `/api/v1/sources/root:appdata/list?path=/`);
    expect(a.statusCode).toBe(200);
    expect(a.json().access).toBe('read');
    expect(names(a)).toEqual(['photos']);
    const c = await as(t, admin, 'GET', `/api/v1/sources/root:appdata/content?path=${q('/photos/config.json')}`);
    expect(c.statusCode).toBe(200);
    expect(c.body).toBe('{"a":1}');
  });

  it('a member gets SOURCE_NOT_FOUND for every extra root and every source route (files#449)', async () => {
    expect((await as(t, admin, 'GET', '/api/v1/sources/root:appdata/list?path=/')).statusCode).toBe(200);
    for (const src of ['root:shard', 'root:appdata', 'root:nope']) {
      for (const [m, url, body] of [
        ['GET', `/api/v1/sources/${src}/list?path=/`], ['GET', `/api/v1/sources/${src}/stat?path=/`],
        ['GET', `/api/v1/sources/${src}/content?path=${q('/Docs/note.txt')}`],
        ['POST', `/api/v1/sources/${src}/mkdir`, { path: '/x' }],
      ] as [string, string, unknown?][]) {
        const r = await as(t, member, m, url, body);
        expect(r.statusCode, m + ' ' + url).toBe(404);
        expect(r.json(), m + ' ' + url).toEqual({ code: 'SOURCE_NOT_FOUND' });
      }
    }
    expect((await as(t, admin, 'GET', '/api/v1/sources/root:nope/list?path=/')).json()).toEqual({ code: 'SOURCE_NOT_FOUND' });
  });

  it('the admin changes the shard folder like a home (files#449)', async () => {
    const put = await as(t, admin, 'PUT', `/api/v1/sources/root:shard/content?path=${q('/Docs/new.txt')}&onCollision=fail`,
      Buffer.from('written'), { 'content-type': 'application/octet-stream' });
    expect(put.statusCode).toBe(201);
    expect(readFileSync(join(shard, 'Docs', 'new.txt'), 'utf8')).toBe('written');
    expect((await as(t, admin, 'POST', '/api/v1/sources/root:shard/mkdir', { path: '/Made' })).statusCode).toBe(201);
    expect(existsSync(join(shard, 'Made'))).toBe(true);
    const mv = await as(t, admin, 'POST', '/api/v1/sources/root:shard/move', { from: '/Docs/new.txt', to: '/Made/new.txt', onCollision: 'fail' });
    expect(mv.statusCode).toBe(200);
    expect(existsSync(join(shard, 'Made', 'new.txt'))).toBe(true);
    expect((await as(t, admin, 'POST', '/api/v1/sources/root:shard/delete', { paths: ['/Made'] })).statusCode).toBe(204);
    expect(existsSync(join(shard, 'Made'))).toBe(false);
    // Nothing of it landed in the admin's home, and no pseudo member in files.db (member lists, share picker).
    expect(existsSync(join(homeRoot(t.dataDir, admin.id), 'Docs'))).toBe(false);
    expect(t.db.prepare("SELECT COUNT(*) FROM users WHERE id LIKE 'root:%'").pluck().get()).toBe(0);
    expect(t.db.prepare('SELECT COUNT(*) FROM trash').pluck().get()).toBe(0);
  });

  it('every change to AppData is FORBIDDEN and leaves the folder unchanged (files#449)', async () => {
    expect((await as(t, admin, 'GET', '/api/v1/sources/root:appdata/list?path=/photos')).statusCode).toBe(200);
    const octet = { 'content-type': 'application/octet-stream' };
    const tries: [string, string, unknown, Record<string, string>?][] = [
      ['PUT', `/api/v1/sources/root:appdata/content?path=${q('/photos/config.json')}&onCollision=replace`, Buffer.from('x'), octet],
      ['PUT', `/api/v1/sources/root:appdata/content?path=${q('/photos/new.txt')}&onCollision=fail`, Buffer.from('x'), octet],
      ['POST', '/api/v1/sources/root:appdata/mkdir', { path: '/photos/dir' }],
      ['POST', '/api/v1/sources/root:appdata/move', { from: '/photos/config.json', to: '/photos/moved.json' }],
      ['POST', '/api/v1/sources/root:appdata/copy', { from: '/photos/config.json', to: '/photos/copy.json' }],
      ['POST', '/api/v1/sources/root:appdata/delete', { paths: ['/photos/config.json'] }],
      ['POST', '/api/v1/sources/root:appdata/delete', { paths: ['/photos'] }],
    ];
    for (const [m, url, body, h] of tries) {
      const r = await as(t, admin, m, url, body, h);
      expect(r.statusCode, m + ' ' + url).toBe(403);
      expect(r.json().code, m + ' ' + url).toBe('FORBIDDEN');
    }
    expect(tree(appdata)).toEqual(before);
    expect(readFileSync(join(appdata, 'photos', 'config.json'), 'utf8')).toBe('{"a":1}');
  });

  it('Files\' own folder in AppData is unreachable at every spelling, symlinks are refused (files#449)', async () => {
    expect((await as(t, admin, 'GET', '/api/v1/sources/root:appdata/list?path=/photos')).statusCode).toBe(200);
    for (const p of ['/files', '/files/', '//files', '/files/files.db', '/files/homes/someone/private.txt', '/./files/files.db',
      '/photos/../files/files.db', '/photos/%2e%2e/files/files.db']) {
      for (const route of ['list', 'stat', 'content', 'zip']) {
        const r = await as(t, admin, 'GET', `/api/v1/sources/root:appdata/${route}?path=${q(p)}`);
        expect([400, 404], route + ' ' + p).toContain(r.statusCode);
        expect(r.body, route + ' ' + p).not.toContain('member secret');
      }
    }
    // A symlink inside AppData to Files' folder, and one in the shard folder to AppData.
    const link = await as(t, admin, 'GET', `/api/v1/sources/root:appdata/content?path=${q('/photos/db-link')}`);
    expect(link.statusCode).toBe(400);
    expect(link.json().code).toBe('PATH_SYMLINK');
    const out = await as(t, admin, 'GET', `/api/v1/sources/root:shard/content?path=${q('/to-appdata/config.json')}`);
    expect(out.statusCode).toBe(400);
    expect(out.json().code).toBe('PATH_SYMLINK');
  });

  it('no share, public link, file request, upload, favourite or version reaches an extra root (files#449)', async () => {
    expect((await as(t, admin, 'GET', '/api/v1/sources/root:shard/list?path=/Docs')).statusCode).toBe(200);
    for (const source of ['root:shard', 'root:appdata']) {
      const path = source === 'root:shard' ? '/Docs' : '/photos';
      const share = await as(t, admin, 'POST', '/api/v1/shares', { source, path, grantee: member.id, access: 'read' });
      expect(share.statusCode, 'share ' + source).toBe(403);
      const link = await as(t, admin, 'POST', '/api/v1/links', { source, path });
      expect(link.statusCode, 'link ' + source).toBe(403);
      const request = await as(t, admin, 'POST', '/api/v1/requests', { source, path });
      expect(request.statusCode, 'request ' + source).toBe(403);
      const tus = await t.app.inject({ method: 'POST', url: '/api/v1/uploads', headers: { cookie: admin.cookie, origin: ORIGIN,
        'x-csrf-token': admin.csrf, 'tus-resumable': '1.0.0', 'upload-length': '3',
        'upload-metadata': `source ${b64(source)},path ${b64(path + '/up.txt')}` } });
      expect(tus.statusCode, 'tus ' + source).toBe(404);
      const fav = await as(t, admin, 'POST', '/api/v1/favourites', { source, path });
      expect(fav.statusCode, 'favourite ' + source).toBe(404);
      const ver = await as(t, admin, 'GET', `/api/v1/versions?source=${q(source)}&path=${q(path)}`);
      expect(ver.statusCode, 'versions ' + source).toBe(404);
    }
    expect((t.db.prepare('SELECT COUNT(*) FROM shares').pluck().get() as number)).toBe(0);
    expect(tree(appdata)).toEqual(before);
  });
});

describe('FILES_EXTRA_ROOTS (files#449)', () => {
  const base = mkdtempSync(join(tmpdir(), 'files-449-cfg-'));
  const dir = join(base, 'extra'); mkdirSync(dir);
  writeFileSync(join(base, 'file.txt'), 'x');
  const env = (roots: string | undefined, dataDir = join(base, 'data')) => ({
    FILES_PUBLIC_URL: 'https://files.example.com', FILES_DATA_DIR: dataDir, FILES_SESSION_SECRET: 's'.repeat(48),
    FILES_ENCRYPTION_KEY: 'k'.repeat(32), FILES_OIDC_ISSUER: 'https://idp.example.com', FILES_OIDC_CLIENT_ID: 'files',
    FILES_OIDC_CLIENT_SECRET: 'x', FILES_EXTRA_ROOTS: roots });
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  const problems = (roots: string, dataDir?: string) => {
    try { loadConfig(env(roots, dataDir)); } catch (e) { expect(e).toBeInstanceOf(ConfigError); return (e as ConfigError).problems.join('\n'); }
    throw new Error('accepted: ' + roots);
  };
  const one = (r: object) => JSON.stringify([{ id: 'x', label: 'X', path: dir, mode: 'ro', ...r }]);

  it('unset means none (standalone); a valid list is taken', () => {
    expect(loadConfig(env(undefined)).extraRoots).toEqual([]);
    expect(loadConfig(env(one({ hide: ['files'] }))).extraRoots).toEqual([{ id: 'x', label: 'X', path: dir, mode: 'ro', hide: ['files'] }]);
  });

  it('stops the start on anything wrong', () => {
    expect(problems('{not json')).toMatch(/FILES_EXTRA_ROOTS: must be a JSON list/);
    expect(problems('{}')).toMatch(/FILES_EXTRA_ROOTS/);
    expect(problems(one({ mode: 'rwx' }))).toMatch(/0\.mode/);
    expect(problems(one({ path: 'relative/dir' }))).toMatch(/absolute/);
    expect(problems(one({ path: join(base, 'missing') }))).toMatch(/ENOENT/);
    expect(problems(one({ path: join(base, 'file.txt') }))).toMatch(/not a folder/);
    expect(problems(one({ id: 'a:b' }))).toMatch(/0\.id/);
    expect(problems(one({ hide: ['../x'] }))).toMatch(/hide/);
    expect(problems(one({ extra: 1 }))).toMatch(/FILES_EXTRA_ROOTS/);
    expect(problems(JSON.stringify([{ id: 'x', label: 'X', path: dir, mode: 'ro' }, { id: 'x', label: 'Y', path: dir, mode: 'rw' }])))
      .toMatch(/used twice/);
    expect(problems(one({}), dir)).toMatch(/overlaps FILES_DATA_DIR/);
    expect(problems(one({ path: base }), dir)).toMatch(/overlaps FILES_DATA_DIR/);
  });
});

describe('extra roots in the storage overview and the sidebar list (files#449)', () => {
  let t: TestApp; let admin: S; let member: S; let base: string; let shard: string; let appdata: string;
  const MB = 1024 * 1024;
  // du's apparent bytes of a tree (directories included, so the ±1 % of the card has to absorb them).
  const du = (p: string) => Number(execFileSync('du', ['-sb', p], { encoding: 'utf8' }).split('\t')[0]);

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'files-449-storage-'));
    shard = join(base, 'shared'); appdata = join(base, 'app_data');
    mkdirSync(join(shard, 'Docs'), { recursive: true });
    writeFileSync(join(shard, 'Docs', 'big.bin'), Buffer.alloc(8 * MB, 1));
    mkdirSync(join(appdata, 'photos'), { recursive: true });
    writeFileSync(join(appdata, 'photos', 'cache.bin'), Buffer.alloc(12 * MB, 2));
    mkdirSync(join(appdata, 'files', 'homes'), { recursive: true });
    writeFileSync(join(appdata, 'files', 'homes', 'big.bin'), Buffer.alloc(5 * MB, 3)); // hidden: not AppData's
    t = await startTestApp({ FILES_EXTRA_ROOTS: JSON.stringify([
      { id: 'shard', label: 'Shard', path: shard, mode: 'rw' },
      { id: 'appdata', label: 'AppData', path: appdata, mode: 'ro', hide: ['files'] },
    ]) });
    admin = await signIn(t, 'testuser');
    member = await signIn(t, 'member');
  });
  afterAll(async () => { await t.close(); rmSync(base, { recursive: true, force: true }); });

  it('the admin gets every root with label, access and bytes; sums match du within 1 % (files#449)', async () => {
    const r = await as(t, admin, 'GET', '/api/v1/storage');
    expect(r.statusCode).toBe(200);
    const roots = r.json().roots as { source: string; label: string; access: string; used: number }[];
    expect(roots.map(({ source, label, access }) => ({ source, label, access }))).toEqual([
      { source: 'root:shard', label: 'Shard', access: 'edit' }, { source: 'root:appdata', label: 'AppData', access: 'read' }]);
    const near = (got: number, want: number) => expect(Math.abs(got - want) / want).toBeLessThanOrEqual(0.01);
    near(roots[0]!.used, du(shard));
    near(roots[1]!.used, du(appdata) - du(join(appdata, 'files'))); // Files' own data is not counted twice
    expect(roots[1]!.used).toBe(12 * MB);
    const list = await as(t, admin, 'GET', '/api/v1/roots');
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({ items: [{ source: 'root:shard', label: 'Shard', access: 'edit' },
      { source: 'root:appdata', label: 'AppData', access: 'read' }] });
  });

  it('a member sees no root, neither in the overview nor in the list (files#449)', async () => {
    const r = await as(t, member, 'GET', '/api/v1/storage');
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json()).sort()).toEqual(['connections', 'home']);
    expect(r.body).not.toContain('AppData');
    expect((await as(t, member, 'GET', '/api/v1/roots')).json()).toEqual({ items: [] });
  });

  it('standalone without FILES_EXTRA_ROOTS: no root for the admin either (files#449)', async () => {
    const plain = await startTestApp({});
    try {
      const a = await signIn(plain, 'testuser');
      expect(Object.keys((await as(plain, a, 'GET', '/api/v1/storage')).json()).sort()).toEqual(['connections', 'home']);
      expect((await as(plain, a, 'GET', '/api/v1/roots')).json()).toEqual({ items: [] });
    } finally { await plain.close(); }
  });
});
