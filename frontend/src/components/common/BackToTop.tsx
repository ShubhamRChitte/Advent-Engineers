import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp } from 'lucide-react';
import { Button } from '../ui/button';

// Layout pages scroll their main element; standalone reports scroll the document.
const getScrollContainer = () => document.querySelector('main') || document.scrollingElement;

export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const container = getScrollContainer();
      const dialogOpen = document.querySelector('[role="dialog"], [role="alertdialog"]');
      setVisible(!dialogOpen && !!container && container.scrollTop > 200);
    };
    const scheduleUpdate = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const observer = new MutationObserver(scheduleUpdate);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });
    window.addEventListener('resize', scheduleUpdate);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener('scroll', scheduleUpdate, true);
      window.removeEventListener('resize', scheduleUpdate);
      cancelAnimationFrame(frame);
    };
  }, []);

  if (!visible) return null;

  return createPortal(
    <Button
      type="button"
      size="icon"
      className="app-back-to-top no-print"
      aria-label="Back to top"
      title="Back to top"
      onClick={() => getScrollContainer()?.scrollTo({
        top: 0,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      })}
    >
      <ArrowUp className="w-5 h-5" aria-hidden="true" />
    </Button>,
    document.body
  );
}
