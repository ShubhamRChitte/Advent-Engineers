import { useEffect, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface ResponsiveSidebarProps {
  open: boolean;
  onClose: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  children: ReactNode;
}

/** Keeps the desktop sidebar in the app shell and presents it as a drawer on tablets and phones. */
export function ResponsiveSidebar({ open, onClose, collapsed, onToggleCollapse, children }: ResponsiveSidebarProps) {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="Close navigation menu"
          className="responsive-sidebar-backdrop touch-manipulation"
          onClick={onClose}
        />
      )}
      <div
        className={`responsive-sidebar ${open ? 'is-open' : 'is-closed'} ${collapsed ? 'is-collapsed' : ''}`}
        onClickCapture={(event) => {
          const button = (event.target as HTMLElement).closest('button');
          if (button && !button.hasAttribute('data-sidebar-collapse')) onClose();
        }}
      >
        <button type="button" aria-label="Close navigation menu" title="Close navigation menu" className="responsive-sidebar-close touch-manipulation">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          data-sidebar-collapse
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="responsive-sidebar-collapse touch-manipulation"
          onClick={onToggleCollapse}
        >
          {collapsed ? <ChevronRight className="h-5 w-5" /> : <ChevronLeft className="h-5 w-5" />}
        </button>
        {children}
      </div>
    </>
  );
}
