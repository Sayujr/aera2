import type { Para, Project } from './types';
import { DEFAULT_LABELS, makeNode, nowIso, plainPara, uuid } from './util';
import { KERMODE, P1, P2, P21 } from './sampleText';

const written = (a: string[]): Para[] => a.map((t, i) => plainPara(t, i === 0 ? 1 : 0));

/** The starter project: the essay drafts the write-over prototype was built around. */
export function sampleProject(): Project {
  const v21 = written(P21);
  v21.splice(5, 0, plainPara('Two stories at once', 2));
  v21.splice(3, 0, plainPara('Reversal', 2));
  v21.splice(1, 0, plainPara('Arrangement', 2));

  const d1 = makeNode('1', 'doc', written(P1), { synopsis: 'Earliest take. Short, blunt, close to notes.' });
  const d2 = makeNode('2', 'doc', written(P2), { synopsis: 'The long version from March.', labelId: 3 });
  const d21 = makeNode('2-1', 'doc', v21, { synopsis: 'Variant: new ending sentence and an extra closing paragraph.' });
  const out = makeNode('Output', 'doc', [plainPara('')]);
  const un = makeNode(
    'Untitled Document',
    'doc',
    P2.map((g, i) => plainPara('', i === 0 ? 1 : 0, g)),
    { synopsis: 'New draft, written over 2.', labelId: 0 },
  );
  const yest = makeNode('yesteryear', 'folder', [], { children: [d1, d2, d21, out, un] });
  const sense = makeNode('The Sense of an Ending', 'folder', [], { children: [makeNode('draft', 'doc', [plainPara('')])] });
  const reviews = makeNode('reviews', 'folder', [], { special: 'draft', pinned: true, children: [yest, sense] });
  const research = makeNode('Research', 'folder', [], {
    special: 'research',
    children: [makeNode('Kermode notes', 'doc', written(KERMODE))],
  });
  const trash = makeNode('Trash', 'folder', [], { special: 'trash', open: false });
  return { id: uuid(), name: 'reviews', labels: DEFAULT_LABELS.map(l => ({ ...l })), root: [reviews, research, trash], modified: nowIso() };
}

/** Ids the first-run layout opens: draft 2 on the left, the faded Untitled Document on the right. */
export function sampleOpenIds(p: Project): { left: string; right: string } {
  const yest = p.root[0].children[0];
  return { left: yest.children[1].id, right: yest.children[4].id };
}
