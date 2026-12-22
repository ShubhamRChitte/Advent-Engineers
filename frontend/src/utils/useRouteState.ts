import { useEffect, useRef, useState, type SetStateAction } from 'react';
import { toast } from 'sonner';

const guards = new Set<() => Promise<boolean>>();
history.scrollRestoration = 'manual';
let currentUrl = location.href, navigation = 0;
let cancelRestore = () => {};
let planned: URL | null = null, scheduled = false, replacePlanned = false;
export function registerLeaveGuard(guard: () => Promise<boolean>) { guards.add(guard); return () => { guards.delete(guard); }; }
export async function canLeave() { return (await Promise.all([...guards].map(guard => guard().catch(() => false)))).every(Boolean); }
const storage = {
  get(key: string) { try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { return null; } },
  set(key: string, value: unknown) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {} }
};
function scrollKey(url: string) { return 'scroll:' + url; }
function announce(previous: string) {
  storage.set(scrollKey(previous), document.querySelector('main')?.scrollTop || 0);
  currentUrl = location.href;
  window.dispatchEvent(new Event('workflow-route'));
  cancelRestore();
  const destination = currentUrl, target = storage.get(scrollKey(currentUrl)) || 0;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (destination !== currentUrl) return;
    const main = document.querySelector('main');
    if (!main) return;
    const restore = () => {
      main.scrollTop = target;
      if (Math.abs(main.scrollTop - target) < 2) cancelRestore();
    };
    const observer = new MutationObserver(restore);
    const timeout = window.setTimeout(() => cancelRestore(), 3000);
    cancelRestore = () => { observer.disconnect(); clearTimeout(timeout); };
    observer.observe(main, { childList: true, subtree: true });
    restore();
  }));
}
export async function navigate(url: URL, replace = false) {
  if (url.href === location.href) return true;
  const request = ++navigation;
  if (!await canLeave() || request !== navigation) return false;
  const previous = currentUrl;
  history[replace ? 'replaceState' : 'pushState']({}, '', url);
  announce(previous);
  return true;
}
window.addEventListener('popstate', async () => {
  const previous = currentUrl, request = ++navigation;
  if (await canLeave() && request === navigation) announce(previous);
  else if (request === navigation) history.pushState({}, '', previous);
});
export function resetRoute(role?: string) {
  const previous = currentUrl, url = new URL(location.href);
  url.search = '';
  if (role) url.searchParams.set('role', role);
  history.replaceState({}, '', url);
  announce(previous);
}
type Options<T> = { id?: (value: T) => string; load?: (id: string) => Promise<T>; clear?: string[]; replace?: boolean };
export function useRouteState<T>(key: string, initial: T | (() => T), options: Options<T> = {}) {
  const defaults = useRef<T>(undefined as T), initialized = useRef(false);
  if (!initialized.current) { defaults.current = typeof initial === 'function' ? (initial as () => T)() : initial; initialized.current = true; }
  const optionsRef = useRef(options); optionsRef.current = options;
  useEffect(() => {
    if (key !== 'view') return;
    const url = new URL(location.href);
    let role = '';
    try { role = JSON.parse(localStorage.getItem('user') || '{}').role || ''; } catch {}
    if (role && url.searchParams.has('role') && url.searchParams.get('role') !== role) { resetRoute(role); return; }
    if (role) url.searchParams.set('role', role);
    if (!url.searchParams.has('view') && typeof defaults.current === 'string' && defaults.current) url.searchParams.set('view', defaults.current);
    history.replaceState({}, '', url); currentUrl = location.href;
  }, [key]);
  let owner = '';
  try { const user = JSON.parse(localStorage.getItem('user') || '{}'); owner = (user.employeeId || user.id || '') + ':' + (user.role || ''); } catch {}
  const cacheKey = (id: string) => 'route:' + owner + ':' + key + ':' + id;
  const read = (raw: string | null): T => {
    if (raw === null) return defaults.current;
    if (typeof defaults.current === 'string') return raw as T;
    if (typeof defaults.current === 'number') return Number(raw) as T;
    if (typeof defaults.current === 'boolean') return (raw === 'true') as T;
    if (raw.startsWith('~')) { try { return JSON.parse(raw.slice(1)); } catch {} }
    return storage.get(cacheKey(raw)) ?? (optionsRef.current.load || optionsRef.current.id ? defaults.current : raw as T);
  };
  const raw = new URL(location.href).searchParams.get(key);
  const [value, setValue] = useState<T>(() => read(raw));
  const valueRef = useRef(value); valueRef.current = value;
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(!!raw && read(raw) == null && !!options.load);
  const [error, setError] = useState('');
  useEffect(() => {
    const changed = () => setRevision(number => number + 1);
    window.addEventListener('workflow-route', changed);
    return () => window.removeEventListener('workflow-route', changed);
  }, []);
  useEffect(() => {
    let active = true;
    const cached = read(raw);
    setValue(cached); setError('');
    if (raw && cached == null && optionsRef.current.load) {
      setLoading(true);
      optionsRef.current.load(raw).then(data => {
        if (data == null) throw new Error('Record unavailable');
        if (active) { storage.set(cacheKey(raw), data); setValue(data); }
      }).catch(() => { if (active) { setError('Unable to open this link. Return to the list and retry.'); toast.error('Unable to open this link.'); } })
        .finally(() => { if (active) setLoading(false); });
    } else setLoading(false);
    return () => { active = false; };
  }, [raw, key, revision]);
  const set = (next: SetStateAction<T>) => {
    const data = typeof next === 'function' ? (next as (previous: T) => T)(valueRef.current) : next;
    const object = data as any;
    const token = data == null ? null : typeof data === 'object'
      ? optionsRef.current.id?.(data) || object._id || object.uniqueId || object.id || '~' + JSON.stringify(data)
      : String(data);
    if (token && typeof data === 'object') storage.set(cacheKey(token), data);
    if (key !== 'view' && (token === raw || (token === null && raw === null))) { setValue(data); return; }
    const url = planned || new URL(location.href);
    if (key === "view") for (const name of [...url.searchParams.keys()]) if (name !== "role") url.searchParams.delete(name);
    for (const child of optionsRef.current.clear || []) url.searchParams.delete(child);
    if (token === null) url.searchParams.delete(key); else url.searchParams.set(key, token);
    planned = url; replacePlanned = optionsRef.current.replace ?? false;
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(() => {
        const destination = planned!, replace = replacePlanned;
        planned = null; scheduled = false;
        void navigate(destination, replace);
      });
    }
  };
  return [value, set, { loading, error }] as const;
}


export function openQueue(view: string, filters: Record<string, string> = {}) {
  const url = new URL(location.href), role = url.searchParams.get('role');
  url.search = '';
  if (role) url.searchParams.set('role', role);
  url.searchParams.set('view', view);
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
  void navigate(url);
}
