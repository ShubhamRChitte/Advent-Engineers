import { useEffect, useRef } from 'react';
import { registerLeaveGuard } from './useRouteState';
import { toast } from 'sonner';

export function useSaveBeforeLeave(data: unknown, save: (() => Promise<boolean>) | undefined, enabled: boolean, busy = false) {
  const fingerprint = JSON.stringify(data);
  const current = useRef({ fingerprint, save, enabled, busy });
  const baseline = useRef(fingerprint), wasEnabled = useRef(enabled);
  if (enabled && !wasEnabled.current) baseline.current = fingerprint;
  wasEnabled.current = enabled;
  current.current = { fingerprint, save, enabled, busy };
  const markSaved = () => { baseline.current = current.current.fingerprint; };
  useEffect(() => {
    const unregister = registerLeaveGuard(async () => {
      const state = current.current;
      if (!state.enabled || state.fingerprint === baseline.current) return true;
      if (state.busy) { toast.info('Wait for the current save to finish.'); return false; }
      if (!state.save) return window.confirm('Leave without saving these readings?');
      const saved = await state.save();
      if (saved) markSaved();
      return saved;
    });
    const warn = (event: BeforeUnloadEvent) => {
      if (current.current.enabled && current.current.fingerprint !== baseline.current) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => { unregister(); window.removeEventListener('beforeunload', warn); };
  }, []);
  return markSaved;
}
