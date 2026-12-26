import { expect, test, vi } from "vitest";
import { createPreviewResourceCache } from "../app/features/resource-links/previewResource";

test("an immediate StrictMode unmount cancels the pending load without leaving an unhandled rejection", async () => {
  const cache = createPreviewResourceCache<string>(2, 256, value => value.length);
  const load = vi.fn(async () => "ready");
  const controller = new AbortController();
  const first = cache.acquire("pdf", load, controller.signal);
  controller.abort();
  await expect(first.promise).rejects.toMatchObject({ name: "AbortError" });
  expect(load).not.toHaveBeenCalled();
  const next = cache.acquire("pdf", load);
  await expect(next.promise).resolves.toBe("ready");
  expect(load).toHaveBeenCalledTimes(1);
  next.release();
  cache.clear();
});

test("abandoning a preview leaves other readers subscribed to the original result or error", async () => {
  const cache = createPreviewResourceCache<string>(2, 256, value => value.length);
  const load = vi.fn(async () => { throw new Error("read failed"); });
  const controller = new AbortController();
  const first = cache.acquire("same", load, controller.signal);
  const second = cache.acquire("same", load);
  controller.abort();
  await expect(first.promise).rejects.toMatchObject({ name: "AbortError" });
  await expect(second.promise).rejects.toThrow("read failed");
  expect(load).toHaveBeenCalledTimes(1);
  second.release();
});
