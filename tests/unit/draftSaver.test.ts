import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Draft } from "../../src/shared/types";
import { DraftSaver, readBackup } from "../../src/web/draftSaver";

const draft = (review: string): Draft => ({
  addToDiary: false, watchDate: null, rewatch: false, rewatchTouched: false,
  rating: null, like: false, review, spoilers: false, tags: [],
});

let data: Map<string, string>;
const storage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
};

beforeEach(() => {
  data = new Map();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("backs up at once, then sends only the latest draft", async () => {
  const send = vi.fn(async () => {});
  const saver = new DraftSaver(1, send, () => {}, storage);
  saver.change(draft("a"));
  saver.change(draft("ab"));
  expect(readBackup(1, storage)?.review).toBe("ab");
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(send.mock.calls).toEqual([[draft("ab")]]);
  expect(readBackup(1, storage)).toBeNull();
});

it("never overlaps requests, and sends changes made during one", async () => {
  const release: (() => void)[] = [];
  const sent: string[] = [];
  const saver = new DraftSaver(1, (d) => (sent.push(d.review), new Promise((r) => release.push(r))), () => {}, storage);
  saver.change(draft("one"));
  const first = saver.flush();
  saver.change(draft("two"));
  const second = saver.flush();
  expect(sent).toEqual(["one"]);
  release[0]!();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual(["one", "two"]);
  release[1]!();
  expect(await Promise.all([first, second])).toEqual([true, true]);
});

it("keeps the backup and retries when the server is down", async () => {
  let down = true;
  const states: string[] = [];
  const send = vi.fn(async () => {
    if (down) throw new Error("down");
  });
  const saver = new DraftSaver(1, send, (s) => states.push(s), storage);
  saver.change(draft("kept"));
  expect(await saver.flush()).toBe(false);
  expect(readBackup(1, storage)?.review).toBe("kept");
  down = false;
  await vi.advanceTimersByTimeAsync(5000);
  expect(readBackup(1, storage)).toBeNull();
  expect(states).toEqual(["saving", "error", "saving", "saved"]);
});
