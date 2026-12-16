import { expect, test } from "vitest";
import { cancelQueuedGeneration, scheduleGeneration } from "../app/features/artifacts/generationScheduler";

test("two active generations, manual priority and FIFO within each priority", async () => {
  const store = {};
  const order: number[] = [];
  const releases: (() => void)[] = [];
  const tasks = [1, 1, 0, 2, 2].map((priority, index) => scheduleGeneration(store, priority, async () => {
    order.push(index);
    await new Promise<void>(resolve => releases.push(resolve));
  }));
  expect(order).toEqual([0, 1]);
  for (const index of [0, 1, 3, 4, 2]) {
    releases.shift()!();
    await tasks[index];
  }
  expect(order).toEqual([0, 1, 3, 4, 2]);
});

test("cancels a waiting job without consuming a slot or affecting another store", async () => {
  const store = {};
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const active = [1, 2].map(() => scheduleGeneration(store, 1, () => gate));
  let started = false;
  const waiting = scheduleGeneration(store, 1, async () => { started = true; }, "waiting");
  cancelQueuedGeneration(store, "waiting");
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  await expect(scheduleGeneration({}, 1, async () => 1)).resolves.toBe(1);
  release();
  await Promise.all(active);
  expect(started).toBe(false);
});
