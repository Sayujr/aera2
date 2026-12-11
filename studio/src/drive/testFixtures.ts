// Shared fixtures for src/drive tests (not imported by app code).
import type { BinderNode, Para, Project } from '../model/types';

export const GHOST = 'GHOSTLY-OLD-DRAFT-TEXT';

const para = (text: string, level: 0 | 1 | 2 | 3 = 0, extra: Partial<Para> = {}): Para => ({ runs: [{ text }], level, ghost: GHOST, ...extra });

let n = 0;
export function node(title: string, kind: 'doc' | 'folder', paras: Para[] = [], children: BinderNode[] = [], extra: Partial<BinderNode> = {}): BinderNode {
  return {
    id: `ID-${++n}`, title, kind, paras, synopsis: '', notes: '', labelId: -1, includeInCompile: true,
    pinned: false, open: true, created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z', children, ...extra,
  };
}

export function makeProject() {
  const ch1 = node('Chapter 1', 'doc', [para('It was a dark night.'), { runs: [{ text: 'italic', i: true }, { text: ' bold', b: true }], level: 0, ghost: GHOST }]);
  const scene = node('Scene: A', 'doc', [para('Scene text')]);
  const ch2 = node('Chapter 2', 'doc', [para('Chapter two intro', 1)], [scene]);
  const part = node('Part One', 'folder', [], [ch1, ch2]);
  const trashed = node('Old', 'doc', [para('deleted words')]);
  const trash = node('Trash', 'folder', [], [trashed], { special: 'trash' });
  const research = node('Research', 'folder', [], [node('Notes', 'doc', [para('n')])], { special: 'research' });
  const project: Project = { id: 'P', name: 'yesteryear', labels: [], root: [part, research, trash], modified: '' };
  return { project, part, ch1, ch2, scene, trash, trashed, research };
}
