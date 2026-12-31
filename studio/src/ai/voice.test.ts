import { describe, expect, it, vi } from 'vitest';

describe('claude.ai dictation', () => {
  it('a second session hears each phrase once', async () => {
    const subs = { p: new Set<(e: unknown) => void>(), f: new Set<(e: unknown) => void>(), s: new Set<(e: unknown) => void>() };
    const on = (k: 'p' | 'f' | 's') => (f: (e: unknown) => void) => {
      subs[k].add(f);
      return () => void subs[k].delete(f);
    };
    const say = (k: 'p' | 'f' | 's', e: unknown) => [...subs[k]].forEach(f => f(e));
    const d = { onPartial: on('p'), onFinal: on('f'), onState: on('s'), start: async () => say('s', { state: 'listening' }), stop: async () => say('s', { state: 'idle' }) };
    (globalThis as Record<string, unknown>).claude = { use: async () => d };
    vi.resetModules();
    const { prepareDictation, startDictation } = await import('./voice');
    prepareDictation();
    await new Promise(r => setTimeout(r, 0));
    const got: string[] = [];
    const ends: string[] = [];
    for (const n of [1, 2]) {
      const s = startDictation({ onPartial: () => {}, onFinal: t => got.push(n + t), onEnd: r => ends.push(n + r) })!;
      await new Promise(r => setTimeout(r, 0));
      say('f', { text: 'hello' });
      await s.stop();
    }
    expect(got).toEqual(['1hello', '2hello']);
    expect(ends).toEqual(['1stopped', '2stopped']);
    delete (globalThis as Record<string, unknown>).claude;
  });
});
