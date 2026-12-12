import { onClaudeAi } from './ai/claude';
import { store } from './store/store';
import { isTauri } from './sync/tauriAdapter';

/**
 * Staying up to date without reinstalling.
 * - Mac app: checks GitHub for a newer signed build, downloads it in the background, and offers
 *   a Restart button. Nothing is lost: the writing is saved before the restart.
 * - Web and phone: every visit loads the newest copy; a window left open notices a new version
 *   and offers Reload.
 * - claude.ai: claude.ai serves the newest version by itself.
 */

const HOUR = 3_600_000;

/** An update waiting to be applied: the top bar shows a button for it. */
export let ready: { label: string; title: string; run: () => Promise<void> } | null = null;
const subs = new Set<() => void>();
export const subscribeUpdate = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const offer = (r: NonNullable<typeof ready>) => {
  ready = r;
  subs.forEach(f => f());
  store.say(r.title, { label: r.label, run: () => void r.run() });
};

async function macUpdate(): Promise<void> {
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const u = await check();
    if (!u) return;
    if (ready) return;
    await u.downloadAndInstall();
    offer({
      label: 'Restart to update',
      title: `Escritoire ${u.version} is ready. Restart to use it; your writing is saved first`,
      run: async () => {
        await store.saveNow();
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
      },
    });
  } catch (e) {
    console.warn('Update check failed', e); // offline, or no signed build yet: try again later
  }
}

let current: string | null = null;
async function webUpdate(): Promise<void> {
  try {
    const r = await fetch(import.meta.env.BASE_URL + 'index.html', { cache: 'no-store' });
    if (!r.ok) return;
    const m = /assets\/index-[\w-]+\.js/.exec(await r.text());
    if (!m) return;
    current ??= /assets\/index-[\w-]+\.js/.exec([...document.scripts].map(s => s.src).join(' '))?.[0] ?? m[0];
    if (m[0] !== current && !ready) {
      offer({
        label: 'Update ready: reload',
        title: 'A new version of Escritoire is ready. Reload to use it; your writing is saved first',
        run: async () => {
          await store.saveNow();
          location.reload();
        },
      });
    }
  } catch {
    /* offline */
  }
}

export function initUpdates(): void {
  if (import.meta.env.DEV || onClaudeAi()) return;
  const run = isTauri() ? macUpdate : webUpdate;
  setTimeout(() => void run(), 20_000);
  setInterval(() => void run(), isTauri() ? 6 * HOUR : HOUR);
  if (!isTauri()) document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void run());
}
