<script setup lang="ts">
// "New share" in "My shares" (factory #498, files#436 part 1b): picks one folder or file of the member's own storage to
// share. Its own component, not a mode of FolderPicker: there the folder shown is the choice, here the choice is an
// item of the folder shown, apart from moving around. Each item is a native radio (one group, named by the title);
// a folder also has an "Open folder" icon button to go into it. Moving clears the choice, and the folder shown is never
// a choice (so the root, which cannot be shared, is none). The listing is the same list API as the folder tree, so the
// picker shows what the tree shows and nothing else (the internal .files folder never appears). Folders first, then
// files, each by name, as FolderPicker.
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Entry, ListResponse } from '@files/shared';
import { api, ApiFailure } from '../api/client.ts';
import { sourceApi } from '../api/paths.ts';
import AppDialog from './AppDialog.vue';

const props = defineProps<{ returnFocus?: HTMLElement | null }>();
const emit = defineEmits<{ cancel: []; choose: [Entry] }>();
const { t } = useI18n();
const groupName = useId();
const path = ref('/');
const entries = ref<Entry[]>([]);
const chosen = ref<string | null>(null);
const loading = ref(false);
const error = ref('');
let seq = 0; // only the newest listing may touch the state

async function load() {
  const id = ++seq;
  loading.value = true; error.value = ''; chosen.value = null;
  try {
    const all: Entry[] = []; let cursor: string | undefined;
    do {
      const page: ListResponse = await api.get(`${sourceApi('home')}/list`, cursor ? { path: path.value, cursor } : { path: path.value });
      all.push(...page.entries); cursor = page.next;
    } while (cursor);
    if (id !== seq) return;
    const dirs = all.filter((e) => e.type === 'directory').sort((a, b) => a.name.localeCompare(b.name));
    const files = all.filter((e) => e.type !== 'directory').sort((a, b) => a.name.localeCompare(b.name));
    entries.value = [...dirs, ...files];
  } catch (e) {
    if (!(e instanceof ApiFailure)) throw e;
    if (id === seq) { entries.value = []; error.value = t(`errors.${e.code}`); }
  } finally {
    if (id === seq) loading.value = false;
  }
}
watch(path, load, { immediate: true });

const rootLabel = computed(() => t('nav.home'));
const crumbs = computed(() => {
  const segs = path.value.split('/').filter(Boolean);
  return [{ label: rootLabel.value, path: '/' }, ...segs.map((s, i) => ({ label: s, path: '/' + segs.slice(0, i + 1).join('/') }))];
});
// The button that had the focus is gone after the re-render; the current crumb takes it, so it stays in the dialog
// instead of falling to <body> (#366, as in FolderPicker).
const crumbNav = ref<HTMLElement | null>(null);
async function go(p: string) {
  chosen.value = null;
  path.value = p;
  await nextTick();
  crumbNav.value?.querySelector<HTMLElement>('[aria-current="location"]')?.focus();
}
const open = (name: string) => go(path.value === '/' ? `/${name}` : `${path.value}/${name}`);
const choice = computed(() => entries.value.find((e) => e.name === chosen.value) ?? null);
function next() {
  if (choice.value) emit('choose', choice.value);
}
</script>

<template>
  <AppDialog
    :title="t('myShares.pick.title')"
    :return-focus="props.returnFocus"
    @close="emit('cancel')"
  >
    <nav
      ref="crumbNav"
      class="breadcrumbs picker-crumbs share-pick-crumbs"
      :aria-label="t('myShares.pick.path')"
    >
      <template
        v-for="(c, i) in crumbs"
        :key="c.path"
      >
        <span
          v-if="i > 0"
          class="sep"
          aria-hidden="true"
        >/</span>
        <button
          type="button"
          class="crumb"
          :aria-current="i === crumbs.length - 1 ? 'location' : undefined"
          @click="go(c.path)"
        >
          {{ c.label }}
        </button>
      </template>
    </nav>
    <p v-if="loading">
      {{ t('folder.loading') }}
    </p>
    <p
      v-else-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <p
      v-else-if="entries.length === 0"
      class="trash-note"
    >
      {{ t('myShares.pick.empty') }}
    </p>
    <div
      v-else
      role="radiogroup"
      :aria-label="t('myShares.pick.title')"
    >
      <ul class="picker-list share-pick-list">
        <li
          v-for="e in entries"
          :key="e.name"
          class="share-pick-row"
          :data-selected="chosen === e.name ? 'true' : undefined"
        >
          <label class="share-pick-option">
            <input
              v-model="chosen"
              type="radio"
              :name="groupName"
              :value="e.name"
            >
            <span
              class="icon"
              :class="e.type === 'directory' ? 'icon-folder' : 'icon-file'"
              aria-hidden="true"
            />
            <span class="share-pick-name">{{ e.name }}</span>
          </label>
          <button
            v-if="e.type === 'directory'"
            type="button"
            class="icon-button row-icon-button share-pick-open"
            :aria-label="t('myShares.pick.open', { name: e.name })"
            @click="open(e.name)"
          >
            <span
              class="icon icon-chevron-right"
              aria-hidden="true"
            />
          </button>
        </li>
      </ul>
    </div>
    <template #actions>
      <button
        type="button"
        class="button share-pick-action"
        @click="emit('cancel')"
      >
        {{ t('folder.cancel') }}
      </button>
      <button
        type="button"
        class="button primary share-pick-action"
        :disabled="!choice"
        @click="next"
      >
        {{ t('myShares.pick.next') }}
      </button>
    </template>
  </AppDialog>
</template>
