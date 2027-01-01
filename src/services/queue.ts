/** One job at a time per lane. Rows in the database say what is owed, so a restart can pick it up again. */
export function createQueue() {
  const running = new Map<string, AbortController>();
  const lanes = new Map<string, Promise<void>>();
  return {
    add(lane: string, id: string, work: (signal: AbortSignal) => Promise<void>) {
      const stop = new AbortController();
      running.set(id, stop);
      const next = (lanes.get(lane) ?? Promise.resolve()).then(async () => {
        try {
          if (!stop.signal.aborted) await work(stop.signal);
        } catch (e) {
          console.error(`${lane} ${id}:`, e);
        } finally {
          running.delete(id);
        }
      });
      lanes.set(lane, next);
    },
    cancel: (id: string) => running.get(id)?.abort(),
    has: (id: string) => running.has(id),
    busy: () => running.size > 0,
    idle: () => Promise.all(lanes.values()),
    stop: () => running.forEach((c) => c.abort()),
  };
}
export type Queue = ReturnType<typeof createQueue>;
