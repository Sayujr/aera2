import type { MergeSide } from './MergeView';
import { useSyncExternalStore } from 'react';

export type DialogReq =
  | { kind: 'export'; nodeId?: string }
  | { kind: 'drive'; nodeId?: string }
  | { kind: 'sync' }
  | { kind: 'library'; tab?: 'projects' | 'new' | 'ledger' | 'move' }
  | { kind: 'help'; topic?: string }
  | { kind: 'welcome' }
  | { kind: 'merge'; left?: MergeSide; right?: MergeSide; intoId?: string }
  | { kind: 'claude'; nodeId?: string; start?: 'typos' | 'tighten' | 'unclear' | 'tidy' | 'custom' }
  | { kind: 'progress' }
  | { kind: 'targets' }
  | { kind: 'doctarget'; nodeId: string }
  | { kind: 'session' }
  | { kind: 'today' }
  | { kind: 'names' }
  | { kind: 'apikey' }
  | { kind: 'fixes' }
  | { kind: 'cite'; paneKey?: string; citeId?: string; tab?: 'cite' | 'refs' | 'library' }
  | { kind: 'realnames' }
  | { kind: 'excerpt'; paneKey?: string }
  | { kind: 'quickreview'; title?: string; author?: string }
  | { kind: 'helpers'; tab?: 'style' | 'interview' | 'passes' | 'sources' };

let current: DialogReq | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());

export function openDialog(d: DialogReq) {
  current = d;
  emit();
}
export function closeDialog() {
  current = null;
  emit();
}
export function useDialog(): DialogReq | null {
  return useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
  );
}
