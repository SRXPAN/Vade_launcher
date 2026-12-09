import { ArrowDown, ArrowUp, Clock, Plus, Trash2 } from 'lucide-react';
import {
  DEFAULT_TV_SCENE_ID,
  TV_LIMITS,
  TV_SEASONAL_THEMES,
  type TvScene,
  type TvScreenScheduleRule,
  type TvSeasonalTheme,
} from '@vade/protocol';

type TrFn = (key: string, vars?: Record<string, string | number>) => string;

export const TV_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const TV_DAY_KEY: Record<number, string> = {
  0: 'tv.day.0',
  1: 'tv.day.1',
  2: 'tv.day.2',
  3: 'tv.day.3',
  4: 'tv.day.4',
  5: 'tv.day.5',
  6: 'tv.day.6',
};

export const TV_THEME_KEY: Record<TvSeasonalTheme, string> = {
  none: 'tv.theme.none',
  auto: 'tv.theme.auto',
  snow: 'tv.theme.snow',
  christmas: 'tv.theme.christmas',
  newyear: 'tv.theme.newyear',
  valentine: 'tv.theme.valentine',
  womensday: 'tv.theme.womensday',
  easter: 'tv.theme.easter',
  spring: 'tv.theme.spring',
  summer: 'tv.theme.summer',
  autumn: 'tv.theme.autumn',
  halloween: 'tv.theme.halloween',
  ukraine: 'tv.theme.ukraine',
  poland: 'tv.theme.poland',
  confetti: 'tv.theme.confetti',
  balloons: 'tv.theme.balloons',
  lanterns: 'tv.theme.lanterns',
  stars: 'tv.theme.stars',
  cyber: 'tv.theme.cyber',
};

/** A picture for each animation in the theme picker. */
export const TV_THEME_ICON: Record<TvSeasonalTheme, string> = {
  none: '⏹',
  auto: '📅',
  snow: '❄️',
  christmas: '🎄',
  newyear: '🎆',
  valentine: '💘',
  womensday: '🌷',
  easter: '🥚',
  spring: '🌸',
  summer: '☀️',
  autumn: '🍂',
  halloween: '🎃',
  ukraine: '💙💛',
  poland: '🤍❤️',
  confetti: '🎉',
  balloons: '🎈',
  lanterns: '🏮',
  stars: '✨',
  cyber: '💾',
};

interface Props {
  screenId: string;
  screenTheme: TvSeasonalTheme | undefined;
  schedule: TvScreenScheduleRule[];
  scenes: TvScene[];
  tr: TrFn;
  onChangeTheme: (next: TvSeasonalTheme | undefined) => void;
  onChangeSchedule: (next: TvScreenScheduleRule[]) => void;
}

export function TvScheduleEditor({
  screenId,
  screenTheme,
  schedule,
  scenes,
  tr,
  onChangeTheme,
  onChangeSchedule,
}: Props) {
  const defaultSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  const canAdd = schedule.length < TV_LIMITS.maxScheduleRules;

  const updateRule = (idx: number, patch: Partial<TvScreenScheduleRule>) => {
    const next = schedule.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    onChangeSchedule(next);
  };

  const toggleDay = (idx: number, day: number) => {
    const cur = schedule[idx];
    if (!cur) return;
    const set = new Set(cur.days);
    if (set.has(day)) set.delete(day);
    else set.add(day);
    updateRule(idx, { days: [...set].sort((a, b) => a - b) });
  };

  const moveRule = (from: number, to: number) => {
    if (to < 0 || to >= schedule.length || from === to) return;
    const next = [...schedule];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChangeSchedule(next);
  };

  const addRule = () => {
    if (!canAdd) return;
    onChangeSchedule([
      ...schedule,
      { days: [1, 2, 3, 4, 5], from: '18:00', to: '23:00', sceneId: defaultSceneId },
    ]);
  };

  return (
    <div className="tv-schedule-panel">
      <div className="tv-schedule-head">
        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
          <Clock size={14} /> {tr('tv.scheduleTitle', { id: screenId })}
        </strong>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <span className="muted">{tr('tv.screenThemeLabel')}:</span>
          <select
            className="input"
            style={{ width: 170 }}
            value={screenTheme ?? ''}
            onChange={(e) => {
              const v = e.target.value as '' | TvSeasonalTheme;
              onChangeTheme(v === '' ? undefined : v);
            }}
          >
            <option value="">{tr('tv.screenThemeInherit')}</option>
            {TV_SEASONAL_THEMES.map((th) => (
              <option key={th} value={th}>
                {tr(TV_THEME_KEY[th])}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        <button type="button" className="btn small" disabled={!canAdd} onClick={addRule}>
          <Plus size={13} /> {tr('tv.scheduleAddRule')}
        </button>
      </div>
      <div className="hint" style={{ marginTop: 4, marginBottom: 8 }}>
        {tr('tv.scheduleHint')}
      </div>

      {schedule.length === 0 ? (
        <div className="hint" style={{ marginBottom: 0 }}>
          {tr('tv.scheduleEmpty')}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {schedule.map((rule, idx) => (
            <div key={idx} className="tv-schedule-rule">
              <div className="tv-day-chips">
                {TV_DAY_ORDER.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`tv-day-chip${rule.days.includes(d) ? ' is-on' : ''}`}
                    onClick={() => toggleDay(idx, d)}
                  >
                    {tr(TV_DAY_KEY[d])}
                  </button>
                ))}
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                <span className="muted">{tr('tv.scheduleFrom')}</span>
                <input
                  type="time"
                  className="input mono"
                  style={{ width: 96 }}
                  value={rule.from}
                  onChange={(e) => updateRule(idx, { from: e.target.value })}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                <span className="muted">{tr('tv.scheduleTo')}</span>
                <input
                  type="time"
                  className="input mono"
                  style={{ width: 96 }}
                  value={rule.to}
                  onChange={(e) => updateRule(idx, { to: e.target.value })}
                />
              </label>
              <select
                className="input"
                style={{ minWidth: 160, flex: 1 }}
                value={scenes.some((s) => s.id === rule.sceneId) ? rule.sceneId : defaultSceneId}
                onChange={(e) => updateRule(idx, { sceneId: e.target.value })}
              >
                {scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name || sc.id}
                  </option>
                ))}
              </select>
              <div style={{ display: 'inline-flex', gap: 4 }}>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={idx === 0}
                  onClick={() => moveRule(idx, idx - 1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={idx === schedule.length - 1}
                  onClick={() => moveRule(idx, idx + 1)}
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ color: 'var(--err)' }}
                  onClick={() => onChangeSchedule(schedule.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
