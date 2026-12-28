<script setup lang="ts">
// The only dialog in the app (spec §3.8, lint-enforced): open while mounted. Traps focus, makes the page behind
// inert, locks its scroll, closes on Esc (emits `close`, the parent unmounts it) and restores focus on unmount.
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue';

// `wide`: a sheet for content (the preview) instead of a question; full screen on a phone.
// `drawer`: a sheet at the right edge, full height (the details drawer); a bottom sheet on a phone.
// Every dialog's title sits over a hairline and its action row under one, like Calendar's modals (#244).
// `closeLabel`: an X icon button of that name beside the title (#242). The focus then starts on the title, which stops
// after two lines and carries its whole text as `title`. `label`: an uppercase label over the title, part of the
// dialog's name. `closeOnScrim`: a click on the scrim closes (files#435, only the preview); every other dialog keeps its
// scrim inert, so a stray tap cannot skip a file in the collision dialog. Press and release must both land on the scrim:
// a text selection dragged out of the sheet ends there without closing.
const props = defineProps<{
  title: string; returnFocus?: HTMLElement | null; wide?: boolean; drawer?: boolean; label?: string; closeLabel?: string;
  closeOnScrim?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const host = ref<HTMLElement>();
const box = ref<HTMLElement>();
const titleId = useId();
const labelId = useId();

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const focusables = () => Array.from(box.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
const focusFirst = () => (box.value?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[0] ?? box.value)?.focus();

let restoreTo: HTMLElement | null = null;
let madeInert: HTMLElement[] = [];
let overflowBefore = '';

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); emit('close'); return; }
  if (e.key !== 'Tab') return;
  const all = focusables();
  if (!all.length) { e.preventDefault(); return; }
  const first = all[0]!; const last = all[all.length - 1]!;
  const at = document.activeElement;
  if (e.shiftKey && (at === first || !box.value?.contains(at))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (at === last || !box.value?.contains(at))) { e.preventDefault(); first.focus(); }
}
let pressedOnScrim = false;
function onScrimPointerdown(e: PointerEvent) { pressedOnScrim = e.target === e.currentTarget; }
function onScrimClick(e: MouseEvent) {
  const hit = pressedOnScrim && e.target === e.currentTarget;
  pressedOnScrim = false;
  if (hit && props.closeOnScrim) emit('close');
}
// Backstop for focus that arrives from outside anyway (a click on the scrim, script focus).
function onFocusin(e: FocusEvent) {
  if (box.value && e.target instanceof Node && !box.value.contains(e.target)) focusFirst();
}

onMounted(async () => {
  restoreTo = props.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  overflowBefore = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';
  madeInert = Array.from(document.body.children).filter((el): el is HTMLElement =>
    el instanceof HTMLElement && el !== host.value && !el.inert);
  for (const el of madeInert) el.inert = true;
  document.addEventListener('focusin', onFocusin);
  await nextTick();
  focusFirst();
});
onBeforeUnmount(() => {
  document.removeEventListener('focusin', onFocusin);
  for (const el of madeInert) el.inert = false;
  document.documentElement.style.overflow = overflowBefore;
  if (restoreTo?.isConnected) restoreTo.focus();
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="host"
      class="app-dialog-scrim"
      :class="{ 'app-dialog-scrim-drawer': drawer }"
      @pointerdown="onScrimPointerdown"
      @click="onScrimClick"
    >
      <div
        ref="box"
        class="app-dialog"
        :class="{ 'app-dialog-wide': wide, 'app-dialog-drawer': drawer }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="label ? `${labelId} ${titleId}` : titleId"
        tabindex="-1"
        @keydown="onKeydown"
      >
        <!-- Calendar's modal anatomy (#244): every head sits over a hairline, and the action row under one. -->
        <div class="app-dialog-head">
          <div class="app-dialog-heading">
            <p
              v-if="label"
              :id="labelId"
              class="fs-label"
            >
              {{ label }}
            </p>
            <h2
              v-if="closeLabel"
              :id="titleId"
              class="app-dialog-title"
              :title="title"
              tabindex="-1"
              data-autofocus
            >
              {{ title }}
            </h2>
            <h2
              v-else
              :id="titleId"
              class="app-dialog-title"
            >
              {{ title }}
            </h2>
          </div>
          <button
            v-if="closeLabel"
            type="button"
            class="icon-button row-icon-button app-dialog-close"
            :aria-label="closeLabel"
            @click="emit('close')"
          >
            <span
              class="icon icon-close"
              aria-hidden="true"
            />
          </button>
        </div>
        <slot />
        <div
          v-if="$slots.actions"
          class="app-dialog-actions"
        >
          <slot name="actions" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
