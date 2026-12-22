import { useEffect, useState } from 'react';

export function useColumnVisibility<T extends Record<string, boolean>>(key: string, defaults: T) {
  const [columns, setColumns] = useState<T>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      return Object.fromEntries(Object.entries(defaults).map(([name, value]) => [name, typeof saved?.[name] === 'boolean' ? saved[name] : value])) as T;
    } catch { return defaults; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(columns)); } catch {}
  }, [key, columns]);
  return [columns, setColumns] as const;
}
