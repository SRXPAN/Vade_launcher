import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultBuiltinRules, evaluateHealth, validatePc, type AppLanguage } from '@vade/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { L, localizeMessage, MESSAGES, setMessageLanguage } from '../src/shared/l10n';

const here = path.dirname(fileURLToPath(import.meta.url));
const roots = [path.resolve(here, '../src/main'), path.resolve(here, '../src/shared')];

/** Keys of every L`…` in a source text: expressions become {}, templates inside expressions are keys of their own. */
function messageKeys(src: string): string[] {
  const keys: string[] = [];
  const readTemplate = (start: number, tagged: boolean): number => {
    let text = '';
    let i = start;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') {
        const c = src[i + 1];
        text += c === 'n' ? '\n' : c;
        i += 2;
      } else if (src[i] === '$' && src[i + 1] === '{') {
        text += '{}';
        i = readCode(i + 2, true);
      } else text += src[i++];
    }
    if (tagged) keys.push(text);
    return i + 1;
  };
  const readCode = (start: number, inExpression: boolean): number => {
    let depth = 0;
    let i = start;
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/' && src[i - 1] !== ':') {
        const end = src.indexOf('\n', i);
        i = end < 0 ? src.length : end;
      } else if (c === '/' && src[i + 1] === '*') i = src.indexOf('*/', i) + 2;
      else if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
        i = j + 1;
      } else if (c === '`') i = readTemplate(i + 1, src[i - 1] === 'L' && !/[\w$]/.test(src[i - 2] ?? ''));
      else if (c === '{') {
        depth++;
        i++;
      } else if (c === '}') {
        if (inExpression && depth === 0) return i + 1;
        depth--;
        i++;
      } else i++;
    }
    return i;
  };
  readCode(0, false);
  return keys;
}

const used = new Set(
  roots.flatMap((dir) =>
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && f !== 'l10n.ts')
      .flatMap((f) => messageKeys(fs.readFileSync(path.join(dir, f), 'utf8'))),
  ),
);

const as = (lang: AppLanguage) => setMessageLanguage(() => lang);

afterEach(() => as('uk'));

describe('messages built outside the renderer', () => {
  it('finds the messages in the sources', () => {
    expect(used.size).toBeGreaterThan(150);
    expect(used).toContain('Чергу ({}) запущено для {} ПК');
  });

  it('has Polish and English for every one of them', () => {
    expect([...used].filter((key) => !MESSAGES[key])).toEqual([]);
  });

  it('keeps every value of the message in the translations', () => {
    const holes = (s: string) => s.split('{}').length;
    const broken = Object.entries(MESSAGES).filter(([key, [pl, en]]) => !pl || !en || holes(pl) !== holes(key) || holes(en) !== holes(key));
    expect(broken.map(([key]) => key)).toEqual([]);
  });

  it('leaves no Ukrainian in the translations', () => {
    const mixed = Object.entries(MESSAGES).filter(([, row]) => row.some((s) => /[А-Яа-яІіЇїЄєҐґ]/.test(s)));
    expect(mixed.map(([key]) => key)).toEqual([]);
  });

  it('follows the language of the interface without a restart', () => {
    const text = () => L`Чергу (${'steam'}) запущено для ${3} ПК`;
    expect(text()).toBe('Чергу (steam) запущено для 3 ПК');
    as('pl');
    expect(text()).toBe('Kolejka (steam) uruchomiona, liczba PC: 3');
    as('en');
    expect(text()).toBe('Queue (steam) started, PCs: 3');
  });

  it('shows an unknown message as it is', () => {
    as('en');
    expect(L`Щось нове ${1}`).toBe('Щось нове 1');
    expect(localizeMessage('Steam: logged in')).toBe('Steam: logged in');
  });
});

describe('messages of the shared code', () => {
  const ukrainian = /[А-Яа-яІіЇїЄєҐґ]/;

  it('translates every error of the PC form', () => {
    const pc = { id: 5, ip: '127.0.0.2', mac: '02:00:00:00:00:02', zone: 'Regular' };
    const errors = [
      ...validatePc({ id: 0, ip: 'x', mac: 'x', zone: ' ' }, [], null),
      ...validatePc({ ...pc }, [pc], null),
    ];
    expect(errors).toHaveLength(7);
    as('en');
    expect(errors.map(localizeMessage).filter((s) => ukrainian.test(s))).toEqual([]);
    expect(errors.map(localizeMessage)).toContain('IP 127.0.0.2 is already used by another PC.');
  });

  it('translates hardware health and the built-in rules', () => {
    const issues = evaluateHealth(
      { ramTotalGb: 8, refreshRateHz: 60, gpuTempC: 95, ssd: [{ model: 'Disk', wearPct: 99 }] } as never,
      { minRamGb: 16, minRefreshRateHz: 144, maxGpuTempC: 85, maxSsdWearPct: 80 } as never,
    );
    expect(issues).toHaveLength(4);
    as('pl');
    expect(issues.map((i) => localizeMessage(i.message)).filter((s) => ukrainian.test(s))).toEqual([]);
    const rules = defaultBuiltinRules().flatMap((r) => [r.name, r.description ?? '']);
    expect(rules.map(localizeMessage).filter((s) => ukrainian.test(s))).toEqual([]);
  });
});
