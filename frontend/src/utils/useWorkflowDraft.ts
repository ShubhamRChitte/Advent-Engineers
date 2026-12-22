import { useEffect, useRef, useState, type SetStateAction } from 'react';
import { registerLeaveGuard } from './useRouteState';

let database: Promise<IDBDatabase> | undefined;
function openDrafts() {
  return database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('advent-workflow-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(request.error); };
  });
}
export function useWorkflowDraft<T>(name: string, initial: T) {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const key = (user.employeeId || user.id || '') + ':' + user.role + ':' + name;
  const [value, setValue] = useState(initial), [loading, setLoading] = useState(true), [error, setError] = useState(false);
  const pending = useRef(Promise.resolve(true)), current = useRef(value); current.current = value;
  const persist = (data: T) => {
    pending.current = pending.current.then(async () => {
      const db = await openDrafts();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('drafts', 'readwrite');
        transaction.objectStore('drafts').put(data, key);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      setError(false); return true;
    }).catch(() => { setError(true); return false; });
  };
  useEffect(() => {
    let active = true;
    openDrafts().then(db => new Promise<T | undefined>((resolve, reject) => {
      const request = db.transaction('drafts').objectStore('drafts').get(key);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    })).then(data => { if (active && data) setValue(data); }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    const unregister = registerLeaveGuard(async () => await pending.current || window.confirm('Your order draft could not be saved on this device. Leave without a recoverable draft?'));
    return () => { active = false; unregister(); };
  }, [key]);
  const set = (next: SetStateAction<T>) => {
    const data = typeof next === 'function' ? (next as (previous: T) => T)(current.current) : next;
    current.current = data; setValue(data); persist(data);
  };
  return [value, set, { loading, error, retry: () => persist(current.current) }] as const;
}
