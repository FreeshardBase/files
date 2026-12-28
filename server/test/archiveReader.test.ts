import { afterEach, describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import { entryStream, openArchive } from '../src/storage/archive.ts';
import type { StorageBackend } from '../src/storage/backend.ts';
import { makeZip } from './support/makeZip.ts';

// factory #137: an import stopped at shutdown destroys the entry stream it reads, while a ranged read of the archive
// may still be on its way. A read that arrives late must be dropped, not piped into the destroyed stream: `pipeline`
// would throw ERR_STREAM_UNABLE_TO_PIPE in a promise callback that no one awaits.

/** A backend holding one ZIP whose ranged reads answer after `delay` ms. */
function slowBackend(zip: Buffer) {
  const b = { delay: 0, reads: 0 };
  const backend = {
    async stat() { return { type: 'file', size: zip.length }; },
    async read(_path: string, range?: { start: number; end: number }) {
      b.reads++;
      if (b.delay) await new Promise((r) => setTimeout(r, b.delay));
      const start = range?.start ?? 0; const end = range?.end ?? zip.length - 1;
      return { stream: Readable.from([zip.subarray(start, end + 1)]), entry: { size: end - start + 1 } };
    },
  } as unknown as StorageBackend;
  return { b, backend };
}

const caught: unknown[] = [];
const onError = (e: unknown) => { caught.push(e); };
afterEach(() => {
  process.off('unhandledRejection', onError);
  process.off('uncaughtException', onError);
  caught.length = 0;
});

describe('archive reader', () => {
  it('reads an entry through the ranged reads of the backend', async () => {
    const zip = makeZip([{ name: 'a.txt', data: 'hello archive', deflate: true }]);
    const { b, backend } = slowBackend(zip);
    const archive = await openArchive(backend, '/a.zip', zip.length);
    try {
      b.delay = 5;
      const s = await entryStream(archive, archive.entries.get('a.txt')!);
      const chunks: Buffer[] = [];
      for await (const c of s) chunks.push(c as Buffer);
      expect(Buffer.concat(chunks).toString('utf8')).toBe('hello archive');
    } finally { archive.zip.close(); }
  });

  it('an entry stream destroyed before its bytes arrive leaves no unhandled error behind', async () => {
    const zip = makeZip([{ name: 'a.txt', data: 'x'.repeat(64 * 1024), deflate: true }, { name: 'b.txt', data: 'b' }]);
    const { b, backend } = slowBackend(zip);
    const archive = await openArchive(backend, '/a.zip', zip.length);
    process.on('unhandledRejection', onError);
    process.on('uncaughtException', onError);
    try {
      b.delay = 30;
      for (const name of ['a.txt', 'b.txt']) {
        const s = await entryStream(archive, archive.entries.get(name)!);
        s.on('error', () => undefined); // handled: a destroyed stream may report its own abort
        s.destroy();
        expect(s.destroyed).toBe(true);
      }
      // Longer than the late reads take to arrive.
      await new Promise((r) => setTimeout(r, 300));
      expect(caught.map((e) => (e as { code?: string }).code ?? String(e))).toEqual([]);
    } finally { archive.zip.close(); }
  });
});
