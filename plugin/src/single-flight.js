// One run at a time per key. A second call with the same key while the first is still on
// its way gets the first call's result instead of starting a second run, so a double
// click or a retried request does not send the same prompt or start the same session twice.

/** @returns {{ run: <T>(key: string, fn: () => Promise<T>) => Promise<T>, busy: (key: string) => boolean }} */
export function createSingleFlight() {
  const inflight = new Map();
  return {
    run(key, fn) {
      const running = inflight.get(key);
      if (running) return running;
      const p = Promise.resolve().then(fn);
      inflight.set(key, p);
      p.then(() => inflight.delete(key), () => inflight.delete(key));
      return p;
    },
    busy: (key) => inflight.has(key),
  };
}
