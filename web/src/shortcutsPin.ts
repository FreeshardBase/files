import { ref, watch } from 'vue';

// files#433 (factory #477): the shortcuts list pinned as a sidebar on the right. A choice of this device, like the
// list/gallery view ("files.view"), so it stays after a reload; whether there is room for it is App.vue's to measure.
const KEY = 'files.shortcutsPinned';

export const shortcutsPinned = ref(localStorage.getItem(KEY) === '1');
watch(shortcutsPinned, (pinned) => {
  if (pinned) localStorage.setItem(KEY, '1');
  else localStorage.removeItem(KEY);
});

/** The pinned list is this wide (border included); the main area must keep the 960 px page column beside it. */
export const PINNED_WIDTH_PX = 320;
export const PAGE_COLUMN_PX = 960;
