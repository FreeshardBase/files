<script setup lang="ts">
// The keyboard shortcuts (#160): opened by "?" outside a text field or by the header button; the list itself is
// ShortcutsTable. "Pin" (files#433) keeps it as a sidebar on the right: with room for it the dialog closes and the
// sidebar takes over; without room the choice stays stored, the dialog says so and offers "Unpin".
import { useI18n } from 'vue-i18n';
import AppDialog from './AppDialog.vue';
import ShortcutsTable from './ShortcutsTable.vue';
import { shortcutsPinned } from '../shortcutsPin.ts';

const emit = defineEmits<{ close: [], pinned: [] }>();
defineProps<{ room: boolean }>();
const { t } = useI18n();
function togglePin() {
  shortcutsPinned.value = !shortcutsPinned.value;
  if (shortcutsPinned.value) emit('pinned');
}
</script>

<template>
  <AppDialog
    :title="t('shortcuts.title')"
    @close="emit('close')"
  >
    <ShortcutsTable />
    <p
      v-if="shortcutsPinned && !room"
      class="shortcuts-pin-note"
    >
      {{ t('shortcuts.pinnedNoRoom') }}
    </p>
    <template #actions>
      <button
        type="button"
        class="button shortcuts-pin"
        @click="togglePin"
      >
        {{ shortcutsPinned ? t('shortcuts.unpin') : t('shortcuts.pin') }}
      </button>
      <button
        type="button"
        class="button"
        data-autofocus
        @click="emit('close')"
      >
        {{ t('shortcuts.closeButton') }}
      </button>
    </template>
  </AppDialog>
</template>
