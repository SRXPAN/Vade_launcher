import { ArrowDown, ArrowUp, CalendarClock, Plus, Trash2 } from 'lucide-react';
import { isForScreen, TV_LIMITS, type TvScheduleRule } from '@vade/protocol';
import { ScreenTargetPicker } from './ScreenTargetPicker';
import { moveItem } from './tvHelpers';
import { BaseSceneSelect, DayChips, toggleDay } from './tvParts';
import type { TvStudio } from './useTvStudio';

/** One schedule for all TVs: every rule says when, which scene and on which TVs. The first matching rule wins. */
export function TvScheduleTab({ s }: { s: TvStudio }) {
  const { tr, draft, rules } = s;
  const set = (idx: number, patch: Partial<TvScheduleRule>) => s.setRules(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const current = s.nowOn(s.tvId, draft).matchedRule;

  return (
    <>
      <div className="tv-tab-bar">
        <span className="hint">{tr('tv.sched.hint')}</span>
        <span className="spacer" />
        <button
          type="button"
          className="btn small primary"
          disabled={rules.length >= TV_LIMITS.maxSharedScheduleRules}
          onClick={() => s.setRules([...rules, { days: [], from: '18:00', to: '23:00', sceneId: s.defaultSceneId }])}
        >
          <Plus size={13} /> {tr('tv.scheduleAddRule')}
        </button>
      </div>

      {rules.length === 0 && (
        <div className="empty-state">
          <CalendarClock size={24} />
          <span>{tr('tv.scheduleEmpty')}</span>
        </div>
      )}

      {rules.map((rule, idx) => {
        const scene = s.sceneOf(rule.sceneId);
        // The scene may be limited to other TVs: the rule then does nothing on the rest of its TVs.
        const skipped = scene ? s.screens.filter((x) => isForScreen(rule, x.id) && !isForScreen(scene, x.id)) : [];
        const isNow = current !== null && isForScreen(rule, s.tvId) && current.from === rule.from && current.to === rule.to && current.sceneId === rule.sceneId;
        return (
          <article key={idx} className={`tv-rule${isNow ? ' is-now' : ''}`}>
            <div className="tv-inline">
              <span className="tv-rule-num">{idx + 1}</span>
              <span className="tv-time-range">
                <input type="time" className="input mono" aria-label={tr('tv.scheduleFrom')} value={rule.from} onChange={(e) => e.target.value && set(idx, { from: e.target.value })} />
                <span className="muted">–</span>
                <input type="time" className="input mono" aria-label={tr('tv.scheduleTo')} value={rule.to} onChange={(e) => e.target.value && set(idx, { to: e.target.value })} />
              </span>
              <select className="input tv-grow" aria-label={tr('tv.mon.sceneGroup')} value={rule.sceneId} onChange={(e) => set(idx, { sceneId: e.target.value })}>
                {draft.scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {s.sceneName(sc)}
                  </option>
                ))}
              </select>
              {isNow && <span className="pill is-ok">{tr('tv.sched.now')}</span>}
              <button type="button" className="icon-btn" disabled={idx === 0} title={tr('tv.slideMoveUp')} onClick={() => s.setRules(moveItem(rules, idx, idx - 1))}>
                <ArrowUp size={14} />
              </button>
              <button type="button" className="icon-btn" disabled={idx === rules.length - 1} title={tr('tv.slideMoveDown')} onClick={() => s.setRules(moveItem(rules, idx, idx + 1))}>
                <ArrowDown size={14} />
              </button>
              <button type="button" className="icon-btn is-danger" title={tr('tv.sched.delete')} onClick={() => s.setRules(rules.filter((_, i) => i !== idx))}>
                <Trash2 size={14} />
              </button>
            </div>
            <div className="tv-inline">
              <DayChips s={s} days={rule.days} onToggle={(d) => set(idx, { days: toggleDay(rule.days, d) })} />
              {rule.days.length === 0 && <span className="dim">{tr('tv.sched.everyDay')}</span>}
            </div>
            <ScreenTargetPicker screens={s.screens} value={rule.screens} tr={tr} onChange={(screens) => set(idx, { screens })} />
            {skipped.length > 0 && <span className="hint is-warn">{tr('tv.sched.sceneSkipped', { names: skipped.map((x) => x.label).join(', ') })}</span>}
          </article>
        );
      })}

      {s.screens.length > 0 && (
        <section className="tv-block">
          <h3>{tr('tv.sched.baseTitle')}</h3>
          <div className="hint">{tr('tv.sched.baseHint')}</div>
          {s.screens.map((tv) => (
            <div key={tv.id} className="tv-inline tv-base-row">
              <span className={`tv-screen-dot ${tv.online ? 'on' : 'off'}`} />
              <strong>
                {tv.n} · {tv.label}
              </strong>
              <span className="spacer" />
              <BaseSceneSelect s={s} tv={tv} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}
