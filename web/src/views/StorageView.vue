<script setup lang="ts">
// The storage overview (#156): the member's shard usage against their quota, split into files, trash, versions and
// uploads in progress; for the admin the shard's disk with its reserve (#320); each cloud connection's provider quota;
// and the largest folders of the home. The figures (sizes) are set in the mono face, inside the sentences too (#317);
// the sentences as plain text stay the usage bars' value text. The member's own bar is split by kind (files#439, factory
// #478) against what they use plus what they may still store (`home.free`), so it shows without a quota too; a legend
// under it names each segment's kind and size, so the colours are never the only key. For the admin, each extra root of
// FILES_EXTRA_ROOTS (files#449, factory #516: the shard's folder, the apps' data) is a segment of its own, named by its
// label in the legend; the bar's whole is then the home, the roots and the free space.
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ConnectionUsage } from '@files/shared';
import { useDiskStore, useStorageStore } from '../stores/storage.ts';
import { useSessionStore } from '../stores/session.ts';
import { useConnectionsStore } from '../stores/connections.ts';
import { folderRoute } from '../api/paths.ts';
import { formatSize, intlLocale } from '../format.ts';
import UsageBar from '../components/UsageBar.vue';
import StackedUsageBar from '../components/StackedUsageBar.vue';
import { useLocations } from '../location.ts';

const { t, locale } = useI18n();
const storage = useStorageStore();
const { folderLabel } = useLocations();
const connections = useConnectionsStore();
const session = useSessionStore();
// The shard's disk and its reserve (#320) are the admin's: the server refuses them to everyone else.
const disk = useDiskStore();
const isAdmin = computed(() => session.me?.role === 'admin');
onMounted(() => { void storage.load(); if (isAdmin.value) void disk.load(); });

const size = (n: number) => formatSize(n, intlLocale(locale.value));
const diskText = computed(() => {
  const d = disk.status!;
  return t('storage.disk.usedOf', { used: size(d.total - d.free), total: size(d.total), free: size(d.free) });
});
const home = computed(() => storage.overview?.home);
const shardText = computed(() => {
  const h = home.value!;
  return h.quota === null ? t('storage.usedNoQuota', { used: size(h.usage.total) })
    : t('storage.usedOf', { used: size(h.usage.total), total: size(h.quota) });
});
const parts = ['files', 'trash', 'versions', 'uploads'] as const;
// Versions and uploads in progress count towards the usage (#156) and share one segment, so the segments add up.
type Segment = { key: string; bytes: number; label?: string; tone?: string };
// Two hatchings in turn tell the roots apart from the home's kinds and from each other.
const ROOT_TONES = ['root-a', 'root-b'] as const;
const rootSegments = computed((): Segment[] => (storage.overview?.roots ?? []).map((r, i) =>
  ({ key: r.source, bytes: r.used, label: r.label, tone: ROOT_TONES[i % ROOT_TONES.length] })));
const segments = computed((): Segment[] => {
  const u = home.value!.usage;
  return [{ key: 'files', bytes: u.files }, { key: 'trash', bytes: u.trash }, { key: 'other', bytes: u.versions + u.uploads },
    ...rootSegments.value];
});
const rootBytes = computed(() => rootSegments.value.reduce((sum, s) => sum + s.bytes, 0));
// The legend: each segment with bytes, then the free space (always, the bar's empty track).
const legend = computed((): Segment[] => [...segments.value.filter((s) => s.bytes > 0), { key: 'free', bytes: home.value!.free }]);
const legendKey = (s: Segment) => (s.label !== undefined ? 'storage.legend.root' : `storage.legend.${s.key}`);
const legendText = computed(() => legend.value.map((s) => t(legendKey(s), { size: size(s.bytes), label: s.label ?? '' })).join(' · '));
// The sidebar already loaded the connections; a source it does not know yet is named by its id.
const nameOf = (c: ConnectionUsage) => {
  const conn = connections.bySource(c.source);
  return conn ? t('nav.connection', { provider: conn.providerName, account: conn.account }) : c.source;
};
const cloudText = (q: { used: number; total?: number }) => (q.total === undefined
  ? t('storage.cloudUsedNoLimit', { used: size(q.used) }) : t('storage.usedOf', { used: size(q.used), total: size(q.total) }));
</script>

