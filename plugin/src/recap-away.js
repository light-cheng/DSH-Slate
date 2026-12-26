/**
 * Time away, for the recap capsule over Slate's icon (0.3.2; reworked in 0.3.6).
 *
 * "Away" = no window of this browser shows DSH. All windows share `localStorage('dsh-slate:recap-away')`
 * (never uploaded):
 *
 *   { v: 2, lastSeen, windows: { [id]: at } }
 *
 * - `windows`: the windows on screen, each refreshed every minute. An entry not refreshed for three
 *   minutes is a window that went without saying so; it was last seen then.
 * - `lastSeen`: when a window was last hidden, closed or reloaded.
 * - A window that is shown, or loads on screen, ends the absence: it began at the latest of those
 *   times. Three minutes or more → the capsule. With another window on screen there was no absence.
 *
 * Pure helpers; concatenated into lib/client.js and imported by tests.
 */
import { ovSessionHasSubstantiveConversation } from './ui/overlay-model.js';

const RECAP_KEY = 'dsh-slate:recap-away';
const RECAP_AWAY_MS = 3 * 60_000;
const RECAP_HEARTBEAT_MS = 60_000;
const RECAP_STALE_MS = 3 * 60_000;
const RECAP_WAIT_MS = 60_000;

const recapTime = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

/** The stored state; windows that stopped reporting are folded into `lastSeen`. */
function recapRead(storage, now) {
  const state = { v: 2, lastSeen: 0, windows: {} };
  try {
    const s = JSON.parse(storage.getItem(RECAP_KEY));
    if (s?.v !== 2) return state;
    state.lastSeen = recapTime(s.lastSeen);
    for (const [id, at] of Object.entries(s.windows || {})) {
      if (now - recapTime(at) < RECAP_STALE_MS) state.windows[id] = at;
      else state.lastSeen = Math.max(state.lastSeen, recapTime(at));
    }
  } catch {
    // No storage, or not ours: no absence is known.
  }
  return state;
}

export function createRecapTracker({
  storage = typeof localStorage === 'undefined' ? null : localStorage,
  doc = typeof document === 'undefined' ? null : document,
  win = typeof window === 'undefined' ? null : window,
  now = () => Date.now(),
  setTimer = (fn, ms) => setInterval(fn, ms),
  clearTimer = (timer) => clearInterval(timer),
} = {}) {
  const id = Math.random().toString(36).slice(2, 12);
  const listeners = new Set();
  let awayMinutes = 0;
  let timer = null; // Set while this window is on screen.

  const update = (change) => {
    const at = now();
    const state = recapRead(storage, at);
    change(state, at);
    try {
      storage.setItem(RECAP_KEY, JSON.stringify(state));
    } catch {
      // Without storage no absence is ever reported.
    }
  };
  const beat = () => update((state, at) => { state.windows[id] = at; });

  const onHidden = () => {
    if (timer === null) return; // Already hidden: closing or reloading must not move the start.
    clearTimer(timer);
    timer = null;
    update((state, at) => {
      delete state.windows[id];
      state.lastSeen = at;
    });
  };
  const onVisible = () => {
    if (timer !== null) return;
    timer = setTimer(beat, RECAP_HEARTBEAT_MS);
    awayMinutes = 0;
    update((state, at) => {
      const away = at - state.lastSeen;
      if (state.lastSeen > 0 && Object.keys(state.windows).length === 0 && away >= RECAP_AWAY_MS) awayMinutes = Math.floor(away / 60_000);
      state.windows[id] = at;
    });
    if (awayMinutes === 0) return;
    for (const fn of [...listeners]) {
      try {
        fn(awayMinutes);
      } catch {
        // One listener must not stop the others.
      }
    }
  };
  const onChange = () => (doc.hidden ? onHidden() : onVisible());

  return {
    /** Begin watching; the page may just have been opened again after a long absence. */
    start() {
      doc.addEventListener('visibilitychange', onChange);
      win.addEventListener('pagehide', onHidden);
      win.addEventListener('pageshow', onChange);
      onChange();
      return () => {
        doc.removeEventListener('visibilitychange', onChange);
        win.removeEventListener('pagehide', onHidden);
        win.removeEventListener('pageshow', onChange);
        onHidden();
      };
    },
    getAwayMinutes: () => awayMinutes,
    clearAway: () => { awayMinutes = 0; },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/**
 * Whether to show the capsule for an absence that ended at `at`: 'show'; 'wait' while the
 * page has just loaded and no sessions are known yet; 'skip' for a chat with nothing to recap;
 * 'drop' after a minute.
 */
export function recapDecide({ snapshot, sessionId, at, now }) {
  if (now - at > RECAP_WAIT_MS) return 'drop';
  if (!snapshot?.sessions?.length) return 'wait';
  return ovSessionHasSubstantiveConversation(snapshot, sessionId) ? 'show' : 'skip';
}
