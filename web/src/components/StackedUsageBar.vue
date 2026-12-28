<script setup lang="ts">
// The member's usage as one gauge split by kind (files#439, factory #478): one segment per kind with bytes (files, trash,
// versions and uploads), each as wide as its share of `total` (usage plus what may still be stored), the rest of the
// track is the free space. A kind without bytes has no element at all, so no 0 px sliver with an edge. Like UsageBar, a
// meter for assistive technology whose text is the legend's sentence; the segments and the percentage are for the eye
// only. From 90 % the percentage turns red; the segments keep their colours, which the legend explains.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

// `tone`: a segment's colour where its key is not a fixed kind (an extra root, files#449).
const props = defineProps<{ segments: { key: string; bytes: number; tone?: string }[]; total: number; label: string; text: string }>();
const { t } = useI18n();
const used = computed(() => props.segments.reduce((sum, s) => sum + s.bytes, 0));
const share = (bytes: number) => (props.total > 0 ? Math.min(100, (bytes / props.total) * 100) : 0);
const shown = computed(() => props.segments.filter((s) => s.bytes > 0));
const percent = computed(() => (props.total > 0 ? share(used.value) : 100));
const high = computed(() => used.value >= props.total * 0.9);
const percentText = computed(() => (used.value > 0 && percent.value < 1
  ? t('storage.percentBelowOne')
  : t('storage.percent', { percent: Math.round(percent.value) })));
</script>

<template>
  <div class="usage">
    <div
      class="usage-bar usage-stacked"
      role="meter"
      aria-valuemin="0"
      :aria-valuemax="total"
      :aria-valuenow="Math.min(used, total)"
      :aria-valuetext="text"
      :aria-label="label"
    >
      <span
        v-for="s in shown"
        :key="s.key"
        :data-segment="s.key"
        :data-tone="s.tone"
        :style="{ width: `${share(s.bytes)}%` }"
        aria-hidden="true"
      />
    </div>
    <span
      class="usage-percent value-mono"
      aria-hidden="true"
      :data-high="high ? 'true' : undefined"
    >{{ percentText }}</span>
  </div>
</template>
