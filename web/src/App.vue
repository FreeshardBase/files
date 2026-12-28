<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSessionStore } from './stores/session.ts';
import { loginFailed, takeInterruptedAction } from './api/client.ts';
import UploadPanel from './components/UploadPanel.vue';
import TransferPanel from './components/TransferPanel.vue';
import { useTransfersStore } from './stores/transfers.ts';
import { useUploadsStore } from './stores/uploads.ts';
import SearchBox from './components/SearchBox.vue';
import AppTitle from './components/AppTitle.vue';
import { isPublicPage } from './router.ts';
import { useConnectionsStore } from './stores/connections.ts';
import { useRootsStore } from './stores/roots.ts';
import { folderRoute } from './api/paths.ts';
import { useFavouritesStore } from './stores/favourites.ts';
import { useSmartFoldersStore } from './stores/smartFolders.ts';
import ShortcutsDialog from './components/ShortcutsDialog.vue';
import ShortcutsTable from './components/ShortcutsTable.vue';
import KeyHint from './components/KeyHint.vue';
import { installKeyHints } from './keyHints.ts';
import { PAGE_COLUMN_PX, PINNED_WIDTH_PX, shortcutsPinned } from './shortcutsPin.ts';
import StateAlert from './components/StateAlert.vue';
import { useRequestsStore } from './stores/requests.ts';
import { useDiskStore } from './stores/storage.ts';
import { usePageTitle } from './pageTitle.ts';
import { memberName } from './memberName.ts';
import { useI18n } from 'vue-i18n';
import DragBadge from './components/DragBadge.vue';
import { acceptDrag, drag, droppedPaths, pendingDrop, refuseDrag, springLeave, springOver } from './dnd.ts';
const session = useSessionStore();
const requests = useRequestsStore();
const connections = useConnectionsStore();
const roots = useRootsStore();
const favourites = useFavouritesStore();
const smartFolders = useSmartFoldersStore();
const transfers = useTransfersStore();
const disk = useDiskStore();
const router = useRouter();
const route = useRoute();
const { t } = useI18n();
const showLoginFailed = loginFailed();
// #369: the skip link, the shell's first Tab stop, moves the focus to the folder content (the file list), so the next Tab
// is the list's first control; a page without a folder takes the focus on its page column.
function skipToContent() {
  const main = document.getElementById('main');
  (main?.querySelector<HTMLElement>('.folder-content') ?? main)?.focus();
}
usePageTitle();
// A failed login is said on its own, outside the shell; every other state keeps the shell (#240).
const loginFailedHere = computed(() => session.error?.code === 'UNAUTHENTICATED' && showLoginFailed);
// A visitor of a public link (#147) has no account: the share page renders alone, without /api/v1/me. So does the
// signed-out page (#222), which must not send the browser to the login.
const publicPage = isPublicPage(location.pathname);
// Offline the service worker still starts the shell (#158), but no data loads; the banner says why.
const online = ref(navigator.onLine);
const onConnectivity = () => { online.value = navigator.onLine; };
window.addEventListener('online', onConnectivity);
window.addEventListener('offline', onConnectivity);
// On a phone the places collapse behind one toggle (#160); choosing a place closes them again. On a wide screen the
// toggle is hidden and the places always show (CSS).
const placesOpen = ref(false);
// An expired session sent the member through the login in the middle of an action (#230); once back, they are told it
// did not happen, until they dismiss the note.
const actionLost = ref(false);
watch(() => route.fullPath, () => { placesOpen.value = false; });
// The badge of new files received through file requests (#217), brought up to date on every navigation.
watch(() => route.path, () => { if (session.me) void requests.load(); });
// The source the folder view shows (`home`, `conn:<id>`), so its sidebar entry stays current in every subfolder (#244).
const inSource = (source: string) => route.params.source === source;
// Places as drop targets (#338): the home and each usable cloud connection take dragged items into their root and, held
// under them for a moment, open; "Shared with me" opens too (its shares are the targets there); Recent and the trash
// refuse a drop. A drop runs in the folder pane of the place once it has opened (`pendingDrop`).
type Place = { key: string; to?: { source: string; label: string }; open?: string };
const dropOver = ref<string | null>(null);
watch(() => drag.items, (i) => { if (!i) dropOver.value = null; }); // ended or cancelled without a leave
const usable = (c: { status: string }) => c.status === 'ok';
function placeOver(e: DragEvent, p: Place) {
  if (p.open) { const open = p.open; springOver(e, `place:${p.key}`, () => { void router.push(open); }); }
  if (p.to ? acceptDrag(e, p.to.source, p.to.label) : refuseDrag(e)) dropOver.value = p.to ? p.key : null;
}
function placeLeave(e: DragEvent, p: Place) {
  springLeave(e, `place:${p.key}`);
  if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return;
  if (dropOver.value === p.key) dropOver.value = null;
}
function placeDrop(e: DragEvent, p: Place) {
  dropOver.value = null;
  if (!p.to) return;
  const items = droppedPaths(e, p.to.source);
  if (!items) return;
  pendingDrop.value = { source: items.source, paths: items.paths, mode: items.mode, to: p.to.source, dir: '/' };
  void router.push(folderRoute(p.to.source, '/'));
}
const homePlace = computed<Place>(() => ({ key: 'home', to: { source: 'home', label: t('nav.home') }, open: '/home' }));
const connectionPlace = (c: { source: string; providerName: string; status: string }): Place => (usable(c)
  ? { key: c.source, to: { source: c.source, label: c.providerName }, open: folderRoute(c.source, '/') } : { key: c.source });
