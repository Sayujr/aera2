import { describe, expect, it } from 'vitest';
import { fresh, toRelay, type Presence } from './presence';

const P = (session: string, origin: 'db' | 'folder', ago: number, doc = 'd1'): Presence => ({ session, device: 'x', project: 'p', doc, at: 1_000_000 - ago, origin });

describe('who is editing where', () => {
  it('a record counts while it is recent and names a document', () => {
    expect(fresh(P('a', 'db', 5_000), 1_000_000)).toBe(true);
    expect(fresh(P('a', 'db', 130_000), 1_000_000)).toBe(false);
    expect(fresh(P('a', 'db', 5_000, ''), 1_000_000)).toBe(false);
  });
  it('the go-between passes each side on once: not its own, not back where it came from, not stale', () => {
    const heardInFolder = [P('mac', 'folder', 3_000), P('phone', 'db', 3_000), P('me', 'db', 1_000), P('old', 'folder', 500_000)];
    expect(toRelay(heardInFolder, 'folder', 'me', 1_000_000).map(p => p.session)).toEqual(['mac']);
    const heardOnClaude = [P('phone', 'db', 3_000), P('mac', 'folder', 3_000), P('me', 'db', 1_000)];
    expect(toRelay(heardOnClaude, 'db', 'me', 1_000_000).map(p => p.session)).toEqual(['phone']);
  });
});
