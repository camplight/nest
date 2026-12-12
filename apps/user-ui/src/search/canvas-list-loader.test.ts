import {describe, expect, it, vi} from 'vitest';
import {createCanvasListLoader} from './canvas-list-loader';
import type {SearchCanvas} from './search-model';

const deferred = <T,>() => { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const canvas = (id: string, name: string): SearchCanvas => ({id, name, updatedAt: 1});

describe('search canvas list loader', () => {
  it('fetches again on every open, one fetch at a time, so renamed and deleted canvases catch up', async () => {
    const first = deferred<SearchCanvas[]>();
    const fetch = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce([canvas('b', 'Renamed')]);
    const set = vi.fn();
    const loader = createCanvasListLoader(fetch, set);
    loader.load(); loader.load();
    expect(fetch).toHaveBeenCalledTimes(1);
    first.resolve([canvas('a', 'Launch'), canvas('b', 'Old name')]); await flush();
    expect(set).toHaveBeenLastCalledWith([canvas('a', 'Launch'), canvas('b', 'Old name')]);
    loader.load(); await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenLastCalledWith([canvas('b', 'Renamed')]);
  });

  it('a failed fetch keeps the last good list and the next open tries again', async () => {
    const fetch = vi.fn().mockResolvedValueOnce([canvas('a', 'Launch')]).mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce([]);
    const set = vi.fn();
    const loader = createCanvasListLoader(fetch, set);
    loader.load(); await flush();
    loader.load(); await flush();
    expect(set).toHaveBeenCalledTimes(1);
    loader.load(); await flush();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(set).toHaveBeenLastCalledWith([]);
  });

  it('reset (sign-out) clears the list and drops a reply still in flight', async () => {
    const late = deferred<SearchCanvas[]>();
    const fetch = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValueOnce([canvas('n', 'Next person')]);
    const set = vi.fn();
    const loader = createCanvasListLoader(fetch, set);
    loader.load();
    loader.reset();
    expect(set).toHaveBeenLastCalledWith(null);
    // The next person signs in and opens search before the old reply lands.
    loader.load();
    expect(fetch).toHaveBeenCalledTimes(2);
    late.resolve([canvas('p', 'Previous person')]); await flush();
    expect(set).not.toHaveBeenCalledWith([canvas('p', 'Previous person')]);
    expect(set).toHaveBeenLastCalledWith([canvas('n', 'Next person')]);
  });
});
