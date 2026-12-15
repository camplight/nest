import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLatestSaver, createTrailingCommit } from "./look-commit";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("createTrailingCommit", () => {
  it("commits only the last of several changes after 120 ms", () => {
    const commit = vi.fn();
    const debounced = createTrailingCommit(commit, 120);
    debounced.push("#111111"); vi.advanceTimersByTime(100);
    debounced.push("#222222"); vi.advanceTimersByTime(100);
    expect(commit).not.toHaveBeenCalled();
    debounced.push("#333333"); vi.advanceTimersByTime(120);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith("#333333");
    expect(debounced.hasPending()).toBe(false);
  });
  it("flushes at once (blur or unmount) and never commits twice", () => {
    const commit = vi.fn();
    const debounced = createTrailingCommit(commit, 120);
    debounced.push("#abcdef");
    expect(debounced.hasPending()).toBe(true);
    debounced.flush();
    expect(commit).toHaveBeenCalledWith("#abcdef");
    vi.advanceTimersByTime(500); debounced.flush();
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

describe("createLatestSaver", () => {
  it("runs one save at a time and sends only the newest queued value", async () => {
    const resolvers: Array<() => void> = [];
    const save = vi.fn((_: string) => new Promise<void>(resolve => { resolvers.push(resolve); }));
    const onIdle = vi.fn();
    const saver = createLatestSaver(save, { onError: vi.fn(), onIdle });
    void saver.request("a");
    void saver.request("b"); void saver.request("c");
    expect(save).toHaveBeenCalledTimes(1);
    resolvers[0](); await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("c");
    expect(onIdle).not.toHaveBeenCalled();
    resolvers[1](); await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(saver.isRunning()).toBe(false);
  });
  it("drops the queue on failure", async () => {
    const onError = vi.fn();
    const save = vi.fn().mockRejectedValueOnce(new Error("no"));
    const saver = createLatestSaver(save, { onError });
    void saver.request("a"); void saver.request("b");
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(saver.isRunning()).toBe(false);
  });
});
