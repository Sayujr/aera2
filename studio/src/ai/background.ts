import { useSyncExternalStore } from 'react';
import { desktop } from './desktop';

/**
 * Escritoire installed from the Claude desktop app can sit in the Mac's menu bar. While it
 * has an item there, closing its window only hides it, so it keeps carrying changes between
 * claude.ai (your phone, Claude Duet) and the shared library folder (the Mac app).
 */

export type BgState = 'unavailable' | 'ask' | 'on' | 'denied';
let state: BgState = 'unavailable';
const subs = new Set<() => void>();
const put = (s: BgState) => {
  state = s;
  subs.forEach(f => f());
};
export const useBackground = (): BgState =>
  useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );

interface Bg {
  permissions?: { state(n: string): Promise<string>; request(n: string[]): Promise<Record<string, string>> };
  tray?: { set(o: Record<string, unknown>): Promise<boolean>; remove(): Promise<void> };
  window?: { show(): Promise<void> };
}
let actions: { syncNow: () => void } = { syncNow: () => {} };

async function putUp(d: Bg): Promise<void> {
  await d.tray!.set({
    title: '✎',
    toolTip: 'Keeping your writing in step with the Mac app',
    menu: [
      { label: 'Show Escritoire', click: () => void d.window?.show().catch(() => {}) },
      { label: 'Sync now', click: () => actions.syncNow() },
      { type: 'separator' },
      { label: 'Stays running while this is in the menu bar', enabled: false },
    ],
  });
  put('on');
}

/** On start: put the item up if that was allowed before; never ask unprompted. */
export async function initBackground(a: typeof actions): Promise<void> {
  actions = a;
  const d = (await desktop()) as Bg | null;
  if (!d?.tray || !d.permissions) return;
  const s = await d.permissions.state('menu-bar').catch(() => 'unavailable');
  if (s === 'granted') await putUp(d).catch(() => put('ask'));
  else put(s === 'denied' ? 'denied' : s === 'prompt' ? 'ask' : 'unavailable');
}

/** From a click: ask for the menu bar item and put it up. */
export async function enableBackground(): Promise<void> {
  const d = (await desktop()) as Bg | null;
  if (!d?.tray || !d.permissions) return;
  const r = await d.permissions.request(['menu-bar']).catch(() => null);
  if (r?.['menu-bar'] === 'granted') await putUp(d);
  else put(r?.['menu-bar'] === 'denied' ? 'denied' : 'ask');
}
export async function disableBackground(): Promise<void> {
  const d = (await desktop()) as Bg | null;
  await d?.tray?.remove().catch(() => {});
  put('ask');
}
