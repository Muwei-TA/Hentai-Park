import { useEffect, useRef, useState } from 'react';
import { api, request, type MediaTokenRequest } from './api.js';

type MediaGrant = Awaited<ReturnType<typeof api.mediaToken>>;

/** Renew against the server-owned resource identity. The player never provides upstream URLs. */
export function useMediaGrant(authorization: MediaTokenRequest | undefined | null, generation: number, onChange?: () => void) {
  const [token, setToken] = useState<string>();
  const [error, setError] = useState<string>();
  const changing = useRef(onChange);
  changing.current = onChange;

  useEffect(() => {
    setToken(undefined);
    setError(undefined);
    if (!authorization) return;

    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (reason: unknown) => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    };
    const accept = (grant: MediaGrant) => {
      if (signal.aborted) return;
      setToken(grant.token);
      timer = setTimeout(() => {
        const path = '/api/v1/media/' + encodeURIComponent(grant.token) + '/renew';
        void request<MediaGrant & { changed: boolean }>(path, { method: 'POST', body: '{}', signal })
          .then(next => {
            if (signal.aborted) return;
            if (next.changed) changing.current?.();
            accept(next);
          })
          .catch(fail);
      }, Math.max(1000, grant.expiresAt - Date.now() - 15000));
    };

    void api.mediaToken(authorization, signal).then(accept).catch(fail);
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [authorization, generation]);

  return { token, error };
}
