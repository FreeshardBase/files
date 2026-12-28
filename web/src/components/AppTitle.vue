<script setup lang="ts">
// The app's brand mark (#244, #314, files#431): the app icon itself (/icons/icon.svg, the favicon too), full colour, in
// front of the name, on every page's header, the visitor and signed-out pages included. Decorative: the name stands beside it.
</script>

<template>
  <span class="app-title"><img
    class="app-logo"
    src="/icons/icon.svg"
    alt=""
    width="22"
    height="22"
  >{{ $t('app.name') }}</span>
</template>
