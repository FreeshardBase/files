<script setup lang="ts">
// The keyboard shortcuts (#160) as a table, in the dialog and in the pinned sidebar (files#433). The list is what
// FileList, ItemMenu, the gallery, FolderView (Shift+N, #221; two panes, #218; tabs, #219) and AppDialog actually
// handle; nothing here is a shortcut of its own. The keys of two panes and of tabs show while the member has them on.
// Key names are translated too ("Strg", "Entf").
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLayoutStore } from '../stores/layout.ts';

const { t } = useI18n();
const layout = useLayoutStore();
const SHORTCUTS = computed(() => ['arrows', 'galleryArrows', 'homeEnd', 'open', 'select', 'selectAll', 'rename', 'trash', 'cut', 'copy',
  'paste', 'moveTo', 'copyTo', 'newFolder', 'menu', 'clearSelection', 'close', 'history', 'help',
  ...(layout.dualPane ? ['switchPane', 'copyOther', 'moveOther'] : []),
  ...(layout.tabs ? ['newTab', 'closeTab', 'openTab'] : [])]);
</script>

<template>
  <table class="shortcuts">
    <thead class="visually-hidden">
      <tr>
        <th scope="col">
          {{ t('shortcuts.key') }}
        </th>
        <th scope="col">
          {{ t('shortcuts.action') }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="id in SHORTCUTS"
        :key="id"
      >
        <td class="shortcut-keys">
          <kbd>{{ t(`shortcuts.keys.${id}`) }}</kbd>
        </td>
        <td>{{ t(`shortcuts.actions.${id}`) }}</td>
      </tr>
    </tbody>
  </table>
</template>
