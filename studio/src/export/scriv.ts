// Scrivener 3 project package writer (.scriv). The format is not officially documented; the
// layout and every element written here are justified, with sources and confidence levels, in
// docs/scrivener-format.md. Keep the two in step.
//
// Package written:
//   Name.scriv/
//     Name.scrivx                      binder + project settings (XML, Version="2.0")
//     Files/version.txt                "23" (the value Scrivener 3.4 and 3.5 write)
//     Files/Data/<UUID>/content.rtf    document text (only when the item has text)
//     Files/Data/<UUID>/synopsis.txt   index-card synopsis, UTF-8 (only when non-empty)
//     Files/Data/<UUID>/notes.rtf      document notes (only when non-empty)
// Scrivener creates everything else (styles.xml, search.indexes, Settings/, QuickLook/,
// docs.checksum, binder.autosave, user.lock) itself when it opens and saves the project.
//
// Ghost text is never written.

import type { BinderNode, Label, OutFile, Project } from '../model/types';
import { safeName } from '../sync/adapter';
import { hasText, toUuid } from './common';
import { parasToRtf, plainTextToRtf } from './rtf';

export type ScrivItemType = 'DraftFolder' | 'ResearchFolder' | 'TrashFolder' | 'Folder' | 'Text';

/** The value of Files/version.txt written by Scrivener 3.4 and 3.5 for Mac. */
export const SCRIV_FORMAT_VERSION = '23';

export interface ScrivOptions {
  /** Project (package) name, without .scriv. */
  name: string;
  /** Export only these subtrees, placed inside the Draft folder of a new project. */
  nodeIds?: string[];
  /** Value of the Creator attribute. Default "ReviewStudio-1.0". */
  creator?: string;
}

/** An item of the binder being written: a source node (for text and metadata) or a made-up folder. */
interface Item {
  uuid: string;
  type: ScrivItemType;
  title: string;
  node: BinderNode | null;
  created: string;
  modified: string;
  children: Item[];
}

// ---------------------------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------------------------