const sharedPlace: Place = { key: 'shared', open: '/shared' };
const readOnlyPlace: Place = { key: 'read-only' };
// The member in the header as an initial (#244); the whole name is beside it on a wide screen and its tooltip.
const initial = computed(() => Array.from(session.me ? memberName(session.me).trim() : '')[0]?.toLocaleUpperCase() ?? '');
// "?" opens the keyboard shortcuts, except while typing or while another dialog is open.
const shortcutsOpen = ref(false);
// Pinned (files#433), the list stands as a sidebar on the right while the main area keeps the 960 px page column beside
// it (DESIGN.md), measured on the shell's body, so it holds for one pane and for two. Then "?" and the header button go
// to the sidebar instead of opening the same list a second time; without room the dialog opens as before.
const bodyEl = ref<HTMLElement | null>(null);
const navEl = ref<HTMLElement | null>(null);
const pinnedEl = ref<HTMLElement | null>(null);
const shortcutsButton = ref<HTMLButtonElement | null>(null);
const pinRoom = ref(false);
function measurePinRoom() {
  const body = bodyEl.value, nav = navEl.value, main = body?.querySelector<HTMLElement>('.app-main');
  if (!body || !nav || !main || getComputedStyle(body).flexDirection !== 'row') { pinRoom.value = false; return; }
  const m = getComputedStyle(main);
  const column = body.clientWidth - nav.offsetWidth - parseFloat(m.paddingLeft) - parseFloat(m.paddingRight) - PINNED_WIDTH_PX;
  pinRoom.value = column >= PAGE_COLUMN_PX;
}
let bodyObserver: ResizeObserver | null = null;
watch(bodyEl, (body) => {
  bodyObserver?.disconnect();
  bodyObserver = null;
  if (body) { bodyObserver = new ResizeObserver(measurePinRoom); bodyObserver.observe(body); }
  measurePinRoom();
}, { flush: 'post' });
const showPinned = computed(() => !!session.me && shortcutsPinned.value && pinRoom.value);
async function focusPinned() {
  await nextTick();
  pinnedEl.value?.focus();
}
function openShortcuts() {
  if (showPinned.value) void focusPinned();
  else shortcutsOpen.value = true;
}
function onPinned() {
  if (!pinRoom.value) return; // stored; the dialog says the list comes once there is room
  shortcutsOpen.value = false;
  void focusPinned();
}
async function unpin() {
  shortcutsPinned.value = false;
  await nextTick();
  shortcutsButton.value?.focus();
}
function onKey(e: KeyboardEvent) {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || shortcutsOpen.value || !session.me) return;
  const at = e.target instanceof HTMLElement ? e.target : null;
  if (at?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  if (document.querySelector('[aria-modal="true"]')) return;
  e.preventDefault();
  openShortcuts();
}
window.addEventListener('keydown', onKey);
// Holding Alt shows the keys on the buttons they trigger (files#433, keyHints.ts).
const stopKeyHints = publicPage ? () => {} : installKeyHints();
// Leaving the page while uploads run asks first (#233): what was sent of a tus upload stays, but the browser forgets the
// file, so it has to be picked again to go on. The browser words the question itself.
const uploads = useUploadsStore();
function onBeforeUnload(e: BeforeUnloadEvent) { if (uploads.active) e.preventDefault(); }
window.addEventListener('beforeunload', onBeforeUnload);
onUnmounted(() => {
  window.removeEventListener('online', onConnectivity); window.removeEventListener('offline', onConnectivity);
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('beforeunload', onBeforeUnload);
  stopKeyHints();
  bodyObserver?.disconnect();
});
onMounted(async () => {
  if (publicPage) return;
  await session.load();
  if (session.me) {
    void connections.load(); // the member's clouds in the sidebar (#148)
    void favourites.load(); // the star of every item (#155)
    void smartFolders.load(); // the member's smart folders in the sidebar (#214)
    void requests.load(); // the badge of new files from file requests (#217)
    transfers.connect(); // the member's transfer jobs, live (#152)
    if (session.me.role === 'admin') void disk.load(); // the banner when the shard's disk is almost full (#320)
    if (session.me.role === 'admin') void roots.load(); // the extra roots in the sidebar, only ever the admin's (files#449)
    actionLost.value = takeInterruptedAction();
  }
  if (!showLoginFailed) return;
  // The alert is decided; drop the flag from the URL so a reload or bookmark does not repeat it.
  await router.isReady();
  const query = { ...router.currentRoute.value.query };
  delete query.loginError;
  await router.replace({ query });
});
</script>

