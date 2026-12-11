// A small, deterministic project used by the export tests and by the sample .scriv writer.
// Every paragraph that has ghost text carries the marker GHOST_MARKER, which must never appear
// in any export.

import type { BinderNode, Level, Para, Project, Run } from '../model/types';

export const GHOST_MARKER = 'GHOSTTEXT';

const T0 = '2026-03-01T09:30:00.000Z';
const T1 = '2026-03-05T17:45:10.000Z';

const p = (runs: Run[] | string, level: Level = 0, ghost = ''): Para => ({
  runs: typeof runs === 'string' ? (runs ? [{ text: runs }] : []) : runs,
  level,
  ghost,
});

function node(id: string, title: string, kind: 'folder' | 'doc', extra: Partial<BinderNode> = {}): BinderNode {
  return {
    id,
    title,
    kind,
    paras: [],
    synopsis: '',
    notes: '',
    labelId: -1,
    includeInCompile: true,
    pinned: false,
    open: true,
    created: T0,
    modified: T1,
    children: [],
    ...extra,
  };
}

/** Builds a fresh copy each call so tests can mutate it freely. */
export function makeFixtureProject(): Project {
  const chapter1 = node('0A1B2C3D-0000-4000-8000-000000000011', 'Chapter One: Arrival', 'doc', {
    labelId: 1,
    synopsis: 'Ana arrives in Macondo and meets the García Márquez family.',
    notes: 'Check the dates.\nMaybe move the café scene.',
    paras: [
      p('The Arrival', 1),
      p([
        { text: 'She read ' },
        { text: 'Cien años de soledad', i: true },
        { text: ' by García Márquez on the train, “wide awake” and ' },
        { text: 'very', b: true },
        { text: ' tired — naïve, perhaps. 🌙' },
      ]),
      p('A second paragraph with {braces} and a back\\slash.', 0, `${GHOST_MARKER} old draft line one`),
      p([{ text: 'Bold and italic', b: true, i: true }, { text: ' then plain.' }]),
    ],
  });

  const scene21 = node('0A1B2C3D-0000-4000-8000-000000000021', 'Scene 2.1', 'doc', {
    paras: [p('The scene under chapter two.'), p('', 0, `${GHOST_MARKER} a ghost-only paragraph`)],
    synopsis: 'A child scene.',
  });

  const chapter2 = node('0A1B2C3D-0000-4000-8000-000000000020', 'Chapter Two', 'doc', {
    // a document with its own text AND children (a Scrivener "document stack")
    paras: [p('Chapter two has its own opening text.'), p([{ text: 'Second ' }, { text: 'line', i: true }, { text: '.' }])],
    children: [scene21],
  });

  const excluded = node('0A1B2C3D-0000-4000-8000-000000000030', 'Cut Scene', 'doc', {
    includeInCompile: false,
    paras: [p('This scene is not compiled.')],
  });

  const part1 = node('0A1B2C3D-0000-4000-8000-000000000010', 'Part One', 'folder', {
    children: [chapter1, chapter2, excluded],
  });

  const draft = node('0A1B2C3D-0000-4000-8000-000000000001', 'Manuscript', 'folder', {
    special: 'draft',
    children: [part1],
  });

  const research = node('0A1B2C3D-0000-4000-8000-000000000002', 'Research', 'folder', {
    special: 'research',
    children: [
      node('0A1B2C3D-0000-4000-8000-000000000040', 'Notes on Colombia', 'doc', {
        paras: [p('Ciénaga, Aracataca, Barranquilla.')],
      }),
    ],
  });

  const trash = node('0A1B2C3D-0000-4000-8000-000000000003', 'Trash', 'folder', {
    special: 'trash',
    children: [node('0A1B2C3D-0000-4000-8000-000000000050', 'Deleted Thing', 'doc', { paras: [p('TRASHEDTEXT')] })],
  });

  return {
    id: '0A1B2C3D-0000-4000-8000-0000000000FF',
    name: 'Sample Novel',
    labels: [
      { id: 0, name: 'Red', color: '#b23b3b' },
      { id: 1, name: 'Needs Work', color: '#2f6fb0' },
    ],
    root: [draft, research, trash],
    modified: T1,
  };
}
