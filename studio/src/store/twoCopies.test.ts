import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Para, Project } from '../model/types';
import { walk } from '../model/util';

/**
 * Two open copies of Escritoire (a Mac and a phone) on one slow claude.ai store: the real store,
 * merge and storage code, with only the database made up. What is typed must never disappear.
 */

vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {}, del: async () => {} }));

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

class FakeDb {
  docs = new Map<string, Record<string, unknown>>();
  leases = new Map<string, { h: string; t: number }>();
  delay = 1;
  fail: ((op: string, path: string) => boolean) | null = null;
  private async go(op: string, path: string) {
    await wait(Math.random() * this.delay);
    if (this.fail?.(op, path)) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
  }
  doc = (path: string) => ({
    get: async () => {
      await this.go('get', path);
      const d = this.docs.get(path);
      return { id: path.split('/').pop()!, exists: !!d, data: () => d, metadata: { fromCache: false } };
    },
    set: async (d: Record<string, unknown>) => {
      if (new TextEncoder().encode(JSON.stringify(d)).length > 256 * 1024) throw Object.assign(new Error('too big'), { code: 'invalid_argument' });
      const copy = structuredClone(d);
      await this.go('set', path);
      this.docs.set(path, copy);
    },
    delete: async () => {
      await this.go('delete', path);
      this.docs.delete(path);
    },
    acquire: async (o: { holder: string; ttlMs?: number }) => {
      await this.go('acquire', path);
      const l = this.leases.get(path);
      if (l && l.h !== o.holder && l.t > Date.now()) return { acquired: false };
      this.leases.set(path, { h: o.holder, t: Date.now() + (o.ttlMs === 1000 ? 5 : (o.ttlMs ?? 30000)) });
      return { acquired: true };
    },
  });
  collection = () => ({ get: async () => ({ docs: [] }), doc: this.doc, onSnapshot: () => () => {} });
}

let db: FakeDb;
beforeEach(() => {
  db = new FakeDb();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  (globalThis as Record<string, unknown>).claude = { use: async (n: string) => (n === 'db' ? db : n === 'user' ? { id: async () => 'u1' } : null) };
});

/** A fresh copy of the whole app's store, as another device would load it. */
async function device() {
  vi.resetModules();
  const m = await import('./store');
  const s = m.store;
  await s.load();
  return s;
}
type S = Awaited<ReturnType<typeof device>>;
const P = (t: string): Para => ({ runs: t ? [{ text: t }] : [], level: 0, ghost: '' });
const docs = (p: Project) => {
  const out: { id: string; title: string; text: string; trashed: boolean }[] = [];
  const go = (ns: Project['root'], trashed: boolean) =>
    ns.forEach(n => {
      out.push({ id: n.id, title: n.title, text: n.paras.map(x => x.runs.map(r => r.text).join('')).join('\n'), trashed });
      go(n.children, trashed || n.special === 'trash');
    });
  go(p.root, false);
  return out;
};
const textOf = (s: S, id: string) => docs(s.project).find(d => d.id === id)?.text ?? '';
const type = (s: S, id: string, t: string) => {
  // As the editor does: the cards under the paragraph stay.
  const memos = s.node(id)?.paras.flatMap(p => p.memos ?? []) ?? [];
  s.setParas(id, [memos.length ? { ...P(t), memos } : P(t)], 'pane');
};
const allText = (p: Project) => {
  const cards: string[] = [];
  walk(p.root, n => n.paras.forEach(x => x.memos?.forEach(m => m.para && cards.push(m.para.runs.map(r => r.text).join('')))));
  return docs(p).map(d => d.text).join('\n') + '\n' + cards.join('\n');
};
/** Let both save, look, and settle. */
async function settle(...ss: S[]) {
  for (let i = 0; i < 4; i++) for (const s of ss) {
    await s.saveNow();
    await s.pullOutside();
  }
}
async function start() {
  const mac = await device();
  const p = await mac.createProject('paper', 'Chapter');
  const a = mac.addNode('doc', undefined, { title: 'A', paras: [P('one')] }).id;
  const b = mac.addNode('doc', undefined, { title: 'B', paras: [P('bee')] }).id;
  await mac.saveNow();
  const phone = await device();
  await phone.switchProject(p.id);
  return { mac, phone, a, b, pid: p.id };
}

