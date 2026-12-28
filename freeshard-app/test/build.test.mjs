// Release mechanics for the FreeShard app package (factory-sandbox #531, moved from factory-sandbox #424).
// Hermetic: build.sh runs against a throwaway git repo that holds a copy of freeshard-app/, no network, no containers.
// Run: node --test 'freeshard-app/test/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIGEST = 'c'.repeat(64);
const OFFICIAL = 'ghcr.io/freeshardbase/files';

// Environment without anything from the calling CI job (GITHUB_ACTIONS/GITHUB_SHA are set when upstream CI runs this).
function env(extra = {}) {
  const e = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) e[k] = v;
  return e;
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8',
  env: env({ GIT_AUTHOR_NAME: 'Test User', GIT_AUTHOR_EMAIL: 'testuser@example.com',
    GIT_COMMITTER_NAME: 'Test User', GIT_COMMITTER_EMAIL: 'testuser@example.com' }) }).trim();

// A repo shaped like FreeshardBase/files: app code, LICENSE, Dockerfile, .github/ and a copy of freeshard-app/.
function fixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'files-release-'));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'FSL-1.1-ALv2 test licence\n');
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM scratch\nCOPY server /app\n');
  fs.mkdirSync(path.join(dir, 'server', 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'server', 'src', 'main.ts'), 'export {};\n');
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'name: CI\n');
  fs.cpSync(APP, path.join(dir, 'freeshard-app'), { recursive: true });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'fixture');
  return { dir, sha: git(dir, 'rev-parse', 'HEAD'), build: path.join(dir, 'freeshard-app', 'release', 'build.sh') };
}

function run(build, args, extra = {}) {
  return spawnSync(build, args, { encoding: 'utf8', env: env(extra) });
}

function listTree(root) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(path.relative(root, p));
    }
  };
  walk(root);
  return out.sort();
}

function zipEntries(zip) {
  const py = 'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n: z.read(n).decode() for n in z.namelist()}))';
  return JSON.parse(execFileSync('python3', ['-c', py, zip], { encoding: 'utf8' }));
}

test('version: only files-vX.Y.Z without a pre-release', () => {
  const { build } = fixtureRepo();
  const ok = run(build, ['version', 'files-v1.3.1']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), '1.3.1');
  for (const bad of ['files-v1.3.1-rc.1', 'v1.3.1', 'files-v01.3.1', 'webcalendar-v1.0.0']) {
    assert.equal(run(build, ['version', bad]).status, 2, bad);
  }
});

test('context: the tag commit itself, without .github/ and freeshard-app/, no patch step', () => {
  const { dir, sha, build } = fixtureRepo();
  // A later commit on the same repo must not leak into the context of the tag commit.
  fs.writeFileSync(path.join(dir, 'server', 'src', 'later.ts'), 'export {};\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'later');
  const ctx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-')), 'ctx');
  const r = run(build, ['context', ctx], { GITHUB_ACTIONS: 'true', GITHUB_SHA: sha });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(listTree(ctx), ['Dockerfile', 'LICENSE', 'NOTICE', 'server/src/main.ts']);
  const notice = fs.readFileSync(path.join(ctx, 'NOTICE'), 'utf8');
  assert.match(notice, /https:\/\/github\.com\/FreeshardBase\/files/);
  assert.ok(notice.includes('Commit: ' + sha), notice);
  assert.doesNotMatch(notice, /patch/i, 'NOTICE names no patches any more');
  const dockerfile = fs.readFileSync(path.join(ctx, 'Dockerfile'), 'utf8');
  assert.ok(dockerfile.startsWith('FROM scratch\nCOPY server /app\n'), dockerfile);
  assert.match(dockerfile, /\nCOPY LICENSE NOTICE \/usr\/share\/doc\/files\/\n$/);
  assert.equal(run(build, ['context', ctx], { GITHUB_SHA: sha }).status, 2, 'existing DIR is refused');
});

test('context: locally HEAD, under GitHub Actions GITHUB_SHA is required', () => {
  const { dir, sha, build } = fixtureRepo();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-'));
  assert.equal(run(build, ['context', path.join(tmp, 'a')], { GITHUB_ACTIONS: 'true' }).status, 2);
  assert.equal(fs.existsSync(path.join(tmp, 'a')), false);
  const r = run(build, ['context', path.join(tmp, 'b')]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.readFileSync(path.join(tmp, 'b', 'NOTICE'), 'utf8').includes('Commit: ' + sha));
  assert.equal(git(dir, 'status', '--porcelain'), '', 'context leaves the repo untouched');
});

test('REGISTRY: only ghcr.io/freeshardbase/files under GitHub Actions, localhost/ only locally', () => {
  const { build } = fixtureRepo();
  const cases = [
    ['ghcr.io/shardwright/files', 'true', 2],
    ['ghcr.io/shardwright/files', undefined, 2],
    ['localhost/files', 'true', 2],
    ['ghcr.io/freeshardbase/other', 'true', 2],
    [OFFICIAL, 'true', 0],
    ['localhost/files', undefined, 0],
  ];
  for (const [registry, actions, want] of cases) {
    // version is the cheapest command: the guard has to run before any command.
    const r = run(build, ['version', 'files-v1.0.0'], { REGISTRY: registry, GITHUB_ACTIONS: actions });
    assert.equal(r.status, want, registry + ' actions=' + actions + ': ' + r.stderr);
  }
});

test('package: image pinned by digest, version set, LICENSE/NOTICE inside, SHA256 file', () => {
  const { sha, build } = fixtureRepo();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-'));
  const ctx = path.join(tmp, 'ctx');
  assert.equal(run(build, ['context', ctx], { GITHUB_SHA: sha }).status, 0);
  const zip = path.join(tmp, 'files-app-1.3.1.zip');
  const image = OFFICIAL + '@sha256:' + DIGEST;
  const r = run(build, ['package', ctx, '1.3.1', image, zip], { GITHUB_ACTIONS: 'true', GITHUB_SHA: sha });
  assert.equal(r.status, 0, r.stderr);
  const files = zipEntries(zip);
  assert.deepEqual(Object.keys(files).sort(), ['LICENSE', 'NOTICE', 'app_meta.json', 'docker-compose.yml.template', 'icon.svg']);
  assert.equal(JSON.parse(files['app_meta.json']).app_version, '1.3.1');
  assert.ok(files['docker-compose.yml.template'].includes('image: ' + image), files['docker-compose.yml.template']);
  assert.doesNotMatch(files['docker-compose.yml.template'], /__FILES_IMAGE__/);
  assert.equal(files.NOTICE, fs.readFileSync(path.join(ctx, 'NOTICE'), 'utf8'));
  const sum = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  assert.equal(fs.readFileSync(zip + '.sha256', 'utf8'), sum + '  files-app-1.3.1.zip\n');
  // Tag-pinned, other registry or short digest: refused before anything is written.
  for (const bad of [OFFICIAL + ':1.3.1', 'ghcr.io/shardwright/files@sha256:' + DIGEST, OFFICIAL + '@sha256:abc']) {
    const out = path.join(tmp, 'bad.zip');
    assert.equal(run(build, ['package', ctx, '1.3.1', bad, out], { GITHUB_ACTIONS: 'true' }).status, 2, bad);
    assert.equal(fs.existsSync(out), false);
  }
});
