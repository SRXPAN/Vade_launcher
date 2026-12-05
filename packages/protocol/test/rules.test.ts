import { describe, expect, it } from 'vitest';
import {
  computeOccupancyPct,
  defaultBuiltinRules,
  defaultRulesConfig,
  evaluateRuleCondition,
  evaluateRuleConditions,
  matchesRuleSchedule,
  resolveClubHoursForDate,
  RULES_MAX_ACTIONS_PER_MIN,
  sanitizeRule,
  sanitizeRulesConfig,
  type AgentStatus,
  type PcRecord,
  type PcRuntime,
  type SiteContentHours,
} from '../src/index';

const makeStatus = (over: Partial<AgentStatus> = {}): AgentStatus => ({
  state: 'idle',
  job: null,
  lastJob: null,
  nextRunAt: null,
  pendingPower: null,
  configRev: null,
  steamcmdInstalled: true,
  dryRun: false,
  occupancy: 'free',
  ...over,
});

const makeRt = (pcId: number, link: PcRuntime['link'] = 'online', over: Partial<AgentStatus> = {}): PcRuntime => ({
  pcId,
  link,
  info: null,
  status: link === 'online' ? makeStatus(over) : null,
  sleeping: false,
  lastSeen: null,
  lastError: link === 'auth-failed' ? 'Auth err' : null,
  wolSentAt: null,
});

