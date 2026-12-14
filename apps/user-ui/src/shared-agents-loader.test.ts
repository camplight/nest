import {describe, expect, it, vi} from 'vitest';
import {createRetryingLoader, createSharedAgentsLoader} from './shared-agents-loader';

const deferred = <T,>() => { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('shared agents loader', () => {
  it('runs one load at a time and skips once loaded', async () => {
    const first = deferred<{name: string; owner: string}[]>();
    const fetch = vi.fn(() => first.promise), loaded = vi.fn();
    const loader = createSharedAgentsLoader(fetch, loaded, () => {});
    loader.load(false); loader.load(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    first.resolve([{name: 'Maria assistant', owner: 'Maria'}]); await flush();
    expect(loaded).toHaveBeenCalledWith([{name: 'Maria assistant', owner: 'Maria'}]);
    loader.load(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not cache a failure: the next load tries again', async () => {
    const warn = vi.fn(), loaded = vi.fn();
    const fetch = vi.fn().mockRejectedValueOnce(new Error('401')).mockResolvedValueOnce([]);
    const loader = createSharedAgentsLoader(fetch, loaded, warn);
    loader.load(false); await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(loaded).not.toHaveBeenCalled();
    loader.load(false); await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(loaded).toHaveBeenCalledWith([]);
  });
  it('reset (sign-out) drops an answer still in flight and allows a fresh load', async () => {
    const old = deferred<{name: string; owner: string}[]>();
    const fetch = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce([{name: 'B', owner: 'Bob'}]);
    const loaded = vi.fn();
    const loader = createSharedAgentsLoader(fetch, loaded, () => {});
    loader.load(false);
    loader.reset();
    loader.load(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    old.resolve([{name: 'A', owner: 'Alice'}]); await flush();
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(loaded).toHaveBeenCalledWith([{name: 'B', owner: 'Bob'}]);
  });
});

describe('retrying loader (the service agent)', () => {
  it('a failed cold-start fetch is tried again on the next need, until one answers', async () => {
    const warn = vi.fn(), loaded = vi.fn();
    const fetch = vi.fn().mockRejectedValueOnce(new Error('502')).mockResolvedValueOnce({name: 'Switchyard'});
    const loader = createRetryingLoader<{name: string | null}>(fetch, loaded, 'the service agent', warn);
    loader.load(false); await flush();
    expect(warn).toHaveBeenCalledWith('Could not load the service agent', expect.any(Error));
    // Opening the picker or search again asks once more.
    loader.load(false); await flush();
    expect(loaded).toHaveBeenCalledWith({name: 'Switchyard'});
    loader.load(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
