/**
 * A session that ended, held instead of thrown. The edge answers 401 once the person's session is
 * over (idle, its absolute lifetime, a sign-out elsewhere), and the forwarder does for a token it
 * refused. The page used to reload on it, and whatever was not saved went with it. Now the request
 * that met the 401 waits here, the shell shows {@link SessionEnded}'s notice, the person signs in
 * again in a tab of its own (`/auth/renewed`), and the waiting requests are sent again: the call
 * site never sees the 401, and nothing on the page is lost.
 *
 * Only in the browser. On the server a 401 is the caller's answer, as it always was: there is no one
 * to sign in.
 *
 * *What would reverse it:* a session that cannot end while the page is open. The realm bounds every
 * session (kanzo-ui's realm.tf: idle and absolute lifetimes), so there is none.
 */

/** Where the tab that signed in again tells every page of this origin. */
export const SESSION_CHANNEL = "keasy-session";

/** Where the edge starts a sign-in that comes back to the page that announces it. */
export const SIGN_IN_AGAIN = "/api/auth/start?rd=%2Fauth%2Frenewed";

let restored: { promise: Promise<void>; resolve: () => void } | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

/** Whether the session ended and no sign-in has brought it back yet. */
export function sessionEnded(): boolean {
  return restored !== null;
}

/** For `useSyncExternalStore`. */
export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function end() {
  if (restored) return;
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  restored = { promise, resolve };
  notify();
}

/** The session is back: every request waiting on it is sent again. */
export function restoreSession() {
  if (!restored) return;
  const { resolve } = restored;
  restored = null;
  resolve();
  notify();
}

/** Until the session is back, or the caller gives up on the request. */
function until(promise: Promise<void>, signal: AbortSignal | null | undefined): Promise<void> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    });
  });
}

/**
 * `fetch`, holding a request whose session ended until it is back and then sending it again. A
 * `Request` is cloned for every attempt, so its body can be sent twice. Each attempt is the inner
 * `fetch`'s own, deadline included: the wait for a person to sign in is not a server's silence.
 */
export function sessionFetch(inner: typeof fetch): typeof fetch {
  if (typeof window === "undefined") return inner;
  return async (input, init) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    for (;;) {
      if (restored) await until(restored.promise, signal);
      const response = await inner(input instanceof Request ? input.clone() : input, init);
      if (response.status !== 401) return response;
      end();
    }
  };
}

// The tab that signed in again says so; a person who signed in some other way and comes back to
// this page is tried again too, and a request that meets 401 once more ends it again.
if (typeof window !== "undefined") {
  new BroadcastChannel(SESSION_CHANNEL).addEventListener("message", restoreSession);
  window.addEventListener("focus", restoreSession);
}
