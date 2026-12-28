import { ref, watch } from 'vue';
import { drag } from './dnd.ts';

// files#433 (factory #477): holding Alt alone for a moment shows, on the visible buttons a key of the shortcuts list
// triggers directly, a small badge with that key (KeyHint.vue). Nothing is a shortcut of its own and nothing is
// prevented: Alt with another key (Alt+← / →, the history) keeps its meaning, and the badges go at that key's keydown.
// No badges while typing, while a dialog is open or while items are dragged (Alt there means "copy", dnd.ts).

/** How long Alt is held alone before the badges show. */
export const HOLD_MS = 300;
/** Whether the badges show; KeyHint.vue reads it. */
export const keyHintsVisible = ref(false);

let timer: ReturnType<typeof setTimeout> | null = null;
function hide() {
  if (timer !== null) { clearTimeout(timer); timer = null; }
  keyHintsVisible.value = false;
}
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
const blocked = (e: KeyboardEvent) => e.ctrlKey || e.metaKey || e.shiftKey || drag.items !== null
  || typing(e.target) || typing(document.activeElement) || document.querySelector('[aria-modal="true"]') !== null;

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Alt') { hide(); return; }
  if (e.repeat) return; // the held key's repeats neither restart the wait nor bring back badges another key took away
  hide();
  if (blocked(e)) return;
  timer = setTimeout(() => {
    timer = null;
    if (drag.items === null) keyHintsVisible.value = true;
  }, HOLD_MS);
}
function onKeyUp(e: KeyboardEvent) { if (e.key === 'Alt') hide(); }
function onVisibility() { if (document.hidden) hide(); }

/** Listens on the window (capture, so a handler that stops the event cannot keep stale badges); returns the undo. */
export function installKeyHints(): () => void {
  const opts = { capture: true };
  window.addEventListener('keydown', onKeyDown, opts);
  window.addEventListener('keyup', onKeyUp, opts);
  window.addEventListener('blur', hide);
  window.addEventListener('pointerdown', hide, opts);
  window.addEventListener('dragstart', hide, opts);
  document.addEventListener('visibilitychange', onVisibility);
  const stopDrag = watch(() => drag.items, (items) => { if (items) hide(); });
  return () => {
    hide();
    stopDrag();
    window.removeEventListener('keydown', onKeyDown, opts);
    window.removeEventListener('keyup', onKeyUp, opts);
    window.removeEventListener('blur', hide);
    window.removeEventListener('pointerdown', hide, opts);
    window.removeEventListener('dragstart', hide, opts);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
