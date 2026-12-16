import { MonitorOff, TriangleAlert, X } from 'lucide-react';
import { TV_TARGET_NOBODY } from '@vade/protocol';
import type { TvListItem } from './useTvStudio';
import type { TrFn } from './tvHelpers';

interface Props {
  screens: TvListItem[];
  /** Screen ids; missing = every TV */
  value: string[] | undefined;
  onChange: (next: string[] | undefined) => void;
  tr: TrFn;
}

/** "Which TVs show this": all of them, or any set of TVs. The same chips on every banner, scene, rule, line and card. */
export function ScreenTargetPicker({ screens, value, onChange, tr }: Props) {
  const all = !value || value.length === 0;
  const chosen = all ? [] : value.filter((id) => id !== TV_TARGET_NOBODY);
  const missing = chosen.filter((id) => !screens.some((s) => s.id === id));

  const toggle = (id: string) => {
    const set = new Set(chosen);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    // In the order of the TV list; switching the last one off means "nowhere", never "everywhere".
    const next = [...screens.map((s) => s.id), ...missing].filter((x) => set.has(x));
    onChange(next.length > 0 ? next : [TV_TARGET_NOBODY]);
  };

  return (
    <div className="tv-target" role="group" aria-label={tr('tv.target.label')}>
      <button type="button" aria-pressed={all} className={`tv-target-chip${all ? ' is-on' : ''}`} onClick={() => onChange(undefined)}>
        {tr('tv.target.all')}
      </button>
      {screens.map((s) => {
        const on = chosen.includes(s.id);
        return (
          <button
            key={s.id}
            type="button"
            aria-pressed={on}
            className={`tv-target-chip${on ? ' is-on' : ''}`}
            title={s.id}
            onClick={() => toggle(s.id)}
          >
            <span className={`tv-screen-dot ${s.online ? 'on' : 'off'}`} />
            <b>{s.n}</b> {s.label}
          </button>
        );
      })}
      {missing.map((id) => (
        <button key={id} type="button" className="tv-target-chip is-missing" title={tr('tv.target.missingHint')} onClick={() => toggle(id)}>
          <TriangleAlert size={12} /> {tr('tv.target.missing', { id })} <X size={11} />
        </button>
      ))}
      {!all && chosen.length === 0 && (
        <span className="tv-target-nobody">
          <MonitorOff size={13} /> {tr('tv.target.nobody')}
        </span>
      )}
    </div>
  );
}

/** Short text for lists: "all TVs", or the names. */
export function targetSummary(screens: TvListItem[], value: string[] | undefined, tr: TrFn): string {
  if (!value || value.length === 0) return tr('tv.target.all');
  const names = value.filter((id) => id !== TV_TARGET_NOBODY).map((id) => screens.find((s) => s.id === id)?.label ?? id);
  return names.length > 0 ? names.join(', ') : tr('tv.target.nobody');
}
