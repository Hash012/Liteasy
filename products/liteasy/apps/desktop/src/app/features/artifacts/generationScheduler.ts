type Job = { taskId?: string; cancel: () => void; priority: number; start: () => void };
const queues = new WeakMap<object, { active: number; waiting: Job[] }>();

// One store survives rerenders. Child requests inside a job use its slot.
export function scheduleGeneration<T>(store: object, priority: number, execute: () => Promise<T>, taskId?: string): Promise<T> {
  const queue = queues.get(store) ?? { active: 0, waiting: [] as Job[] };
  queues.set(store, queue);
  return new Promise<T>((resolve, reject) => {
    const start = async () => {
      queue.active++;
      try {
        resolve(await execute());
      } catch (error) {
        reject(error);
      } finally {
        queue.active--;
        queue.waiting.shift()?.start();
      }
    };
    if (queue.active < 2) void start();
    else {
      queue.waiting.push({ priority, start, taskId, cancel: () => reject(new DOMException("任务已取消", "AbortError")) });
      queue.waiting.sort((a, b) => b.priority - a.priority);
    }
  });
}

export function cancelQueuedGeneration(store: object, taskId: string) {
  const queue = queues.get(store);
  if (!queue) return;
  queue.waiting = queue.waiting.filter(job => {
    if (job.taskId !== taskId) return true;
    job.cancel();
    return false;
  });
}
