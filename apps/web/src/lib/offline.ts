import { create } from "zustand";

export const OFFLINE_KEY = "pstash.strictOffline.v1";
export const OFFLINE_MESSAGE = "Strict offline mode is on. Change it in Settings → General to connect.";

function readPreference(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(OFFLINE_KEY) === "true";
  } catch {
    return false;
  }
}

// Read before the first render so startup effects see the saved policy.
export const useStrictOffline = create<boolean>(() => readPreference());
export const isStrictOffline = useStrictOffline.getState;

export function setStrictOffline(enabled: boolean): boolean {
  useStrictOffline.setState(enabled, true);
  try {
    window.localStorage.setItem(OFFLINE_KEY, String(enabled));
    return true;
  } catch {
    // Keep the policy active for this session even if persistence is unavailable.
    return false;
  }
}

export function syncOfflinePreference(event: StorageEvent): void {
  if (event.key === OFFLINE_KEY && event.storageArea === window.localStorage) {
    useStrictOffline.setState(readPreference(), true);
  }
}

export function requireOnline(): void {
  if (isStrictOffline()) throw new Error(OFFLINE_MESSAGE);
}

// A transport can outlive its settings panel. Check at dispatch, including retries.
let pending = new AbortController();
useStrictOffline.subscribe((offline) => {
  if (offline) pending.abort();
  else pending = new AbortController();
});

export const workbenchFetch: typeof fetch = async (input, init) => {
  requireOnline();
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return fetch(input, {
    ...init,
    signal: signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([pending.signal, signal])
      : signal ?? pending.signal,
  });
};
