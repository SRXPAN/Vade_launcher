/** Small parts shared by the TV tabs. */
import { TV_LIMITS, TV_SCENE_TYPES, type TvSceneType, type TvSeasonalTheme } from '@vade/protocol';
import { SCENE_TYPE_KEY, type TrFn } from './tvHelpers';
import type { TvListItem, TvStudio } from './useTvStudio';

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

/** "Mon, Tue" or "every day". */
export function daysText(days: number[], tr: TrFn): string {
  if (days.length === 0 || days.length === 7) return tr('tv.sched.everyDay');
  return TV_DAY_ORDER.filter((d) => days.includes(d))
    .map((d) => tr(TV_DAY_KEY[d]))
    .join(', ');
}

/** Switches a weekday on / off; every day off = every day. */
export function toggleDay(days: number[] | undefined, day: number): number[] {
  const set = new Set(days ?? []);
  if (set.has(day)) set.delete(day);
  else set.add(day);
  return [...set].sort((a, b) => a - b);
}

export function DayChips({ days, onToggle, s }: { days: number[]; onToggle: (day: number) => void; s: TvStudio }) {
  return (
    <div className="tv-day-chips">
      {TV_DAY_ORDER.map((d) => (
        <button key={d} type="button" aria-pressed={days.includes(d)} className={`tv-day-chip${days.includes(d) ? ' is-on' : ''}`} onClick={() => onToggle(d)}>
          {s.tr(TV_DAY_KEY[d])}
        </button>
      ))}
    </div>
  );
}

/** Base scene of a TV: one of the scenes meant for it, or a new one of a chosen type. */
export function BaseSceneSelect({ s, tv }: { s: TvStudio; tv: TvListItem }) {
  const { tr } = s;
  const scenes = s.scenesFor(tv.id);
  return (
    <select
      className="input"
      aria-label={tr('tv.mon.baseScene')}
      value={scenes.some((x) => x.id === tv.sceneId) ? tv.sceneId : (scenes[0]?.id ?? '')}
      onChange={(e) => {
        const v = e.target.value;
        if (v.startsWith('new:')) s.createSceneFor(tv.id, v.slice(4) as TvSceneType);
        else s.setBaseScene(tv.id, v);
      }}
    >
      <optgroup label={tr('tv.mon.sceneGroup')}>
        {scenes.map((sc) => (
          <option key={sc.id} value={sc.id}>
            {s.sceneName(sc)}
          </option>
        ))}
      </optgroup>
      {s.draft.scenes.length < TV_LIMITS.maxScenes && (
        <optgroup label={tr('tv.mon.newSceneGroup')}>
          {TV_SCENE_TYPES.map((type) => (
            <option key={type} value={`new:${type}`}>
              + {tr(SCENE_TYPE_KEY[type])}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
