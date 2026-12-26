import { afterEach, expect, it, vi } from 'vitest';
import { gemini } from '../src/server/extract.js';

afterEach(() => vi.unstubAllGlobals());
const answer = (items: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items }) }] } }] }));
/** A model that accepts the request and never answers: the fetch ends only when its signal does. */
const hang = (init: RequestInit) => new Promise<Response>((_, no) => init.signal!.addEventListener('abort', () => no(init.signal!.reason)));

it('moves on to the next model when one goes quiet', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => { asked.push(url); return asked.length === 1 ? hang(init) : Promise.resolve(answer([{ task: 'Add labels', quote: 'no axis labels' }])); });
  expect(await gemini('k', ['a', 'b'], 30).extract('no axis labels', 's')).toEqual([{ task: 'Add labels', quote: 'no axis labels' }]);
  expect(asked).toHaveLength(2);
});

it('fails, instead of waiting for ever, when every model is quiet', async () => {
  vi.stubGlobal('fetch', (_: string, init: RequestInit) => hang(init));
  await expect(gemini('k', ['a', 'b'], 30).extract('x', 's')).rejects.toThrow();
});
