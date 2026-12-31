import type { Editor } from '@tiptap/core';
import { writtenText } from '../editor/registry';
import { store } from '../store/store';
import { loadTypos } from '../editor/typos';
import { choose } from '../ui/ask';
import { countNames, hideNames, namesInTree, namesOf, type RealName } from './names';
import type { BinderNode } from '../model/types';

/** Ask before real names leave. Null: don't go on. Otherwise the names to swap for pseudonyms (none: as it is). */
async function askAbout(found: Map<string, number>, where: string): Promise<RealName[] | null> {
  const p = store.project;
  const list = namesOf(p.id);
  if (!list.length) {
    if (!p.guardNames) return [];
    const go = await choose(`This project has a private list of real names, but not on this device, so ${where} can’t be checked here. Go on?`, ['Go on unchecked', 'Cancel']);
    return go === 0 ? [] : null;
  }
  if (!found.size) return [];
  const names = [...found].map(([n, k]) => `${n}${k > 1 ? ` (${k})` : ''}`);
  const bare = list.filter(x => found.has(x.real) && !x.alias).length;
  const pick = await choose(
    `Real names in ${where}: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}.${bare ? ' Those without a pseudonym become [name].' : ''}`,
    ['Use the pseudonyms', 'Leave the real names in', 'Cancel'],
  );
  return pick === 0 ? list : pick === 1 ? [] : null;
}

/** For text about to be copied or sent. Null: don't. */
export async function guardText(text: string, where: string): Promise<string | null> {
  if (namesOf(store.project.id).length) await loadTypos().catch(() => {});
  const r = await askAbout(countNames(text, namesOf(store.project.id)), where);
  return r && (r.length ? hideNames(text, r) : text);
}
/** For documents about to be exported. */
export async function guardNodes(nodes: BinderNode[], where: string): Promise<RealName[] | null> {
  if (namesOf(store.project.id).length) await loadTypos().catch(() => {});
  return askAbout(namesInTree(nodes, namesOf(store.project.id)), where);
}
/** After a plain copy of a selection (it can't wait for an answer): say so, and offer the other. */
export function noticeCopied(text: string): void {
  const list = namesOf(store.project.id);
  if (!list.length || !text) return;
  const found = countNames(text, list);
  if (!found.size) return;
  store.say(`Copied, with real names in it: ${[...found.keys()].slice(0, 4).join(', ')}`, {
    label: 'Copy with pseudonyms',
    run: () => void navigator.clipboard.writeText(hideNames(text, list)).then(() => store.say('Copied with pseudonyms (plain text)'), () => store.say('The clipboard was refused')),
  });
}

/** “Copy draft”: what is written in a pane, checked for names first. */
export async function copyDraft(ed: Editor): Promise<void> {
  const text = await guardText(writtenText(ed), 'this draft');
  if (text === null) return;
  await navigator.clipboard.writeText(text).then(() => store.say('Draft copied'), () => store.say('The clipboard was refused. Try again'));
}
