import fs from 'node:fs';
import path from 'node:path';
import { sanitizeTournament, toPublicTournament, type PublicTournament, type Tournament } from '@vade/protocol';

function readJsonSafe(file: string): unknown | null {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function writeAtomicWithBak(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

/**
 * Atomic JSON store for tournaments in `<dataDir>/tournaments.json` (with `.bak` fallback).
 */
export class TournamentStore {
  readonly file: string;
  private items: Tournament[] = [];

  constructor(readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'tournaments.json');
    this.reloadFromDisk();
  }

  /** Reloads tournaments from disk (falling back to `.bak` on parse failure). */
  reloadFromDisk(): Tournament[] {
    const raw = readJsonSafe(this.file) ?? readJsonSafe(`${this.file}.bak`);
    const out: Tournament[] = [];
    const seen = new Set<string>();
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (out.length >= 100) break;
        const clean = sanitizeTournament(item);
        if (!clean || seen.has(clean.id)) continue;
        seen.add(clean.id);
        out.push(clean);
      }
    }
    this.items = out;
    return this.list();
  }

  /** Returns a deep copy of all stored tournaments sorted newest/active first. */
  list(): Tournament[] {
    return structuredClone(this.items);
  }

  get(id: string): Tournament | null {
    const found = this.items.find((t) => t.id === id);
    return found ? structuredClone(found) : null;
  }

  /** Returns the currently active tournament, if any. */
  getActive(): Tournament | null {
    const found = this.items.find((t) => t.status === 'active');
    return found ? structuredClone(found) : null;
  }

  /** Returns the public-safe active tournament payload for TVs and the club website. */
  getPublicActive(): PublicTournament | null {
    const found = this.items.find((t) => t.status === 'active');
    return found ? toPublicTournament(found) : null;
  }

  /** Inserts or updates a tournament atomically after sanitization. */
  save(raw: unknown): Tournament | null {
    const clean = sanitizeTournament(raw);
    if (!clean) return null;
    clean.updatedAt = new Date().toISOString();
    const idx = this.items.findIndex((t) => t.id === clean.id);
    if (idx >= 0) {
      this.items[idx] = clean;
    } else {
      this.items.unshift(clean);
    }
    if (this.items.length > 100) {
      this.items = this.items.slice(0, 100);
    }
    this.persist();
    return structuredClone(clean);
  }

  remove(id: string): Tournament[] {
    const before = this.items.length;
    this.items = this.items.filter((t) => t.id !== id);
    if (this.items.length !== before) {
      this.persist();
    }
    return this.list();
  }

  private persist(): void {
    writeAtomicWithBak(this.file, JSON.stringify(this.items, null, 2));
  }
}
