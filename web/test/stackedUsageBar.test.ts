import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import en from '../src/i18n/en.json';
import StackedUsageBar from '../src/components/StackedUsageBar.vue';

// files#439 (factory #478): the member's bar split by kind, each segment as wide as its share of the total, no element
// for a kind without bytes, and the meter's figures for assistive technology.
const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } });
const bar = (segments: { key: string; bytes: number }[], total: number) => mount(StackedUsageBar, {
  props: { segments, total, label: 'Storage used on the shard', text: 'the legend' }, global: { plugins: [i18n] } });

describe('StackedUsageBar (#478)', () => {
  it('draws each kind as its share of the total and leaves out a kind without bytes', () => {
    const w = bar([{ key: 'files', bytes: 6 }, { key: 'trash', bytes: 2 }, { key: 'other', bytes: 0 }], 10);
    const spans = w.findAll('[role="meter"] > span');
    expect(spans.map((s) => s.attributes('data-segment'))).toEqual(['files', 'trash']);
    expect(spans.map((s) => s.attributes('style'))).toEqual(['width: 60%;', 'width: 20%;']);
    const meter = w.get('[role="meter"]');
    expect(meter.attributes()).toMatchObject({ 'aria-valuemax': '10', 'aria-valuenow': '8', 'aria-valuetext': 'the legend',
      'aria-label': 'Storage used on the shard' });
    expect(w.get('.usage-percent').text()).toBe('80%');
    expect(w.get('.usage-percent').attributes('data-high')).toBeUndefined();
  });

  it('turns the percentage red from 90 %, and draws nothing for an empty home', () => {
    const full = bar([{ key: 'files', bytes: 9 }, { key: 'trash', bytes: 0 }, { key: 'other', bytes: 0 }], 10);
    expect(full.get('.usage-percent').attributes('data-high')).toBe('true');
    const empty = bar([{ key: 'files', bytes: 0 }, { key: 'trash', bytes: 0 }, { key: 'other', bytes: 0 }], 10);
    expect(empty.findAll('[role="meter"] > span')).toHaveLength(0);
    expect(empty.get('.usage-percent').text()).toBe('0%');
  });
});
