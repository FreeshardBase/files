<script setup lang="ts">
// The toolbar's two pickers, files and a folder. A folder's files keep their path below it (`webkitRelativePath`), so
// the upload recreates the folder. They have no button of their own: the toolbar's "Upload" menus open them (the
// desktop's "Files…"/"Folder…", files#434 part 2, and the phone's menu, #245), so there is one upload path and the
// focus never rests on an invisible input.
import { ref } from 'vue';
import type { PickedFile } from '../stores/uploads.ts';
const emit = defineEmits<{ files: [PickedFile[]] }>();
const input = ref<HTMLInputElement>();
const folderInput = ref<HTMLInputElement>();
function picked(el: HTMLInputElement | undefined) {
  const files = Array.from(el?.files ?? []).map((file) => ({ file, rel: file.webkitRelativePath || file.name }));
  if (files.length) emit('files', files);
  if (el) el.value = '';
}
defineExpose({ input, folderInput });
</script>
<template>
  <input
    ref="input"
    type="file"
    multiple
    hidden
    data-testid="upload-input"
    @change="picked(input)"
  >
  <input
    ref="folderInput"
    type="file"
    webkitdirectory
    hidden
    data-testid="upload-folder-input"
    @change="picked(folderInput)"
  >
</template>
