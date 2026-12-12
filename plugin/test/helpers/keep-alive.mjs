// The plugin's own timeout timers are unref'd so they never keep the host process alive.
// Node 22's test runner then sees an empty event loop while a test still waits on such a
// timer, and cancels the test. This keeps the loop alive until `promise` settles.
export async function keepAlive(promise) {
  const timer = setInterval(() => {}, 1_000);
  try {
    return await promise;
  } finally {
    clearInterval(timer);
  }
}