describe('two open copies', () => {
  it('saving at the same moment keeps both devices’ work', async () => {
    const { mac, phone, a, b } = await start();
    type(mac, a, 'one mac');
    type(phone, b, 'bee phone');
    await Promise.all([mac.saveNow(), phone.saveNow()]);
    await settle(mac, phone);
    for (const s of [mac, phone]) {
      expect(textOf(s, a)).toBe('one mac');
      expect(textOf(s, b)).toBe('bee phone');
    }
  });

  it('words typed while a save is under way are not taken back by the other device', async () => {
    const { mac, phone, a, b } = await start();
    db.delay = 8;
    type(mac, a, 'one two');
    const saving = mac.saveNow();
    await wait(6);
    type(mac, a, 'one two three');
    await saving;
    type(phone, b, 'bee phone');
    await phone.saveNow();
    await mac.pullOutside();
    expect(textOf(mac, a)).toBe('one two three');
    await settle(mac, phone);
    expect(textOf(phone, a)).toBe('one two three');
    expect(textOf(mac, b)).toBe('bee phone');
  });

  it('coming back to a project opens what the other device wrote, even the synced one', async () => {
    const { mac, phone, a, pid } = await start();
    await mac.setSyncProject(pid);
    const other = await mac.createProject('paper', 'Other');
    expect(mac.project.id).toBe(other.id);
    type(phone, a, 'a whole chapter from the phone');
    await phone.saveNow();
    await mac.switchProject(pid);
    expect(textOf(mac, a)).toBe('a whole chapter from the phone');
    mac.addNode('doc', undefined, { title: 'New' });
    await settle(mac, phone);
    expect(textOf(phone, a)).toBe('a whole chapter from the phone');
  });

  it('a save that fails is kept, said, and tried again; and the project stays open', async () => {
    const { mac, phone, a, b, pid } = await start();
    const other = mac.library.find(m => m.id !== pid)!.id;
    db.fail = op => op === 'set';
    type(mac, a, 'written offline');
    expect(await mac.saveNow()).toBe(false);
    expect(mac.saveError).toBeTruthy();
    expect(await mac.switchProject(other)).toBe(false);
    expect(mac.project.id).toBe(pid);
    db.fail = null;
    type(phone, b, 'meanwhile');
    await phone.saveNow();
    await settle(mac, phone);
    expect(textOf(phone, a)).toBe('written offline');
    expect(textOf(mac, b)).toBe('meanwhile');
    expect(mac.saveError).toBe('');
  });

  it('a long project cut off in the middle of a save stays whole, and an unreadable one is not written over', async () => {
    const { mac, phone, a, b } = await start();
    const long = 'word '.repeat(120_000);
    type(mac, a, long);
    expect(await mac.saveNow()).toBe(true);
    let n = 0;
    db.fail = (op, path) => op === 'set' && path.includes('project:') && ++n > 1;
    type(mac, a, long + 'more');
    expect(await mac.saveNow()).toBe(false);
    db.fail = null;
    await phone.pullOutside();
    expect(textOf(phone, a)).toBe(long);
    // Now a piece goes missing altogether.
    await mac.saveNow();
    const pieces = [...db.docs.keys()].filter(k => /project:.*~/.test(k));
    expect(pieces).toHaveLength(2); // nothing left over from the save that was cut off
    const piece = pieces[0];
    const kept = db.docs.get(piece)!;
    db.docs.delete(piece);
    type(phone, b, 'phone');
    expect(await phone.saveNow()).toBe(false);
    db.docs.set(piece, kept);
    await settle(phone, mac);
    expect(textOf(phone, a)).toBe(long + 'more');
    expect(textOf(mac, b)).toBe('phone');
  }, 20000);

  it('stores long text in scripts that take three bytes a letter', async () => {
    const { mac, phone, a } = await start();
    const ml = 'മലയാളം “എഴുത്ത്” '.repeat(20_000);
    type(mac, a, ml);
    expect(await mac.saveNow()).toBe(true);
    await phone.pullOutside();
    expect(textOf(phone, a)).toBe(ml);
  }, 20000);

  it('moves, the Trash, renames, labels and targets travel', async () => {
    const { mac, phone, a, b, pid } = await start();
    phone.toTrash(b);
    phone.update(a, { title: 'A, renamed', labelId: 1 });
    await phone.renameProject(pid, 'Chapter two');
    phone.patchProject({ plan: { when: '', what: 'next', docId: a, start: '', made: '' } });
    await phone.saveNow();
    type(mac, a, 'one letter');
    await settle(mac, phone);
    for (const s of [mac, phone]) {
      expect(s.project.name).toBe('Chapter two');
      expect(s.inTrash(b)).toBe(true);
      expect(s.node(a)!.title).toBe('A, renamed');
      expect(s.node(a)!.labelId).toBe(1);
      expect(s.project.plan?.what).toBe('next');
      expect(textOf(s, a)).toBe('one letter');
      expect(s.library.find(m => m.id === pid)!.name).toBe('Chapter two');
    }
  });

  it('binder undo leaves what arrived from the other device', async () => {
    const { mac, phone, a } = await start();
    mac.update(a, { title: 'Oops' });
    const n = phone.addNode('doc', undefined, { title: 'From the phone', paras: [P('phone words')] });
    await phone.saveNow();
    await mac.saveNow();
    expect(textOf(mac, n.id)).toBe('phone words');
    mac.undoTree();
    expect(mac.node(a)!.title).toBe('A');
    expect(textOf(mac, n.id)).toBe('phone words');
    await settle(mac, phone);
    expect(textOf(phone, n.id)).toBe('phone words');
  });

  it('both days’ words are added up, once', async () => {
    const { mac, phone } = await start();
    const day = (s: S, add: number) => {
      s.project.stats ??= { days: {} };
      const d = (s.project.stats.days['2026-12-31'] ??= { docs: {}, rev: 0, min: 0, sess: 0 });
      d.add = (d.add ?? 0) + add;
      s.patchProject({});
    };
    day(mac, 100);
    await settle(mac, phone);
    day(mac, 50);
    day(phone, 30);
    await settle(mac, phone);
    await settle(phone, mac);
    for (const s of [mac, phone]) expect(s.project.stats!.days['2026-12-31'].add).toBe(180);
  });

  it('a closed project: an edit works on the latest copy, and a deleted one can be brought back', async () => {
    const { mac, phone, a, pid } = await start();
    await mac.switchProject(mac.library.find(m => m.id !== pid)!.id);
    type(phone, a, 'phone text');
    await phone.saveNow();
    await mac.editProject(pid, p => void (p.root[0].notes = 'from the assistant'));
    await settle(phone);
    expect(textOf(phone, a)).toBe('phone text');
    expect(phone.project.root[0].notes).toBe('from the assistant');
    await mac.addProject({ ...structuredClone(phone.project), id: 'EXTRA', name: 'Extra' });
    expect(await mac.deleteProject('EXTRA')).toBe(true);
    expect(mac.library.some(m => m.id === 'EXTRA')).toBe(false);
    expect((await mac.removedProjects())[0].name).toBe('Extra');
    await mac.restoreRemoved('EXTRA');
    expect(allText((await mac.loadProject('EXTRA'))!)).toContain('phone text');
    await expect(mac.addProject({ ...structuredClone(phone.project) })).rejects.toThrow(/already here/);
  });

  it('claude.ai not answering is said, never mistaken for an empty library', async () => {
    const { a } = await start();
    void a;
    (globalThis as Record<string, unknown>).claude = { use: async (n: string) => (n === 'user' ? { id: async () => 'u1' } : { ...db, doc: () => ({ get: async () => ({ exists: false, metadata: { fromCache: true }, data: () => undefined }) }) }) };
    const s = await device();
    expect(s.loadFailed).toBe(true);
    expect(await s.saveNow()).toBe(false);
  }, 20000);

  it('phone → claude.ai app → folder → Mac app, and back, with typing during the syncs and a project not open in between', async () => {
    const { mac: app, phone, a, b, pid } = await start();
    const { createMemoryAdapter } = await import('../sync/memoryAdapter');
    const { emptyState, syncLibrary } = await import('../sync/library');
    const { storeHost } = await import('../sync/storeHost');
    const folder = createMemoryAdapter();
    const slow = { ...folder, read: async (x: string) => (await wait(4), folder.read(x)), write: async (x: string, d: string | Uint8Array) => (await wait(4), folder.write(x, d)) };
    // The Mac app has a store of its own.
    const claudeDb = db;
    db = new FakeDb();
    const mac = await device();
    const own = db;
    void own;
    void claudeDb;
    const sa = emptyState();
    const sm = emptyState();
    const both = async () => {
      for (let i = 0; i < 3; i++) {
        await app.pullOutside();
        const r1 = await syncLibrary(slow, storeHost(app, 'claude.ai app'), sa);
        const r2 = await syncLibrary(slow, storeHost(mac, 'Mac app'), sm);
        expect([...r1.errors, ...r2.errors]).toEqual([]);
        await phone.pullOutside();
      }
    };
    await both();
    await mac.switchProject(pid);
    // The app in between has another project open.
    await app.switchProject(app.library.find(m => m.id !== pid)!.id);
    type(phone, a, 'from the phone');
    type(mac, b, 'from the mac');
    await phone.saveNow();
    await both();
    await phone.saveNow();
    for (const s of [phone, mac]) {
      expect(textOf(s, a)).toBe('from the phone');
      expect(textOf(s, b)).toBe('from the mac');
    }
    // Typing on the Mac while the phone's next change is being brought in.
    type(phone, a, 'from the phone, more');
    await phone.saveNow();
    await app.pullOutside();
    await syncLibrary(slow, storeHost(app, 'claude.ai app'), sa);
    const going = syncLibrary(slow, storeHost(mac, 'Mac app'), sm);
    await wait(3);
    type(mac, b, 'from the mac, typed meanwhile');
    await going;
    expect(textOf(mac, b)).toBe('from the mac, typed meanwhile');
    await both();
    for (const s of [phone, mac]) {
      expect(textOf(s, a)).toBe('from the phone, more');
      expect(textOf(s, b)).toBe('from the mac, typed meanwhile');
      expect(docs(s.project).some(d => d.title.includes('another device'))).toBe(false);
    }
  }, 20000);

  it('forty random minutes on two devices with a flaky store: every word typed is still there, in both, and they agree', async () => {
    for (let round = 0; round < Number(process.env.ROUNDS ?? 4); round++) {
      db = new FakeDb();
      const { mac, phone, a, b } = await start();
      db.delay = 3;
      db.fail = () => Math.random() < 0.02;
      const words: string[] = [];
      const ids = [a, b];
      let n = 0;
      const act = (s: S) => {
        const x = Math.random();
        const id = ids[Math.floor(Math.random() * ids.length)];
        if (!s.node(id)) return;
        if (x < 0.7) {
          const w = `w${round}x${n++}`;
          words.push(w);
          type(s, id, textOf(s, id) + ' ' + w);
        } else if (x < 0.78) ids.push(s.addNode('doc', undefined, { title: 'D' + n, paras: [P('w' + round + 'n' + n)] }).id) && words.push('w' + round + 'n' + n++);
        else if (x < 0.84) s.toTrash(id);
        else if (x < 0.9) s.moveNode(id, s.project.root[0].id, 'in');
        else if (x < 0.94) s.update(id, { title: 'T' + n++ });
        else if (!s.canUndoTree().startsWith('add')) s.undoTree(); // undoing “add” is meant to take the document away
      };
      const live = async (s: S) => {
        for (let i = 0; i < 40; i++) {
          act(s);
          if (Math.random() < 0.4) void s.saveNow();
          if (Math.random() < 0.2) void s.pullOutside();
          await wait(Math.random() * 6);
        }
      };
      await Promise.all([live(mac), live(phone)]);
      db.fail = null;
      await settle(mac, phone);
      await settle(phone, mac);
      const [x, y] = [mac, phone].map(s => allText(s.project));
      for (const w of words) {
        expect(x, `mac lost ${w}`).toMatch(new RegExp(`\\b${w}\\b`));
        expect(y, `phone lost ${w}`).toMatch(new RegExp(`\\b${w}\\b`));
      }
      expect(docs(mac.project)).toEqual(docs(phone.project));
      const ids2: string[] = [];
      walk(mac.project.root, k => void ids2.push(k.id));
      expect(new Set(ids2).size).toBe(ids2.length);
    }
  }, 60000);
});