/** Characters XML 1.0 cannot carry at all (control characters, lone surrogates). */
// oxlint-disable-next-line no-control-regex -- deliberately matches the characters XML cannot carry
const XML_INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export const escapeXml = (s: string): string =>
  s.replace(XML_INVALID, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const two = (n: number) => String(n).padStart(2, '0');

/** ISO 8601 to Scrivener's binder date format, in UTC: "2026-03-01 09:30:00 +0000". */
export function scrivDate(iso: string, fallback = '2000-01-01T00:00:00.000Z'): string {
  let d = new Date(iso);
  if (Number.isNaN(d.getTime())) d = new Date(fallback);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} +0000`;
}

/** CSS hex colour (#rgb or #rrggbb) to Scrivener's "r g b" with channels in 0..1. */
export function scrivColor(hex: string): string {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) h = '808080';
  const ch = (i: number) => String(Number((parseInt(h.slice(i, i + 2), 16) / 255).toFixed(6)));
  return `${ch(0)} ${ch(2)} ${ch(4)}`;
}

// ---------------------------------------------------------------------------------------------
// Building the binder
// ---------------------------------------------------------------------------------------------

function itemFor(n: BinderNode, type?: ScrivItemType): Item {
  return {
    uuid: toUuid(n.id),
    type: type ?? (n.kind === 'doc' ? 'Text' : 'Folder'),
    title: n.title,
    node: n,
    created: n.created,
    modified: n.modified,
    // specials are only meaningful at the top level; nested ones become ordinary folders
    children: n.children.map(c => itemFor(c)),
  };
}

function madeFolder(project: Project, role: string, type: ScrivItemType, title: string, children: Item[] = []): Item {
  return {
    uuid: toUuid(`${project.id}:${role}`),
    type,
    title,
    node: null,
    created: project.modified,
    modified: project.modified,
    children,
  };
}

/** The binder's top level: exactly one Draft, Research and Trash folder. */
function buildBinder(project: Project, nodeIds?: string[]): Item[] {
  if (nodeIds) {
    const wanted = new Set(nodeIds);
    const picked: Item[] = [];
    const visit = (list: BinderNode[]) => {
      for (const n of list) {
        if (wanted.has(n.id)) {
          // Selecting the Draft folder itself exports its contents into the new Draft.
          if (n.special === 'draft') picked.push(...n.children.map(c => itemFor(c)));
          else picked.push(itemFor(n));
        } else visit(n.children);
      }
    };
    visit(project.root);
    return [
      madeFolder(project, 'draft', 'DraftFolder', 'Draft', picked),
      madeFolder(project, 'research', 'ResearchFolder', 'Research'),
      madeFolder(project, 'trash', 'TrashFolder', 'Trash'),
    ];
  }

  const hasDraft = project.root.some(r => r.special === 'draft');
  const seen = new Set<string>();
  const top: Item[] = [];
  const loose: Item[] = [];
  for (const n of project.root) {
    const sp = n.special;
    if (sp && !seen.has(sp)) {
      seen.add(sp);
      const type: ScrivItemType = sp === 'draft' ? 'DraftFolder' : sp === 'research' ? 'ResearchFolder' : 'TrashFolder';
      top.push(itemFor(n, type));
    } else if (!hasDraft) {
      loose.push(itemFor(n)); // no Draft folder at all: these go into a new one
    } else {
      top.push(itemFor(n));
    }
  }
  if (!seen.has('draft')) top.unshift(madeFolder(project, 'draft', 'DraftFolder', 'Draft', loose));
  if (!seen.has('research')) {
    const trashAt = top.findIndex(i => i.type === 'TrashFolder');
    const research = madeFolder(project, 'research', 'ResearchFolder', 'Research');
    if (trashAt >= 0) top.splice(trashAt, 0, research);
    else top.push(research);
  }
  if (!seen.has('trash')) top.push(madeFolder(project, 'trash', 'TrashFolder', 'Trash'));
  return top;
}

// ---------------------------------------------------------------------------------------------
// The .scrivx
// ---------------------------------------------------------------------------------------------

const ind = (depth: number) => '    '.repeat(depth);
const yesNo = (b: boolean) => (b ? 'Yes' : 'No');

function binderItemXml(item: Item, depth: number, labelIds: Set<number>, fallbackDate: string): string {
  const i0 = ind(depth), i1 = ind(depth + 1), i2 = ind(depth + 2);
  const n = item.node;
  const lines: string[] = [];
  lines.push(
    `${i0}<BinderItem UUID="${item.uuid}" Type="${item.type}" Created="${scrivDate(item.created, fallbackDate)}" Modified="${scrivDate(item.modified, fallbackDate)}">`,
  );
  lines.push(`${i1}<Title>${escapeXml(item.title.replace(/\s+/g, ' ').trim())}</Title>`);
  lines.push(`${i1}<MetaData>`);
  if (n && n.labelId >= 0 && labelIds.has(n.labelId)) lines.push(`${i2}<LabelID>${n.labelId}</LabelID>`);
  lines.push(`${i2}<IncludeInCompile>${yesNo(n ? n.includeInCompile : true)}</IncludeInCompile>`);
  lines.push(`${i1}</MetaData>`);
  if (item.type === 'Text') {
    lines.push(`${i1}<TextSettings>`, `${i2}<TextSelection>0,0</TextSelection>`, `${i1}</TextSettings>`);
  }
  if (item.children.length) {
    lines.push(`${i1}<Children>`);
    for (const c of item.children) lines.push(binderItemXml(c, depth + 2, labelIds, fallbackDate));
    lines.push(`${i1}</Children>`);
  }
  lines.push(`${i0}</BinderItem>`);
  return lines.join('\n');
}

function labelsXml(labels: Label[]): string {
  const rows = ['            <Label ID="-1">No Label</Label>'];
  for (const l of [...labels].filter(l => l.id >= 0).sort((a, b) => a.id - b.id)) {
    rows.push(`            <Label ID="${l.id}" Color="${scrivColor(l.color)}">${escapeXml(l.name)}</Label>`);
  }
  return [
    '    <LabelSettings>',
    '        <Title>Label</Title>',
    '        <DefaultLabelID>-1</DefaultLabelID>',
    '        <Labels>',
    ...rows,
    '        </Labels>',
    '    </LabelSettings>',
  ].join('\n');
}

function buildScrivx(project: Project, binder: Item[], creator: string): string {
  const pid = toUuid(project.id);
  const stamp = scrivDate(project.modified);
  const id = (role: string) => toUuid(`${project.id}:${role}`);
  const labelIds = new Set(project.labels.map(l => l.id));
  const heading = id('section:heading'), sub = id('section:subheading'), section = id('section:section');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<ScrivenerProject Identifier="${pid}" Version="2.0" Creator="${escapeXml(creator)}" Device="Review Studio" Author="" Modified="${stamp}" ModID="${id(`mod:${project.modified}`)}">`,
    '    <Binder>',
    ...binder.map(item => binderItemXml(item, 2, labelIds, project.modified)),
    '    </Binder>',
    '    <Collections>',
    `        <Collection Type="Binder" ID="${id('collection:binder')}" Color="0.112547 0.112547 0.112547">`,
    '            <Title>Binder</Title>',
    '        </Collection>',
    `        <Collection Type="RecentSearch" ID="${id('collection:search')}" Color="0.190666 0.172707 0.216531">`,
    '            <Title>Search Results</Title>',
    '        </Collection>',
    '    </Collections>',
    '    <SectionTypes>',
    '        <TypeDefinitions>',
    `            <Type ID="${heading}">Heading</Type>`,
    `            <Type ID="${sub}">Sub-Heading</Type>`,
    `            <Type ID="${section}">Section</Type>`,
    '        </TypeDefinitions>',
    '        <LevelTypes>',
    '            <Folders>',
    `                <Type>${heading}</Type>`,
    '            </Folders>',
    '            <Containers>',
    `                <Type>${section}</Type>`,
    '            </Containers>',
    '            <Files>',
    `                <Type>${section}</Type>`,
    '            </Files>',
    '        </LevelTypes>',
    '    </SectionTypes>',
    labelsXml(project.labels),
    '    <StatusSettings>',
    '        <Title>Status</Title>',
    '        <DefaultStatusID>-1</DefaultStatusID>',
    '        <StatusItems>',
    '            <Status ID="-1">No Status</Status>',
    '            <Status ID="0">To Do</Status>',
    '            <Status ID="1">In Progress</Status>',
    '            <Status ID="2">First Draft</Status>',
    '            <Status ID="3">Revised Draft</Status>',
    '            <Status ID="4">Final Draft</Status>',
    '            <Status ID="5">Done</Status>',
    '        </StatusItems>',
    '    </StatusSettings>',
    '    <ProjectTargets Notify="No">',
    `        <DraftTarget Type="Words" CountIncludedOnly="Yes" CurrentCompileGroupOnly="No" Deadline="${stamp}" IgnoreDeadline="Yes">0</DraftTarget>`,
    `        <SessionTarget Type="Words" CountDraftOnly="Yes" AllowNegatives="Yes" NextResetDate="${stamp}" ResetType="Time" ResetTime="00:00" DeterminedFromDeadline="No" WritingDays="" CanWriteOnDeadlineDate="No">0</SessionTarget>`,
    `        <PreviousSession Words="0" Characters="0" Date="${stamp}"/>`,
    '    </ProjectTargets>',
    '    <PrintSettings PaperSize="612.0,792.0" LeftMargin="72.0" RightMargin="72.0" TopMargin="90.0" BottomMargin="90.0" PaperType="na-letter" Orientation="Portrait" HorizontalPagination="Clip" VerticalPagination="Auto" ScaleFactor="1.0" HorizontallyCentered="Yes" VerticallyCentered="Yes" Collates="Yes" PagesAcross="1" PagesDown="1"/>',
    '</ScrivenerProject>',
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// The package
// ---------------------------------------------------------------------------------------------

/** Build a complete Scrivener 3 project package. All paths start with `${name}.scriv/`. */
export function buildScriv(project: Project, opts: ScrivOptions): OutFile[] {
  const name = safeName(opts.name || project.name || 'Untitled');
  const pkg = `${name}.scriv`;
  const binder = buildBinder(project, opts.nodeIds);
  const files: OutFile[] = [
    { path: `${pkg}/${name}.scrivx`, data: buildScrivx(project, binder, opts.creator ?? 'ReviewStudio-1.0') },
    { path: `${pkg}/Files/version.txt`, data: SCRIV_FORMAT_VERSION },
  ];
  const seen = new Set<string>();
  const visit = (item: Item) => {
    if (seen.has(item.uuid)) throw new Error(`Duplicate binder id ${item.uuid} ("${item.title}")`);
    seen.add(item.uuid);
    const n = item.node;
    if (n) {
      const dir = `${pkg}/Files/Data/${item.uuid}`;
      if (hasText(n.paras)) files.push({ path: `${dir}/content.rtf`, data: parasToRtf(n.paras, 'inline') });
      if (n.synopsis.trim()) files.push({ path: `${dir}/synopsis.txt`, data: n.synopsis.trim() });
      if (n.notes.trim()) files.push({ path: `${dir}/notes.rtf`, data: plainTextToRtf(n.notes.trim()) });
    }
    item.children.forEach(visit);
  };
  binder.forEach(visit);
  return files;
}
