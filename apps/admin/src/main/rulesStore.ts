import fs from 'node:fs';
import path from 'node:path';
import {
  defaultRulesConfig,
  RULES_MAX_LOG_ENTRIES,
  sanitizeRulesConfig,
  type RuleRunLogEntry,
  type RulesConfig,
} from '@vade/protocol';

function writeAtomicWithBak(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const json = JSON.stringify(data, null, 2);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, json, 'utf8');
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

function readJsonWithBak(file: string): unknown | null {
  for (const candidate of [file, `${file}.bak`]) {
    try {
      if (!fs.existsSync(candidate)) continue;
      return JSON.parse(fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, '')) as unknown;
    } catch {
      // try fallback
    }
  }
  return null;
}

export class RulesStore {
  readonly rulesFile: string;
  readonly logsFile: string;
  private config: RulesConfig;
  private logs: RuleRunLogEntry[];

  constructor(readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    this.rulesFile = path.join(dir, 'rules.json');
    this.logsFile = path.join(dir, 'rules-log.json');
    this.config = defaultRulesConfig();
    this.logs = [];
    this.reloadFromDisk();
  }

  reloadFromDisk(): RulesConfig {
    const raw = readJsonWithBak(this.rulesFile);
    if (raw) {
      this.config = sanitizeRulesConfig(raw);
    } else {
      this.config = defaultRulesConfig();
      writeAtomicWithBak(this.rulesFile, this.config);
    }

    const rawLogs = readJsonWithBak(this.logsFile);
    if (Array.isArray(rawLogs)) {
      this.logs = rawLogs
        .filter((e): e is RuleRunLogEntry => Boolean(e && typeof e === 'object' && typeof (e as RuleRunLogEntry).id === 'string'))
        .slice(-RULES_MAX_LOG_ENTRIES);
    } else {
      this.logs = [];
    }
    return this.getConfig();
  }

  getConfig(): RulesConfig {
    return structuredClone(this.config);
  }

  saveConfig(raw: unknown): RulesConfig {
    this.config = sanitizeRulesConfig(raw);
    writeAtomicWithBak(this.rulesFile, this.config);
    return this.getConfig();
  }

  getLogs(): RuleRunLogEntry[] {
    return [...this.logs].reverse();
  }

  appendLog(entry: RuleRunLogEntry): RuleRunLogEntry[] {
    this.logs.push(entry);
    if (this.logs.length > RULES_MAX_LOG_ENTRIES) {
      this.logs.splice(0, this.logs.length - RULES_MAX_LOG_ENTRIES);
    }
    writeAtomicWithBak(this.logsFile, this.logs);
    return this.getLogs();
  }

  clearLogs(): RuleRunLogEntry[] {
    this.logs = [];
    writeAtomicWithBak(this.logsFile, this.logs);
    return [];
  }
}
