// @vitest-environment node
// Every dialog goes through <AppDialog> (spec §3.8): the lint config rejects a dialog role or element anywhere else.
import { beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: root });
const errors = async (code: string, file: string) =>
  (await eslint.lintText(code, { filePath: `${root}web/src/${file}` }))[0]!.messages.filter((m) => m.severity === 2);
const sfc = (template: string) => `<script setup lang="ts">\n</script>\n\n<template>\n  ${template}\n</template>\n`;

// The first lintText loads the whole ESLint config cold (~5 s on a busy host, over 30 s while the rest of the Files
// suite runs beside it: factory #161). That load happens once, in beforeAll with its own generous timeout, so each test
// times only its own lint call and still has the 30 s.
describe('dialog lint', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    await errors(sfc('<div />'), 'components/WarmUp.vue');
  }, 180_000);
  it.each([
    ['a static role', '<div role="dialog" />'],
    ['an alertdialog role', '<div role="alertdialog" />'],
    ['a bound role', `<div :role="'dialog'" />`],
    ['a native <dialog>', '<dialog />'],
  ])('rejects %s in a component', async (_, template) => {
    const found = await errors(sfc(template), 'components/SomeDialog.vue');
    expect(found.map((m) => m.message).join('\n')).toMatch(/AppDialog/);
  });
  it('rejects a dialog role set from script', async () => {
    const found = await errors("export const f = (el: HTMLElement) => el.setAttribute('role', 'dialog');\n", 'views/x.ts');
    expect(found.map((m) => m.message).join('\n')).toMatch(/AppDialog/);
  });
  it('allows the role inside AppDialog.vue itself', async () => {
    const found = await errors(sfc('<div\n    role="dialog"\n    aria-modal="true"\n  />'), 'components/AppDialog.vue');
    expect(found).toEqual([]);
  });
});