<template>
  <section class="page recent storage">
    <div class="toolbar">
      <h1
        class="view-title"
        tabindex="-1"
      >
        {{ $t('storage.title') }}
      </h1>
    </div>
    <p v-if="!storage.loaded">
      {{ $t('folder.loading') }}
    </p>
    <p
      v-else-if="storage.error"
      role="alert"
    >
      {{ $t(`errors.${storage.error.code}`) }}
    </p>
    <template v-else-if="home && storage.overview">
      <h2 class="storage-heading">
        {{ $t('storage.shard') }}
      </h2>
      <div class="storage-source">
        <i18n-t
          :keypath="home.quota === null ? 'storage.usedNoQuota' : 'storage.usedOf'"
          tag="p"
          class="storage-figures"
          scope="global"
        >
          <template #used>
            <span class="value-mono">{{ size(home.usage.total) }}</span>
          </template>
          <template #total>
            <span
              v-if="home.quota !== null"
              class="value-mono"
            >{{ size(home.quota) }}</span>
          </template>
        </i18n-t>
        <StackedUsageBar
          :segments="segments"
          :total="home.usage.total + rootBytes + home.free"
          :label="$t('storage.shardBar')"
          :text="`${shardText} · ${legendText}`"
        />
        <ul class="usage-legend">
          <li
            v-for="s in legend"
            :key="s.key"
            :data-segment="s.key"
            :data-tone="s.tone"
          >
            <span
              class="usage-swatch"
              aria-hidden="true"
            />
            <i18n-t
              :keypath="legendKey(s)"
              tag="span"
              scope="global"
            >
              <template #label>
                {{ s.label }}
              </template>
              <template #size>
                <span class="value-mono">{{ size(s.bytes) }}</span>
              </template>
            </i18n-t>
          </li>
        </ul>
        <dl
          class="storage-breakdown"
          :aria-label="$t('storage.breakdown')"
        >
          <div
            v-for="p in parts"
            :key="p"
          >
            <dt>{{ $t(`storage.${p}`) }}</dt>
            <dd class="value-mono">
              {{ size(home.usage[p]) }}
            </dd>
          </div>
        </dl>
      </div>

      <template v-if="isAdmin && (disk.status || disk.error)">
        <h2 class="storage-heading">
          {{ $t('storage.disk.title') }}
        </h2>
        <p
          v-if="disk.error"
          class="storage-error"
        >
          {{ $t(`errors.${disk.error.code}`) }}
        </p>
        <div
          v-else-if="disk.status"
          class="storage-source storage-disk"
        >
          <i18n-t
            keypath="storage.disk.usedOf"
            tag="p"
            class="storage-figures"
            scope="global"
          >
            <template #used>
              <span class="value-mono">{{ size(disk.status.total - disk.status.free) }}</span>
            </template>
            <template #total>
              <span class="value-mono">{{ size(disk.status.total) }}</span>
            </template>
            <template #free>
              <span class="value-mono">{{ size(disk.status.free) }}</span>
            </template>
          </i18n-t>
          <UsageBar
            :used="disk.status.total - disk.status.free"
            :total="disk.status.total"
            :label="$t('storage.disk.bar')"
            :text="diskText"
          />
          <i18n-t
            :keypath="disk.status.setting === null ? 'storage.disk.reserveDefault' : 'storage.disk.reserveSet'"
            tag="p"
            class="storage-reserve"
            scope="global"
          >
            <template #reserve>
              <span class="value-mono">{{ size(disk.status.reserve) }}</span>
            </template>
            <template #setting>
              {{ disk.status.setting }}
            </template>
            <template #min>
              <span class="value-mono">{{ size(disk.status.defaultMin) }}</span>
            </template>
            <template #share>
              <span class="value-mono">{{ $t('storage.disk.reserveShare') }}</span>
            </template>
          </i18n-t>
          <div
            v-if="disk.status.warning"
            class="alert-banner"
          >
            <p class="alert-title">
              {{ $t('storage.disk.warningTitle') }}
            </p>
            <p class="alert-text">
              {{ $t('storage.disk.warningText') }}
            </p>
          </div>
        </div>
      </template>

      <!-- files#439: the cloud part only where the shell shows cloud accounts at all (#434). -->
      <template v-if="connections.cloudsOffered">
        <h2 class="storage-heading">
          {{ $t('storage.clouds') }}
        </h2>
        <p
          v-if="storage.overview.connections.length === 0"
          class="recent-empty"
        >
          {{ $t('storage.noClouds') }}
        </p>
        <ul
          v-else
          class="storage-clouds"
        >
          <li
            v-for="c in storage.overview.connections"
            :key="c.source"
            class="storage-source"
          >
            <span class="storage-name">{{ nameOf(c) }}</span>
            <template v-if="c.quota">
              <i18n-t
                :keypath="c.quota.total === undefined ? 'storage.cloudUsedNoLimit' : 'storage.usedOf'"
                tag="p"
                class="storage-figures"
                scope="global"
              >
                <template #used>
                  <span class="value-mono">{{ size(c.quota.used) }}</span>
                </template>
                <template #total>
                  <span
                    v-if="c.quota.total !== undefined"
                    class="value-mono"
                  >{{ size(c.quota.total) }}</span>
                </template>
              </i18n-t>
              <UsageBar
                v-if="c.quota.total !== undefined"
                :used="c.quota.used"
                :total="c.quota.total"
                :label="$t('storage.cloudBar', { name: nameOf(c) })"
                :text="cloudText(c.quota)"
              />
            </template>
            <p
              v-else-if="c.quota === null"
              class="storage-figures"
            >
              {{ $t('storage.cloudUnknown') }}
            </p>
            <p
              v-else-if="c.error"
              class="storage-error"
            >
              {{ $t(`errors.${c.error.code}`) }}
            </p>
          </li>
        </ul>
      </template>

      <h2 class="storage-heading">
        {{ $t('storage.largest') }}
      </h2>
      <p
        v-if="home.largest.length === 0"
        class="recent-empty"
      >
        {{ $t('storage.noFolders') }}
      </p>
      <table
        v-else
        class="file-list trash-list storage-largest"
        :aria-label="$t('storage.largest')"
      >
        <thead>
          <tr>
            <th scope="col">
              {{ $t('storage.columns.folder') }}
            </th>
            <th scope="col">
              {{ $t('storage.columns.size') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="f in home.largest"
            :key="f.path"
          >
            <td class="name">
              <div class="name-inner">
                <span
                  class="icon icon-folder"
                  aria-hidden="true"
                />
                <RouterLink
                  :to="folderRoute('home', f.path)"
                  :aria-label="$t('storage.openLabel', { path: folderLabel('home', f.path) })"
                >
                  {{ folderLabel('home', f.path) }}
                </RouterLink>
              </div>
            </td>
            <td class="num size">
              {{ size(f.size) }}
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </section>
</template>
