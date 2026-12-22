import { useEffect } from 'react';

/** Associate existing visible labels and icon titles without changing their layout. */
export function FormAccessibility() {
  useEffect(() => {
    let counter = 0, frame = 0;
    const update = () => {
      frame = 0;
      document.querySelectorAll<HTMLLabelElement>('label:not([for])').forEach(label => {
        const fields = label.parentElement?.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]),select,textarea,button[role="combobox"]');
        if (fields?.length !== 1) return;
        const field = fields[0]!;
        if (!field.id) field.id = 'accessible-field-' + ++counter;
        label.htmlFor = field.id;
      });
      document.querySelectorAll<HTMLButtonElement>('button:not([aria-label])').forEach(button => {
        if (button.textContent?.trim()) return;
        const icon = button.querySelector('svg');
        const names: Record<string, string> = {'lucide-x': 'Close', 'lucide-trash2': 'Delete', 'lucide-edit': 'Edit', 'lucide-edit2': 'Edit', 'lucide-eye': 'View', 'lucide-printer': 'Print', 'lucide-refresh-cw': 'Refresh', 'lucide-arrow-left': 'Back', 'lucide-chevron-left': 'Previous', 'lucide-chevron-right': 'Next', 'lucide-plus': 'Add', 'lucide-minus': 'Remove', 'lucide-search': 'Search'};
        const name = button.title || [...(icon?.classList || [])].map(value => names[value]).find(Boolean);
        if (name) button.setAttribute('aria-label', name);
      });
    };
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(update); });
    update(); observer.observe(document.body, {childList: true, subtree: true});
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return null;
}
