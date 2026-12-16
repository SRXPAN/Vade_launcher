import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

function readOpen(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** Open state of a helper panel, remembered per panel. Closed until the admin opens it: the working view comes first. */
export function usePanelOpen(id: string): [boolean, (open: boolean) => void] {
  const key = `vade.panel.${id}`;
  const [open, setOpen] = useState(() => readOpen(key));
  const change = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(key, next ? '1' : '0');
    } catch {
      // storage unavailable: the state lives until the section is left
    }
  };
  return [open, change];
}

interface Props {
  id: string;
  icon: ReactNode;
  title: string;
  hint?: string;
  /** What must be seen even while the panel is closed */
  badge?: ReactNode;
  /** Raised by a button elsewhere on the page: opens the panel and scrolls to it */
  revealTick?: number;
  children: () => ReactNode;
}

/** A collapsible visual helper (timeline, bracket, night map): one line while closed, mounted only while open. */
export function VizPanel({ id, icon, title, hint, badge, revealTick = 0, children }: Props) {
  const [open, setOpen] = usePanelOpen(id);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (revealTick <= 0) return;
    setOpen(true);
    root.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [revealTick]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section ref={root} className={`section viz-panel${open ? ' is-open' : ''}`}>
      <button type="button" className="viz-panel-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        {icon}
        <strong>{title}</strong>
        {badge}
        {hint && <span className="hint">{hint}</span>}
      </button>
      {open && <div className="viz-panel-body">{children()}</div>}
    </section>
  );
}
