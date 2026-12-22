import { useRouteState, navigate } from '../../utils/useRouteState';

export function WorkflowBreadcrumbs() {
  useRouteState('view', '');
  const url = new URL(location.href), view = url.searchParams.get('view');
  const keys = ['client', 'order', 'job', 'inspection-batch', 'unit', 'inspection-report', 'core-type', 'core'];
  const present = keys.filter(key => url.searchParams.has(key));
  if (!view || !present.length) return null;
  const open = (key?: string) => {
    const target = new URL(location.href), keep = key ? keys.slice(0, keys.indexOf(key) + 1) : [];
    for (const name of keys.concat(['test-step', 'core-number', 'core-id', 'core-class'])) if (!keep.includes(name)) target.searchParams.delete(name);
    if (key === 'order' && view === 'testing') target.searchParams.set('test-step', 'transformers');
    void navigate(target);
  };
  const label = (key: string) => {
    const raw = url.searchParams.get(key) || '';
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}'), owner = (user.employeeId || user.id || '') + ':' + (user.role || '');
      const saved = JSON.parse(sessionStorage.getItem('route:' + owner + ':' + key + ':' + raw) || '{}');
      return saved.jobId || saved.batchNumber || saved.name || (raw.startsWith('~') ? 'Report' : raw);
    } catch { return key.replace(/-/g, ' '); }
  };
  return <nav aria-label="Breadcrumb" className="workflow-breadcrumb no-print">
    <button onClick={() => open()} aria-label={'Open ' + view.replace(/-/g, ' ')}>{view.replace(/-/g, ' ')}</button>
    {present.map((key, index) => <span key={key}> / {index === present.length - 1 ? <span aria-current="page">{label(key)}</span> : <button onClick={() => open(key)} aria-label={'Open ' + label(key)}>{label(key)}</button>}</span>)}
  </nav>;
}