<template>
  <RouterView v-if="publicPage" />
  <div
    v-else
    class="app-shell"
  >
    <a
      class="skip-link"
      href="#main"
      @click.prevent="skipToContent"
    >{{ $t('app.skipToContent') }}</a>
    <header class="app-header">
      <AppTitle />
      <SearchBox v-if="session.me" />
      <template v-if="session.me">
        <span
          class="app-user"
          :title="memberName(session.me)"
        ><span
          class="fs-avatar app-avatar"
          aria-hidden="true"
        >{{ initial }}</span><span class="app-user-name">{{ memberName(session.me) }}</span></span>
        <button
          ref="shortcutsButton"
          type="button"
          class="icon-button shortcuts-button"
          :aria-label="$t('shortcuts.title')"
          :title="$t('shortcuts.title')"
          @click="openShortcuts"
        >
          <span
            class="icon icon-keyboard"
            aria-hidden="true"
          />
          <KeyHint shortcut="help" />
        </button>
      </template>
    </header>
    <p
      v-if="session.signOutError"
      class="offline-banner"
      role="alert"
    >
      {{ $t('app.signOutFailed', { reason: $t(`errors.${session.signOutError.code}`, session.signOutError.params ?? {}) }) }}
    </p>
    <div
      v-if="actionLost"
      class="offline-banner action-lost"
      role="alert"
    >
      <p>{{ $t('app.actionLost') }}</p>
      <button
        type="button"
        class="button"
        @click="actionLost = false"
      >
        {{ $t('app.dismiss') }}
      </button>
    </div>
    <p
      v-if="session.me?.role === 'admin' && disk.status?.warning"
      class="offline-banner disk-warning"
    >
      <span>{{ $t('app.diskWarning') }}</span>
      <RouterLink to="/storage">
        {{ $t('app.diskWarningLink') }}
      </RouterLink>
    </p>
    <ShortcutsDialog
      v-if="shortcutsOpen"
      :room="pinRoom"
      @close="shortcutsOpen = false"
      @pinned="onPinned"
    />
    <p
      v-if="!online"
      class="offline-banner"
      role="status"
    >
      <span
        class="icon icon-offline"
        aria-hidden="true"
      />
      {{ $t('app.offline') }}
    </p>
    <div
      v-if="!loginFailedHere"
      ref="bodyEl"
      class="app-body"
    >
      <nav
        ref="navEl"
        class="app-nav"
        :class="{ open: placesOpen }"
        :aria-label="$t('nav.sources')"
      >
        <button
          type="button"
          class="nav-toggle"
          aria-controls="places"
          :aria-expanded="placesOpen"
          @click="placesOpen = !placesOpen"
        >
          <span
            class="icon icon-menu"
            aria-hidden="true"
          />
          {{ $t('nav.sources') }}
        </button>
        <div
          id="places"
          class="nav-places"
        >
          <!-- While /me loads (#240) the places are bars in the hairline colour; once it answers, or fails, they are real. -->
          <div
            v-if="!session.me && !session.error"
            class="nav-skeleton"
            aria-hidden="true"
          >
            <span
              v-for="i in 6"
              :key="i"
              class="skeleton-bar"
            />
          </div>
          <template v-else>
            <!-- Three groups under uppercase titles with hairlines between them, like Calendar's sidebar (#244). -->
            <div
              class="nav-group"
              role="group"
              aria-labelledby="nav-group-places"
            >
              <p
                id="nav-group-places"
                class="fs-label nav-group-title"
              >
                {{ $t('nav.groups.places') }}
              </p>
              <!-- A source's entry stays current in its subfolders (#244), where the path no longer matches its link. -->
              <RouterLink
                to="/home"
                active-class="active"
                :class="{ active: inSource('home'), 'drop-target': dropOver === 'home' }"
                @dragenter="placeOver($event, homePlace)"
                @dragover="placeOver($event, homePlace)"
                @dragleave="placeLeave($event, homePlace)"
                @drop="placeDrop($event, homePlace)"
              >
                <span
                  class="icon icon-home"
                  aria-hidden="true"
                />
                {{ $t('nav.home') }}
              </RouterLink>
              <!-- files#449: the extra roots (the shard's folder, the apps' data), only the admin's. Nothing is dropped on
                   them: a drop starts a transfer, and no transfer reaches an extra root in v1. -->
              <RouterLink
                v-for="r in roots.items"
                :key="r.source"
                :to="folderRoute(r.source, '/')"
                active-class="active"
                class="nav-root"
                :class="{ active: inSource(r.source) }"
                :data-access="r.access"
              >
                <span
                  class="icon icon-folder"
                  aria-hidden="true"
                />
                {{ r.label }}
              </RouterLink>
              <!-- files#434: the cloud accounts only where a provider is offered or a connection exists. -->
              <template v-if="connections.cloudsOffered">
                <RouterLink
                  v-for="c in connections.items"
                  :key="c.id"
                  :to="c.status === 'library' ? '/connections' : folderRoute(c.source, '/')"
                  active-class="active"
                  class="nav-connection"
                  :class="{ active: inSource(c.source), 'drop-target': dropOver === c.source }"
                  :data-status="c.status"
                  @dragenter="placeOver($event, connectionPlace(c))"
                  @dragover="placeOver($event, connectionPlace(c))"
                  @dragleave="placeLeave($event, connectionPlace(c))"
                  @drop="placeDrop($event, connectionPlace(c))"
                >
                  <span
                    class="icon icon-cloud"
                    aria-hidden="true"
                  />
                  <span class="nav-connection-text">
                    <span class="nav-connection-provider">{{ c.providerName }}</span>
                    <span
                      class="nav-connection-account"
                      :title="c.account"
                    > {{ c.account }}</span>
                    <span
                      v-if="c.library"
                      class="nav-connection-library"
                      :title="c.library"
                    > {{ c.library }}</span>
                    <span
                      v-if="c.status !== 'ok'"
                      class="nav-connection-status"
                    >{{ $t(`connections.status.${c.status}`) }}</span>
                  </span>
                </RouterLink>
                <RouterLink
                  to="/connections"
                  active-class="active"
                >
                  <span
                    class="icon icon-cloud-add"
                    aria-hidden="true"
                  />
                  {{ $t('nav.connections') }}
                </RouterLink>
              </template>
            </div>
            <div
              class="nav-group"
              role="group"
              aria-labelledby="nav-group-collections"
            >
              <p
                id="nav-group-collections"
                class="fs-label nav-group-title"
              >
                {{ $t('nav.groups.collections') }}
              </p>
              <RouterLink
                to="/favourites"
                active-class="active"
              >
                <span
                  class="icon icon-star"
                  aria-hidden="true"
                />
                {{ $t('nav.favourites') }}
              </RouterLink>
              <!-- The member's smart folders (#214), below Favourites. -->
              <RouterLink
                v-for="f in smartFolders.items"
                :key="f.id"
                :to="`/smart/${f.id}`"
                active-class="active"
                class="nav-smart"
              >
                <span
                  class="icon icon-smart-folder"
                  aria-hidden="true"
                />
                <span class="nav-smart-name">{{ f.name }}</span>
              </RouterLink>
              <RouterLink
                to="/recent"
                active-class="active"
                @dragenter="placeOver($event, readOnlyPlace)"
                @dragover="placeOver($event, readOnlyPlace)"
              >
                <span
                  class="icon icon-recent"
                  aria-hidden="true"
                />
                {{ $t('nav.recent') }}
              </RouterLink>
              <RouterLink
                to="/shared"
                active-class="active"
                @dragenter="placeOver($event, sharedPlace)"
                @dragover="placeOver($event, sharedPlace)"
                @dragleave="placeLeave($event, sharedPlace)"
              >
                <span
                  class="icon icon-shared"
                  aria-hidden="true"
                />
                {{ $t('nav.shared') }}
              </RouterLink>
              <RouterLink
                to="/my-shares"
                active-class="active"
              >
                <span
                  class="icon icon-key"
                  aria-hidden="true"
                />
                {{ $t('nav.myShares') }}
              </RouterLink>
              <RouterLink
                to="/requests"
                active-class="active"
              >
                <span
                  class="icon icon-upload"
                  aria-hidden="true"
                />
                {{ $t('nav.requests') }}
                <span
                  v-if="requests.newFiles > 0"
                  class="nav-badge"
                  :title="$t('nav.requestsNew', { count: requests.newFiles }, requests.newFiles)"
                >
                  <span aria-hidden="true">{{ requests.newFiles }}</span>
                  <span class="visually-hidden">{{ $t('nav.requestsNew', { count: requests.newFiles }, requests.newFiles) }}</span>
                </span>
              </RouterLink>
              <RouterLink
                to="/trash"
                active-class="active"
                @dragenter="placeOver($event, readOnlyPlace)"
                @dragover="placeOver($event, readOnlyPlace)"
              >
                <span
                  class="icon icon-trash"
                  aria-hidden="true"
                />
                {{ $t('nav.trash') }}
              </RouterLink>
            </div>
            <div
              class="nav-group"
              role="group"
              aria-labelledby="nav-group-manage"
            >
              <p
                id="nav-group-manage"
                class="fs-label nav-group-title"
              >
                {{ $t('nav.groups.manage') }}
              </p>
              <RouterLink
                to="/storage"
                active-class="active"
              >
                <span
                  class="icon icon-storage"
                  aria-hidden="true"
                />
                {{ $t('nav.storage') }}
              </RouterLink>
              <RouterLink
                to="/duplicates"
                active-class="active"
              >
                <span
                  class="icon icon-file"
                  aria-hidden="true"
                />
                {{ $t('nav.duplicates') }}
              </RouterLink>
              <RouterLink
                v-if="session.me?.role === 'admin'"
                to="/members"
                active-class="active"
              >
                <span
                  class="icon icon-members"
                  aria-hidden="true"
                />
                {{ $t('nav.members') }}
              </RouterLink>
              <RouterLink
                to="/settings"
                active-class="active"
              >
                <span
                  class="icon icon-settings"
                  aria-hidden="true"
                />
                {{ $t('nav.settings') }}
              </RouterLink>
              <RouterLink
                v-if="connections.cloudsOffered"
                to="/migrate"
                active-class="active"
              >
                <span
                  class="icon icon-migrate"
                  aria-hidden="true"
                />
                {{ $t('nav.migrate') }}
              </RouterLink>
              <!-- Without clouds the wizard is hidden; its archive import needs no cloud and keeps its way in (files#434). -->
              <RouterLink
                v-else-if="connections.loaded"
                to="/import"
                active-class="active"
              >
                <span
                  class="icon icon-migrate"
                  aria-hidden="true"
                />
                {{ $t('archiveImport.nav') }}
              </RouterLink>
            </div>
          </template>
        </div>
      </nav>
      <main
        id="main"
        class="app-main"
        tabindex="-1"
      >
        <template v-if="session.me">
          <UploadPanel
            v-if="!route.meta.folder"
            @resume="(files, at) => uploads.enqueue(files, at, { settled: () => {} })"
          />
          <TransferPanel />
          <RouterView />
          <DragBadge />
        </template>
        <!-- Without /me (offline, a server error) the shell stays and says why in the page column (#240). -->
        <section
          v-else-if="session.error"
          class="page"
        >
          <StateAlert
            :title="$t('app.loadFailed')"
            :text="$t(`errors.${session.error.code}`)"
          >
            <button
              type="button"
              class="button primary"
              @click="session.load()"
            >
              {{ $t('app.retry') }}
            </button>
          </StateAlert>
        </section>
        <section
          v-else
          class="page"
        >
          <p
            class="recent-empty"
            role="status"
          >
            {{ $t('folder.loading') }}
          </p>
        </section>
      </main>
      <aside
        v-if="showPinned"
        ref="pinnedEl"
        class="shortcuts-pinned"
        aria-labelledby="shortcuts-pinned-title"
        tabindex="-1"
      >
        <div class="shortcuts-pinned-inner">
          <div class="shortcuts-pinned-head">
            <h2
              id="shortcuts-pinned-title"
              class="shortcuts-pinned-title"
            >
              {{ $t('shortcuts.title') }}
            </h2>
            <button
              type="button"
              class="button"
              @click="unpin"
            >
              {{ $t('shortcuts.unpin') }}
            </button>
          </div>
          <ShortcutsTable />
        </div>
      </aside>
    </div>
    <main
      v-else
      id="main"
      class="app-main"
      tabindex="-1"
    >
      <p role="alert">
        {{ $t('errors.LOGIN_FAILED') }}
      </p>
      <a
        class="button"
        href="/auth/login"
      >{{ $t('app.signInAgain') }}</a>
    </main>
  </div>
</template>
