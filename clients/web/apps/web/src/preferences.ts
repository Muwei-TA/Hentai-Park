import {
  createContext, createElement, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode,
} from 'react';
import { preferenceDefaults } from '@hentai-park/domain-model';
import { api } from './api.js';
import { errorMessage } from './page-ui.js';

type PreferencesSnapshot = Awaited<ReturnType<typeof api.settings>>;
type Settings = PreferencesSnapshot['settings'];

export const PreferenceSettingsContext = createContext<Settings>(preferenceDefaults);
const PreferencesContext = createContext<ReturnType<typeof usePreferenceState> | undefined>(undefined);

export function PreferencesProvider({ children, initial }: { children: ReactNode; initial: PreferencesSnapshot }) {
  const value = usePreferenceState(initial);
  return createElement(PreferencesContext.Provider, { value }, children);
}

export function usePreferences() {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error('PreferencesProvider is required');
  return value;
}

function usePreferenceState(initial: PreferencesSnapshot) {
  const [settings, setSettings] = useState<Settings>(() => ({ ...preferenceDefaults, ...initial.settings }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const snapshot = useRef(initial);
  const pending = useRef<Settings[]>([]);
  const queue = useRef(Promise.resolve());
  const session = useRef<AbortController | undefined>(undefined);
  const flushReload = useRef<() => void>(() => {});

  // Only confirmed settings can change privacy gates. Keep later local edits visible
  // if a read or a previous save completes while the user is still making changes.
  const renderSettings = useCallback(() => {
    setSettings(Object.assign({}, preferenceDefaults, snapshot.current.settings, ...pending.current));
    setBusy(pending.current.length > 0);
  }, []);

  const recheckAfterUnlock = useCallback(async () => {
    // A read begun before locking cannot vouch for the current privacy policy.
    const value = await api.settings(true);
    if (session.current?.signal.aborted) return false;
    if (value.version >= snapshot.current.version) {
      snapshot.current = value;
      renderSettings();
    }
    if (snapshot.current.settings.ageConfirmed !== true) {
      window.dispatchEvent(new Event('hp:recheck-session'));
      return false;
    }
    return true;
  }, [renderSettings]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    const { signal } = controller;
    let reading = false;
    let requestedVersion = 0;

    // Collapse a PATCH and its SSE echo. Unversioned invalidations always need a
    // fresh read, even if they arrive in the middle of a save or an earlier read.
    const reload = async () => {
      if (signal.aborted || reading || pending.current.length) return;
      if (requestedVersion <= snapshot.current.version) return;
      requestedVersion = 0;
      reading = true;
      try {
        const value = await api.settings();
        if (!signal.aborted && value.version >= snapshot.current.version) {
          snapshot.current = value;
          renderSettings();
          setError('');
        }
      } catch (reason) {
        if (!signal.aborted) setError(errorMessage(reason));
      } finally {
        reading = false;
        if (requestedVersion) void reload();
      }
    };
    flushReload.current = reload;

    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ eventTypes?: string[]; path?: string; settingsVersion?: number }>).detail;
      if (event.type === 'hp:committed' && detail?.path !== '/api/v1/settings') return;
      const types = detail?.eventTypes;
      if (event.type === 'hp:server-update' && types && !types.some(type => type === 'account.updated' || type === 'sync.required')) return;
      requestedVersion = Math.max(requestedVersion, detail?.settingsVersion ?? Infinity);
      void reload();
    };
    window.addEventListener('hp:committed', changed, { signal });
    window.addEventListener('hp:server-update', changed, { signal });
    window.addEventListener('hp:invalidate', changed, { signal });
    return () => controller.abort();
  }, [renderSettings]);

  const save = (patch: Settings): Promise<boolean> => {
    const signal = session.current?.signal;
    if (!signal || signal.aborted) return Promise.resolve(false);
    pending.current.push(patch);
    renderSettings();
    const action = queue.current.then(async () => {
      if (signal.aborted) return false;
      setError('');
      try {
        const value = await api.updateSettings(patch, snapshot.current.version, signal);
        if (signal.aborted) return false;
        if (value.version >= snapshot.current.version) snapshot.current = value;
        return true;
      } catch (reason) {
        if (signal.aborted) return false;
        setError(errorMessage(reason));
        try {
          const value = await api.settings();
          if (!signal.aborted && value.version >= snapshot.current.version) snapshot.current = value;
        } catch {
          // The write and read can both fail offline. Keep the last confirmed snapshot.
        }
        return false;
      } finally {
        pending.current.shift();
        if (!signal.aborted) {
          renderSettings();
          flushReload.current();
        }
      }
    });
    queue.current = action.then(() => undefined, () => undefined);
    return action;
  };
  return { settings, confirmed: snapshot.current, ready: true, error, busy, save, recheckAfterUnlock };
}

export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !navigator.wakeLock) return;
    let disposed = false;
    let lock: WakeLockSentinel | undefined;
    const request = async () => {
      if (document.hidden || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (disposed) await next.release();
        else lock = next;
      } catch { /* Browser or OS may deny wake lock. */ }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, [enabled]);
}
