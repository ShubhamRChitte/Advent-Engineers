import { useEffect, useRef, useState } from 'react';
import axios from './axiosConfig';
import { registerLeaveGuard } from './useRouteState';

type Request = { url: string; method: 'patch' | 'post'; data: any };
type Entry = { request: Request; timer?: ReturnType<typeof setTimeout> };
export function useAutosave(batchId = '') {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const storageKey = 'batch-draft:' + (user.employeeId || user.id || '') + ':' + batchId;
  const recovered = useRef<Array<[string, Request]>>([]);
  const pending = useRef(new Map<string, Entry>());
  const initialized = useRef(false);
  if (!initialized.current) {
    initialized.current = true;
    if (batchId) try {
      recovered.current = JSON.parse(localStorage.getItem(storageKey) || '[]');
      for (const [key, request] of recovered.current) pending.current.set(key, { request });
    } catch {}
  }
  const queue = useRef(Promise.resolve());
  const [status, setStatus] = useState(recovered.current.length ? 'Recovered unsaved changes' : '');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const persist = () => {
    if (!batchId) return;
    try {
      if (pending.current.size) localStorage.setItem(storageKey, JSON.stringify([...pending.current].map(([key, entry]) => [key, entry.request])));
      else localStorage.removeItem(storageKey);
    } catch { setStatus('Save failed'); }
  };
  const run = (key: string, entry: Entry) => {
    clearTimeout(entry.timer);
    queue.current = queue.current.then(async () => {
      if (pending.current.get(key) !== entry) return;
      try {
        await axios.request(entry.request);
        if (pending.current.get(key) === entry) pending.current.delete(key);
        persist();
        if (!pending.current.size) { setStatus('Saved'); setSavedAt(new Date()); }
      } catch { setStatus('Save failed'); }
    });
  };
  const save = (key: string, request: Request | undefined, delay = 1500) => {
    if (!request) return;
    clearTimeout(pending.current.get(key)?.timer);
    const entry: Entry = { request };
    pending.current.set(key, entry); persist(); setStatus('Saving...');
    entry.timer = setTimeout(() => run(key, entry), delay);
  };
  const flush = async () => {
    for (const [key, entry] of pending.current) run(key, entry);
    await queue.current;
    return pending.current.size === 0;
  };
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (pending.current.size) { persist(); event.preventDefault(); event.returnValue = ''; }
    };
    const leave = async (event: MouseEvent) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('nav button, button[aria-label="Log out"], button[aria-label="Add Order"]');
      if (!target || !pending.current.size) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (await flush()) target.click();
    };
    const unregister = registerLeaveGuard(flush);
    const reconnect = () => { void flush(); };
    document.addEventListener('click', leave, true);
    window.addEventListener('beforeunload', warn);
    window.addEventListener('online', reconnect);
    return () => {
      unregister(); document.removeEventListener('click', leave, true);
      window.removeEventListener('beforeunload', warn); window.removeEventListener('online', reconnect);
      void flush();
    };
  }, []);
  return { save, flush, status, savedAt, recovered: recovered.current };
}
