<script setup lang="ts">
// files#433 (factory #477): the key badge on a button whose key of the shortcuts list triggers it directly, while Alt is
// held (keyHints.ts). The key text is the list's own (shortcuts.keys.<id>), so the two never differ. aria-hidden: the
// list keeps the keys for assistive technology, the button's name stays its label.
import { keyHintsVisible } from '../keyHints.ts';

defineProps<{ shortcut: 'newFolder' | 'help' | 'moveTo' | 'copyTo' | 'trash' | 'newTab' }>();
</script>

<template>
  <span
    v-if="keyHintsVisible"
    class="key-hint"
    :data-key-hint="shortcut"
    aria-hidden="true"
  >{{ $t(`shortcuts.keys.${shortcut}`) }}</span>
</template>
