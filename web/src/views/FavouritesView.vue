<script setup lang="ts">
// The member's favourites (#155) across their sources, in the order they were starred. The name opens it: a folder
// opens itself, a file its folder with the file selected. "Open folder" beside the location opens the folder a favourite
// is in, file or folder, with it selected (files#447). The filled star removes the favourite, never the item, as the
// star does everywhere else. A favourite whose source is gone (an unlinked connection, a revoked share) is shown as
// unavailable and can only be removed.
import { onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Favourite } from '@files/shared';
import { useFavouritesStore } from '../stores/favourites.ts';
import { ApiFailure } from '../api/client.ts';
import { folderRoute } from '../api/paths.ts';
import { parentOf, useLocations } from '../location.ts';
import { hasThumbnail, pageThumb, thumbnailHref } from '../preview.ts';
import NameText from '../components/NameText.vue';
import RowSkeleton from '../components/RowSkeleton.vue';

const { t } = useI18n();
const favourites = useFavouritesStore();
const { folderLabel } = useLocations();
const status = ref('');
const failure = ref('');
const title = ref<HTMLElement>();
onMounted(() => { void favourites.load(); });
// A thumbnail in the folder list's 28 px slot (#244), only while the source is there; a failed one shows the line icon.
const thumbFailed = reactive(new Set<number>());

const location = (f: Favourite) => folderLabel(f.source, parentOf(f.path));
const target = (f: Favourite) => f.type === 'directory' ? folderRoute(f.source, f.path)
  : { path: folderRoute(f.source, parentOf(f.path)), query: { select: f.path } };
// The folder the favourite is in, with the favourite selected and focused (`?select=`, as from Recent), for a folder too.
const folderOf = (f: Favourite) => ({ path: folderRoute(f.source, parentOf(f.path)), query: { select: f.path } });

async function remove(f: Favourite) {
  failure.value = '';
  try {
    await favourites.remove(f.id);
    status.value = t('favourites.removed', { name: f.name });
    title.value?.focus(); // the row and its button are gone

  } catch (e) {
    if (!(e instanceof ApiFailure)) throw e;
    failure.value = t(`errors.${e.code}`);
  }
}
</script>

<template>
  <section class="page favourites">
    <div class="toolbar">
      <h1
        ref="title"
        class="view-title"
        tabindex="-1"
      >
        {{ $t('favourites.title') }}
      </h1>
    </div>
    <p
      v-if="failure"
      role="alert"
    >
      {{ failure }}
    </p>
    <RowSkeleton v-if="!favourites.loaded" />
    <p
      v-else-if="favourites.error"
      role="alert"
    >
      {{ $t(`errors.${favourites.error.code}`) }}
    </p>
    <p
      v-else-if="favourites.items.length === 0"
      class="favourites-empty"
    >
      {{ $t('favourites.empty') }}
    </p>
    <table
      v-else
      class="file-list trash-list favourites-list"
      :aria-label="$t('favourites.title')"
    >
      <thead>
        <tr>
          <th scope="col">
            {{ $t('favourites.columns.name') }}
          </th>
          <th scope="col">
            {{ $t('favourites.columns.location') }}
          </th>
          <th scope="col">
            <span class="visually-hidden">{{ $t('favourites.columns.actions') }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="f in favourites.items"
          :key="f.id"
          :data-type="f.type"
          :data-available="f.available"
        >
          <td class="name">
            <div class="name-inner">
              <img
                v-if="f.available && hasThumbnail(f) && !thumbFailed.has(f.id)"
                class="row-thumb"
                :data-page="pageThumb(f)"
                :src="thumbnailHref(f.source, { path: f.path, modified: f.createdAt }, 128)"
                alt=""
                loading="lazy"
                @error="thumbFailed.add(f.id)"
              >
              <span
                v-else
                class="icon"
                :class="f.type === 'directory' ? 'icon-folder' : 'icon-file'"
                aria-hidden="true"
              />
              <RouterLink
                v-if="f.available"
                :to="target(f)"
              >
                <NameText :name="f.name" />
              </RouterLink>
              <NameText
                v-else
                :name="f.name"
              />
            </div>
          </td>
          <td class="origin">
            <div class="origin-line">
              <span
                class="origin-text"
                :title="location(f)"
              >{{ location(f) }}</span>
              <!-- In the tab order (no tabindex=-1 as on the folder list's star): here the row has no keyboard of its own. -->
              <RouterLink
                v-if="f.available"
                class="icon-button open-folder"
                :to="folderOf(f)"
                :aria-label="$t('favourites.openFolder')"
                :title="$t('favourites.openFolder')"
              >
                <span
                  class="icon icon-folder"
                  aria-hidden="true"
                />
              </RouterLink>
            </div>
            <span
              v-if="!f.available"
              class="favourite-unavailable"
            >{{ $t('favourites.unavailable') }}</span>
          </td>
          <td class="actions">
            <button
              type="button"
              class="icon-button star-toggle"
              :aria-label="$t('favourites.remove')"
              :title="$t('favourites.remove')"
              @click="remove(f)"
            >
              <span
                class="icon icon-star-filled"
                aria-hidden="true"
              />
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <!-- Under the list, as in Trash: an empty status line above it would push the table down (#408). -->
    <p
      class="status"
      role="status"
      aria-live="polite"
    >
      {{ status }}
    </p>
  </section>
</template>
