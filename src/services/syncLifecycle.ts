// Track whole syncs, including the gaps between courses and database batches.
const active = new Set<Promise<unknown>>();
let stopping = false;

export function isStopping() {
  return stopping;
}

export function activeSyncCount() {
  return active.size;
}

export function startSync<T>(run: () => Promise<T>): Promise<T> | undefined {
  if (stopping) return;
  const job = run().finally(() => active.delete(job));
  active.add(job);
  return job;
}

export async function drainSyncs() {
  stopping = true;
  // The original callers handle errors. One failure must not interrupt other jobs.
  await Promise.allSettled(active);
}
