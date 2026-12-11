// Shared fixtures for the sync tests.
import type { BinderNode, Project } from '../model/types';
import { DEFAULT_LABELS, makeNode, plainPara } from '../model/util';

export function doc(title: string, texts: string[] = [], extra: Partial<BinderNode> = {}): BinderNode {
  return makeNode(title, 'doc', texts.map(t => plainPara(t)), extra);
}
export function folder(title: string, children: BinderNode[] = [], extra: Partial<BinderNode> = {}): BinderNode {
  return makeNode(title, 'folder', [], { children, ...extra });
}

export function sampleProject(): Project {
  const draft = folder('Draft', [
    folder('Part One', [
      doc('Chapter 1', ['It was a dark night.', 'The wind howled.'], { synopsis: 'Opening' }),
      doc('Chapter 2', ['Morning came.']),
    ]),
    doc('García Márquez: “Cien años” 🎉', ['Muchos años después, frente al pelotón… 😀']),
  ], { special: 'draft' });
  const research = folder('Research', [doc('Notes', ['Some notes'])], { special: 'research' });
  const trash = folder('Trash', [], { special: 'trash' });
  return { id: 'PROJ-1', name: 'Novel', labels: DEFAULT_LABELS, root: [draft, research, trash], modified: new Date().toISOString() };
}

export function byTitle(p: Project, title: string): BinderNode {
  let hit: BinderNode | undefined;
  const rec = (ns: BinderNode[]) => ns.forEach(n => { if (n.title === title && !hit) hit = n; rec(n.children); });
  rec(p.root);
  if (!hit) throw new Error(`no node titled ${title}`);
  return hit;
}

export function findTitle(p: Project, title: string): BinderNode | undefined {
  try {
    return byTitle(p, title);
  } catch {
    return undefined;
  }
}

export const trashOf = (p: Project) => p.root.find(n => n.special === 'trash')!;
export const text = (n: BinderNode) => n.paras.map(p => p.runs.map(r => r.text).join('')).join('\n');
