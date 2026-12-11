import { useEffect, useSyncExternalStore } from 'react';

export type MenuItem = '-' | { label: string; run: () => void; swatch?: string; disabled?: boolean };

let state: { x: number; y: number; items: MenuItem[] } | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());

export function openMenu(x: number, y: number, items: MenuItem[]) {
  state = { x, y, items };
  emit();
}
export function closeMenu() {
  if (!state) return;
  state = null;
  emit();
}

export function MenuHost() {
  const s = useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
  useEffect(() => {
    if (!s) return;
    const down = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.menu')) closeMenu();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeMenu();
    addEventListener('mousedown', down);
    addEventListener('keydown', key);
    return () => {
      removeEventListener('mousedown', down);
      removeEventListener('keydown', key);
    };
  }, [s]);
  if (!s) return null;
  const left = Math.min(s.x, innerWidth - 230);
  const top = Math.min(s.y, innerHeight - Math.min(innerHeight - 10, s.items.length * 32 + 10));
  return (
    <div className="menu" role="menu" style={{ left, top }}>
      {s.items.map((it, i) =>
        it === '-' ? (
          <hr key={i} />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              closeMenu();
              it.run();
            }}
          >
            {it.swatch && <i className="sw" style={{ background: it.swatch }} />}
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
