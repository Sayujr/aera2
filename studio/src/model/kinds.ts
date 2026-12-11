import type { BinderNode, BookInfo, Para, Project, ProjectKind } from './types';
import { DEFAULT_LABELS, makeNode, nowIso, plainPara, uuid } from './util';

/** What each kind of project is called and what it starts with. */
export const KINDS: { kind: ProjectKind; label: string; icon: string; blurb: string }[] = [
  { kind: 'review', label: 'Book review', icon: '📖', blurb: 'One book: details, notes, quotes, the review, Goodreads text and an X thread.' },
  { kind: 'paper', label: 'Academic paper', icon: '📄', blurb: 'Sections from abstract to conclusion, with sources, a quote bank and useful language.' },
  { kind: 'chapter', label: 'Chapter for an edited volume', icon: '📑', blurb: 'One chapter, with the editors’ brief and sources.' },
  { kind: 'dissertation', label: 'Dissertation', icon: '🎓', blurb: 'Chapters from introduction to conclusion.' },
  { kind: 'three-paper', label: 'Three-paper dissertation', icon: '🎓', blurb: 'Introduction, three papers that are also chapters, and a conclusion.' },
  { kind: 'book', label: 'Long-form book', icon: '📚', blurb: 'Parts and chapters, with notes on people, places and ideas.' },
  { kind: 'children', label: 'Children’s book', icon: '🧸', blurb: 'Spreads with text and art notes.' },
  { kind: 'general', label: 'Other writing', icon: '✎', blurb: 'An empty draft folder, research and trash.' },
];

export const kindLabel = (k: ProjectKind | undefined): string => KINDS.find(x => x.kind === (k ?? 'general'))?.label ?? 'Writing';
export const kindIcon = (k: ProjectKind | undefined): string => KINDS.find(x => x.kind === (k ?? 'general'))?.icon ?? '✎';

const doc = (title: string, paras: Para[] = [plainPara('')], extra: Partial<BinderNode> = {}) => makeNode(title, 'doc', paras, extra);
const folder = (title: string, children: BinderNode[], extra: Partial<BinderNode> = {}) => makeNode(title, 'folder', [], { children, ...extra });

/** Questions a review can answer. Shown beside the review and kept in Research. */
export const REVIEW_PROMPTS = [
  'What is the book trying to do, in a sentence?',
  'What did it actually do to you while you read it?',
  'One passage that shows it at its best (or worst).',
  'Where does it fall short of its own aim?',
  'Who should read it, and who should not?',
  'What will you remember of it in a year?',
];

export const REVIEW_PROMPTS_TITLE = 'Prompts';
export const QUOTE_BANK = 'Quote bank';
export const USEFUL_LANGUAGE = 'Useful language';

/** Build a new project of a kind, with its starting binder. */
export function newProject(kind: ProjectKind, name: string, book?: BookInfo): Project {
  let draft: BinderNode[];
  let research: BinderNode[] = [];
  switch (kind) {
    case 'review': {
      const t = book?.title || name;
      const head = book?.author ? `${t} by ${book.author}` : t;
      draft = [
        doc('Review', [plainPara(head, 1), plainPara('')], { synopsis: 'The review itself.' }),
        doc('Notes while reading', [plainPara('')]),
        doc('Quotes', [plainPara('')], { synopsis: 'Passages to quote, with page numbers.' }),
      ];
      research = [doc(REVIEW_PROMPTS_TITLE, REVIEW_PROMPTS.map(q => plainPara(q)), { synopsis: 'Questions a review can answer.' })];
      break;
    }
    case 'paper':
    case 'chapter': {
      const secs = ['Title and abstract', 'Introduction', 'Literature review', 'Methods', 'Findings', 'Discussion', 'Conclusion', 'References'];
      draft = secs.map(s => doc(s, [plainPara(s, 1), plainPara('')]));
      if (kind === 'chapter') research.push(doc('Editors’ brief', [plainPara('')], { synopsis: 'Word limit, deadline, style, what the volume is for.' }));
      research.push(folder('Sources', []), doc(QUOTE_BANK, [plainPara('')]), doc(USEFUL_LANGUAGE, [plainPara('')]));
      break;
    }
    case 'dissertation': {
      const ch = ['Introduction', 'Literature review', 'Methodology', 'Findings', 'Discussion', 'Conclusion'];
      draft = ch.map((c, i) => doc(`Chapter ${i + 1}: ${c}`, [plainPara(c, 1), plainPara('')]));
      research.push(folder('Sources', []), doc(QUOTE_BANK, [plainPara('')]), doc(USEFUL_LANGUAGE, [plainPara('')]));
      break;
    }
    case 'three-paper': {
      const paper = (n: number) =>
        folder(`Paper ${n}`, ['Introduction', 'Literature review', 'Methods', 'Findings', 'Discussion', 'Conclusion'].map(s => doc(s, [plainPara(s, 2), plainPara('')])), {
          synopsis: 'A paper that is also a chapter.',
        });
      draft = [doc('Introduction', [plainPara('Introduction', 1), plainPara('')]), paper(1), paper(2), paper(3), doc('Conclusion', [plainPara('Conclusion', 1), plainPara('')])];
      research.push(folder('Sources', []), doc(QUOTE_BANK, [plainPara('')]), doc(USEFUL_LANGUAGE, [plainPara('')]));
      break;
    }
    case 'book':
      draft = [folder('Part One', [1, 2, 3].map(i => doc(`Chapter ${i}`, [plainPara(`Chapter ${i}`, 1), plainPara('')])))];
      research = [doc('People', [plainPara('')]), doc('Places', [plainPara('')]), doc('Ideas and notes', [plainPara('')])];
      break;
    case 'children':
      draft = [doc('Title page', [plainPara(name, 1)]), ...Array.from({ length: 12 }, (_, i) => doc(`Spread ${i + 1}`, [plainPara('')], { notes: 'Art notes: ' }))];
      research = [doc('Art notes', [plainPara('')]), doc('Read-aloud notes', [plainPara('')])];
      break;
    default:
      draft = [doc('Untitled Document')];
  }
  const root = [
    folder('Draft', draft, { special: 'draft' }),
    folder('Research', research, { special: 'research' }),
    folder('Trash', [], { special: 'trash', open: false }),
  ];
  return { id: uuid(), name, kind, ...(book ? { book } : {}), labels: DEFAULT_LABELS.map(l => ({ ...l })), root, modified: nowIso() };
}
