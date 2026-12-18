import { expect, test } from "@playwright/test";
import {
  flushPendingWrites,
  setItemDebounced,
  setItemImmediate,
  setJSONDebounced,
} from "@/lib/local-storage-debounce";

const writes: [string, string][] = [];
const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

test.beforeEach(() => {
  writes.length = 0;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { setItem: (key: string, value: string) => writes.push([key, value]) },
  });
});

test.afterEach(() => {
  flushPendingWrites();
  if (storage) Object.defineProperty(globalThis, "localStorage", storage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

test("flushing persists the latest value for each pending key exactly once", () => {
  setItemDebounced("panel", "first");
  setItemDebounced("panel", "last");
  setJSONDebounced("rules", [{ id: "rule" }]);
  expect(writes).toEqual([]);
  flushPendingWrites();
  flushPendingWrites();
  expect(writes).toEqual([["panel", "last"], ["rules", '[{"id":"rule"}]']]);
});

test("an immediate write supersedes a pending value without dropping other keys", async () => {
  setItemDebounced("objects", "old", 0);
  setItemDebounced("other", "new", 0);
  expect(setItemImmediate("objects", "new")).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushPendingWrites();
  expect(writes).toEqual([["objects", "new"], ["other", "new"]]);
});
