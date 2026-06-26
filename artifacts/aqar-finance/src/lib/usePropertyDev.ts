import { useEffect, useState } from 'react';
import {
  loadDevState,
  getDevStateSync,
  DEV_CHANGED_EVENT,
  type PropertyDevState,
} from './propertyDev';

/**
 * Subscribe to the Property Development state. Hydrates the IndexedDB-backed
 * cache on mount and re-renders whenever any mutation dispatches
 * `aqar:property-dev-changed`.
 */
export function usePropertyDev(): { state: PropertyDevState; loading: boolean } {
  const [state, setState] = useState<PropertyDevState>(() => getDevStateSync());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (alive) setState({ ...getDevStateSync() });
    };
    loadDevState().then(() => {
      if (!alive) return;
      refresh();
      setLoading(false);
    });
    window.addEventListener(DEV_CHANGED_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(DEV_CHANGED_EVENT, refresh);
    };
  }, []);

  return { state, loading };
}
