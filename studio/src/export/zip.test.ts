import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { zipFiles } from './zip';

describe('zipFiles', () => {
  it('zips nested paths and is deterministic', () => {
    const files = [
      { path: 'A.scriv/A.scrivx', data: '<x/>' },
      { path: 'A.scriv/Files/Data/X/content.rtf', data: 'García' },
      { path: 'A.scriv/bin', data: new Uint8Array([1, 2, 3]) },
    ];
    const z1 = zipFiles(files);
    const z2 = zipFiles(files);
    expect(z1).toEqual(z2);
    expect(z1[0]).toBe(0x50);
    const out = unzipSync(z1);
    expect(Object.keys(out).sort()).toEqual(['A.scriv/A.scrivx', 'A.scriv/Files/Data/X/content.rtf', 'A.scriv/bin']);
    expect(strFromU8(out['A.scriv/Files/Data/X/content.rtf'])).toBe('García');
    expect(Array.from(out['A.scriv/bin'])).toEqual([1, 2, 3]);
  });

  it('refuses paths that escape the archive', () => {
    expect(() => zipFiles([{ path: '../evil', data: 'x' }])).toThrow();
  });
});
