// Release workflow .github/workflows/files-release.yml (factory-sandbox #531). Structural, without network: the YAML is
// read with the runner's python3 + PyYAML. The behaviour of build.sh itself is covered by build.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WF = path.join(ROOT, '.github', 'workflows', 'files-release.yml');

function workflow() {
  const py = 'import json,sys,yaml\nprint(json.dumps(yaml.safe_load(open(sys.argv[1]))))';
  const wf = JSON.parse(execFileSync('python3', ['-c', py, WF], { encoding: 'utf8' }));
  // PyYAML (YAML 1.1) reads an unquoted key on as true
  if (!('on' in wf) && 'true' in wf) { wf.on = wf.true; delete wf.true; }
  return wf;
}
const runOf = (s) => s.run || '';
const index = (steps, pred, what) => {
  const i = steps.findIndex(pred);
  assert.ok(i >= 0, 'step missing: ' + what);
  return i;
};

test('trigger, rights and secrets: only files-vX.Y.Z tags, rights on the job, only GITHUB_TOKEN, actions pinned', () => {
  const wf = workflow();
  assert.deepEqual(wf.on, { push: { tags: ['files-v[0-9]+.[0-9]+.[0-9]+'] } });
  assert.deepEqual(wf.permissions, {});
  const jobs = Object.values(wf.jobs);
  assert.equal(jobs.length, 1);
  const [job] = jobs;
  assert.deepEqual(job.permissions, { contents: 'write', packages: 'write' });
  assert.equal(job.env.REGISTRY, 'ghcr.io/freeshardbase/files');
  assert.equal(job.env.BUILD, 'freeshard-app/release/build.sh');
  assert.ok(fs.statSync(path.join(ROOT, job.env.BUILD)).mode & 0o100, 'build.sh is executable');
  const raw = fs.readFileSync(WF, 'utf8');
  assert.deepEqual([...new Set([...raw.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))], ['GITHUB_TOKEN']);
  for (const s of job.steps.filter((x) => x.uses)) {
    assert.match(s.uses, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/, 'not pinned by SHA: ' + s.uses);
  }
  const checkout = job.steps.find((s) => (s.uses || '').startsWith('actions/checkout@'));
  assert.deepEqual(checkout.with, { 'fetch-depth': 0, 'persist-credentials': false });
});

test('order: tag version and "only from main" before context, login, build and release', () => {
  const steps = Object.values(workflow().jobs)[0].steps;
  const ver = index(steps, (s) => /"\$BUILD" version "\$GITHUB_REF_NAME"/.test(runOf(s)), 'build.sh version');
  const main = index(steps, (s) => /git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/.test(runOf(s)), 'ancestor check');
  const ctx = index(steps, (s) => /"\$BUILD" context "\$RUNNER_TEMP\/ctx"/.test(runOf(s)), 'build.sh context');
  const login = index(steps, (s) => (s.uses || '').startsWith('docker/login-action@'), 'login');
  const build = index(steps, (s) => (s.uses || '').startsWith('docker/build-push-action@'), 'build-push');
  const pkg = index(steps, (s) => /"\$BUILD" package "\$RUNNER_TEMP\/ctx" "\$VERSION" "\$REGISTRY@\$DIGEST"/.test(runOf(s)), 'package');
  const rel = index(steps, (s) => /gh release create "\$GITHUB_REF_NAME" --verify-tag/.test(runOf(s)), 'release');
  assert.ok(ver < main && main < ctx && ctx < login && login < build && build < pkg && pkg < rel,
    JSON.stringify({ ver, main, ctx, login, build, pkg, rel }));
  assert.equal(steps[build].id, 'build');
  assert.equal(steps[build].with.context, '${{ runner.temp }}/ctx');
  assert.equal(steps[build].with.tags, '${{ env.REGISTRY }}:${{ steps.version.outputs.version }}');
  assert.equal(steps[build].with.push, true);
  // The image comes from the tag commit as it is: no step applies patches.
  for (const s of steps) assert.doesNotMatch(runOf(s), /git apply|patch\/series/);
});