describe('Task 25: Rules protocol, sanitizer & condition evaluators', () => {
  it('ships 5 built-in rules all disabled by default and clamps rate limit to 20/min', () => {
    const builtins = defaultBuiltinRules();
    expect(builtins.map((r) => r.id)).toEqual([
      'builtin-open-hall',
      'builtin-close-hall',
      'builtin-prune-banners',
      'builtin-incident-triage',
      'builtin-tv-offline',
    ]);
    expect(builtins.every((r) => r.enabled === false && r.builtin === true)).toBe(true);

    const cfg = defaultRulesConfig();
    expect(cfg.dryRun).toBe(false);
    expect(cfg.stopped).toBe(false);
    expect(cfg.maxActionsPerMin).toBe(RULES_MAX_ACTIONS_PER_MIN);

    const sanitized = sanitizeRulesConfig({
      dryRun: true,
      stopped: false,
      maxActionsPerMin: 999,
      rules: [
        {
          id: 'custom-1',
          name: 'Test',
          enabled: true,
          when: { kind: 'event', event: 'pc.offline' },
          if: [{ kind: 'occupancy_pct', op: '>=', value: 80 }],
          then: [
            { action: 'notify.alert', args: { message: 'Hi', __proto__: { polluted: true } } },
            { action: 'unknown.evil_action' },
          ],
          cooldownMin: 99999,
        },
        { id: 'bad', when: { kind: 'invalid' } },
      ],
    });

    expect(sanitized.dryRun).toBe(true);
    expect(sanitized.maxActionsPerMin).toBe(RULES_MAX_ACTIONS_PER_MIN);
    expect(sanitized.rules).toHaveLength(1);
    expect(sanitized.rules[0].cooldownMin).toBe(1440);
    expect(sanitized.rules[0].then).toHaveLength(1);
    expect(Object.prototype.hasOwnProperty.call(sanitized.rules[0].then[0].args!, '__proto__')).toBe(false);

    expect(sanitizeRule({ when: { kind: 'schedule' } })).toBeNull();
  });

  it('evaluates occupancy_pct, time_range, day_of_week, zone, and pc_state accurately', () => {
    const pcs: PcRecord[] = [
      { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' },
      { id: 2, ip: '10.0.0.2', mac: 'aa:bb:cc:dd:ee:02', zone: 'Regular' },
      { id: 3, ip: '10.0.0.3', mac: 'aa:bb:cc:dd:ee:03', zone: 'Stream' },
      { id: 91, ip: '10.0.0.91', mac: 'aa:bb:cc:dd:ee:91', zone: 'Display', role: 'display', screenId: 'lobby' },
    ];
    const rts = new Map<number, PcRuntime>([
      [1, makeRt(1, 'online', { occupancy: 'occupied' })],
      [2, makeRt(2, 'online', { occupancy: 'free' })],
      [3, makeRt(3, 'auth-failed')],
      [91, makeRt(91, 'online', { occupancy: 'occupied' })], // display PC ignored!
    ]);

    // 1 of 3 gaming PCs occupied = 33%
    expect(computeOccupancyPct(pcs, (id) => rts.get(id))).toBe(33);
    expect(computeOccupancyPct(pcs, (id) => rts.get(id), 'Regular')).toBe(50);

    // 2026-12-05T21:30:00Z = 22:30 Warsaw (Saturday = 6)
    const now = new Date('2026-12-05T21:30:00.000Z');
    const ctx = {
      now,
      timeZone: 'Europe/Warsaw',
      pcs,
      runtimes: (id: number) => rts.get(id),
      eventPcId: 3,
    };

    expect(evaluateRuleCondition({ kind: 'occupancy_pct', op: '>=', value: 33 }, ctx)).toBe(true);
    expect(evaluateRuleCondition({ kind: 'occupancy_pct', op: '>', value: 40 }, ctx)).toBe(false);
    expect(evaluateRuleCondition({ kind: 'occupancy_pct', op: '==', value: 50, zone: 'Regular' }, ctx)).toBe(true);
    expect(evaluateRuleCondition({ kind: 'day_of_week', days: [6] }, ctx)).toBe(true);
    expect(evaluateRuleCondition({ kind: 'day_of_week', days: [1, 2] }, ctx)).toBe(false);
    // Overnight wrap 22:00..04:00 includes 22:30
    expect(evaluateRuleCondition({ kind: 'time_range', from: '22:00', to: '04:00' }, ctx)).toBe(true);
    expect(evaluateRuleCondition({ kind: 'time_range', from: '10:00', to: '21:00' }, ctx)).toBe(false);
    expect(evaluateRuleCondition({ kind: 'zone', zone: 'Stream' }, ctx)).toBe(true);
    expect(evaluateRuleCondition({ kind: 'zone', zone: 'Regular' }, ctx)).toBe(false);
    // Event PC #3 is in error state (auth-failed)
    expect(evaluateRuleCondition({ kind: 'pc_state', state: 'error' }, ctx)).toBe(true);
    expect(evaluateRuleCondition({ kind: 'pc_state', state: 'free' }, ctx)).toBe(false);
    // All combined conditions
    expect(
      evaluateRuleConditions(
        [
          { kind: 'day_of_week', days: [6] },
          { kind: 'time_range', from: '22:00', to: '02:00' },
          { kind: 'pc_state', state: 'error', zone: 'Stream' },
        ],
        ctx,
      ),
    ).toBe(true);
  });

  it('matches schedule triggers relative to weekly SiteContent.hours and date exceptions', () => {
    const hours: SiteContentHours = {
      sat: '10:00–23:00',
      exceptions: [{ date: '2026-12-24', hours: '12:00–18:00', note: 'Christmas Eve' }],
    };

    // Regular Saturday 2026-12-05: opens at 10:00 Warsaw -> 09:50 Warsaw is 08:50 UTC
    expect(resolveClubHoursForDate(hours, new Date('2026-12-05T08:50:00.000Z'))).toEqual({
      openMin: 600,
      closeMin: 1380,
    });
    expect(
      matchesRuleSchedule(
        { kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' },
        new Date('2026-12-05T08:50:00.000Z'),
        hours,
      ),
    ).toBe(true);
    expect(
      matchesRuleSchedule(
        { kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' },
        new Date('2026-12-05T08:51:00.000Z'),
        hours,
      ),
    ).toBe(false);

    // Exception day 2026-12-24: opens at 12:00 Warsaw -> 11:50 Warsaw is 10:50 UTC
    expect(
      matchesRuleSchedule(
        { kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' },
        new Date('2026-12-24T10:50:00.000Z'),
        hours,
      ),
    ).toBe(true);
  });
});
