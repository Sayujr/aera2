// Uses the real HTML exporter (src/export/html.ts) when it exists; the other exporters are mocked.
import { describe, expect, it, vi } from 'vitest';
import { GHOST, makeProject } from './testFixtures';

vi.mock('../export/docx', () => ({ buildDocx: async () => new Uint8Array() }));
vi.mock('../export/scriv', () => ({ buildScriv: () => [] }));
vi.mock('../export/zip', () => ({ zipFiles: () => new Uint8Array() }));

import { planSend, type PlannedFile } from './plan';

describe('planSend with the real HTML exporter', () => {
  it('produces whole UTF-8 HTML documents with formatting and no ghost text', async () => {
    const { project, part } = makeProject();
    const plan = planSend(project, [part.id], { kind: 'docs' }, 'drive', { now: new Date(2026, 11, 11, 9, 5) });
    expect(plan.exportName).toBe('Part One — 2026-12-11 09:05');
    const files = plan.items.filter((i): i is PlannedFile => i.kind === 'file');
    const html = String(await files[0].build());
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toMatch(/<(em|i)>italic<\/(em|i)>/);
    expect(html).toMatch(/<(strong|b)>\s?bold<\/(strong|b)>|<(strong|b)> bold<\/(strong|b)>/);
    const compiled = planSend(project, [part.id], { kind: 'compiled', title: 'All' }, 'drive');
    const c = String(await (compiled.items[0] as PlannedFile).build());
    expect(c).toContain('<h1>All</h1>');
    expect(c).toContain('Chapter 1</h');
    for (const f of [...files, compiled.items[0] as PlannedFile]) expect(String(await f.build())).not.toContain(GHOST);
  });
});
