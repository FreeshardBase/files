import { defineStore } from 'pinia';
import type { RootInfo, RootList } from '@files/shared';
import { api, ApiFailure } from '../api/client.ts';

/**
 * The extra roots of FILES_EXTRA_ROOTS (files#449, factory #516) for the sidebar: only the admin gets any (the server
 * answers an empty list to everyone else), a standalone Files without the setting none. A failed load leaves the list
 * empty and keeps the error; the folders stay reachable by their address.
 */
export const useRootsStore = defineStore('roots', {
  state: () => ({ items: [] as RootInfo[], error: null as ApiFailure | null }),
  getters: {
    bySource: (s) => (source: string): RootInfo | undefined => s.items.find((r) => r.source === source),
  },
  actions: {
    async load(): Promise<void> {
      this.error = null;
      try {
        this.items = (await api.get<RootList>('/api/v1/roots')).items;
      } catch (e) {
        if (!(e instanceof ApiFailure)) throw e;
        this.error = e; // handled: the sidebar just shows no extra root
      }
    },
  },
});
