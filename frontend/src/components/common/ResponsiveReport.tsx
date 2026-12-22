import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../ui/button';
import { ArrowUp } from 'lucide-react';
import { createPortal } from 'react-dom';

/** The same controlled fields serve entry and print views; only their presentation changes. */
export function ResponsiveReport({ children, editing = true }: { children: ReactNode; editing?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState(false);
  const [hasFields, setHasFields] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  useEffect(() => {
    const main = root.current?.closest('main');
    if (!main || root.current?.parentElement?.closest('.responsive-report')) return;
    const update = () => setShowBackToTop(main.scrollTop > 200);
    update();
    main.addEventListener('scroll', update, {passive:true});
    return () => main.removeEventListener('scroll', update);
  }, []);
  useEffect(() => {
    const annotate = () => {
      let count = 0;
      root.current?.querySelectorAll<HTMLTableElement>('table').forEach(table => {
        const controls = table.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]), select, textarea, button[data-reading-action]');
        if (!controls.length) return;
        table.classList.add('entry-table');
        const rows = [...table.rows], matrix: HTMLTableCellElement[][] = [];
        rows.forEach((row, index) => {
          matrix[index] ||= [];
          let column = 0;
          [...row.cells].forEach(cell => {
            while (matrix[index]?.[column]) column++;
            for (let r = index; r < index + cell.rowSpan; r++) {
              matrix[r] ||= [];
              for (let c = column; c < column + cell.colSpan; c++) matrix[r]![c] = cell;
            }
            cell.dataset.column = String(column); column += cell.colSpan;
          });
        });
        rows.forEach((row, index) => {
          const fields = row.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]), select, textarea, button[data-reading-action]');
          if (!fields.length) return;
          count += fields.length; row.classList.add('reading-row');
          row.dataset.context = [...row.cells].filter(cell => !cell.querySelector('input,select,textarea,button[data-reading-action]')).slice(0, 2).map(cell => cell.textContent?.trim()).filter(Boolean).join(' · ').slice(0, 100);
          [...row.cells].forEach(cell => {
            const inputs = [...cell.querySelectorAll<HTMLInputElement>('input,select,textarea,button[data-reading-action]')], input = inputs[0];
            if (!input) return;
            const column = Number(cell.dataset.column);
            const headings = matrix.slice(0, index).map(cells => cells[column]).filter((header, i, array) => header && array.indexOf(header) === i && !header.querySelector('input,select,textarea,button[data-reading-action]') && (header.tagName === 'TH' || header.parentElement?.parentElement?.tagName === 'THEAD'));
            const heading = headings.map(header => header.textContent?.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(-2).join(' / ');
            const label = input.getAttribute('aria-label') || (input.labels?.length ? input.labels[0]?.textContent : '') || heading || cell.previousElementSibling?.textContent?.trim() || input.placeholder || 'Reading';
            inputs.forEach((field, position) => {
              const action = field.tagName === 'BUTTON' ? field.textContent?.trim() : inputs.length > 1 ? field.placeholder || String(position + 1) : '';
              if (!field.getAttribute('aria-label') && !field.labels?.length) field.setAttribute('aria-label', [row.dataset.context, label, action].filter(Boolean).join(' — '));
            });
            cell.dataset.label = label; cell.classList.add('reading-field');
          });
        });
      });
      setHasFields(count > 0);
    };
    annotate();
    const observer = new MutationObserver(annotate);
    if (root.current) observer.observe(root.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return <div ref={root} className={'responsive-report ' + (preview || !editing ? 'report-preview' : 'report-entry')}>
    {editing && hasFields && <div className="report-view-switch no-print" role="group" aria-label="Report view">
      <Button variant={preview ? 'outline' : 'default'} aria-pressed={!preview} onClick={() => setPreview(false)}>Enter readings</Button>
      <Button variant={preview ? 'default' : 'outline'} aria-pressed={preview} onClick={() => setPreview(true)}>Print preview</Button>
    </div>}
    {children}
    {showBackToTop && createPortal(
      <Button type="button" size="icon" className="report-back-to-top no-print" aria-label="Back to top" title="Back to top" onClick={() => root.current?.closest('main')?.scrollTo({top:0, behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})}>
        <ArrowUp className="w-5 h-5" />
      </Button>, document.body)}
  </div>;
}
