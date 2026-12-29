import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ApiKeyRecord } from "../types.js";
import type { BillingStore } from "./types.js";

interface FileShape {
  version: 1;
  keys: Record<string, ApiKeyRecord>;
}

/**
 * Zero-dependency JSON file store. Loads the whole file into memory on
 * construction and writes it back atomically (temp file + rename) on each
 * mutation. Fine for a single-process gateway with modest key counts; replace
 * with SQLite/Postgres (same BillingStore interface) if you outgrow it.
 */
export class JsonFileStore implements BillingStore {
  private readonly filePath: string;
  private data: FileShape;

  constructor(dataDir: string, fileName = "keys.json") {
    const dir = resolve(dataDir);
    this.filePath = join(dir, fileName);
    mkdirSync(dir, { recursive: true });
    this.data = this.load();
  }

  private load(): FileShape {
    if (!existsSync(this.filePath)) {
      return { version: 1, keys: {} };
    }
    try {
      const raw = readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<FileShape>;
      return { version: 1, keys: parsed.keys ?? {} };
    } catch {
      // Corrupt/empty file: start fresh rather than crash the gateway.
      return { version: 1, keys: {} };
    }
  }

  private persist(): void {
    const tmp = `${this.filePath}.tmp`;
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  getKey(key: string): ApiKeyRecord | undefined {
    const rec = this.data.keys[key];
    return rec ? { ...rec } : undefined;
  }

  getKeyByChargeId(chargeId: string): ApiKeyRecord | undefined {
    for (const rec of Object.values(this.data.keys)) {
      if (rec.chargeId === chargeId) return { ...rec };
    }
    return undefined;
  }

  putKey(record: ApiKeyRecord): void {
    this.data.keys[record.key] = { ...record };
    this.persist();
  }

  updateKey(key: string, patch: Partial<ApiKeyRecord>): ApiKeyRecord | undefined {
    const current = this.data.keys[key];
    if (!current) return undefined;
    const updated: ApiKeyRecord = { ...current, ...patch, key: current.key };
    this.data.keys[key] = updated;
    this.persist();
    return { ...updated };
  }

  allKeys(): ApiKeyRecord[] {
    return Object.values(this.data.keys).map((r) => ({ ...r }));
  }
}

/** In-memory store (no disk I/O). Used by tests and ephemeral environments. */
export class MemoryStore implements BillingStore {
  private keys = new Map<string, ApiKeyRecord>();

  getKey(key: string): ApiKeyRecord | undefined {
    const rec = this.keys.get(key);
    return rec ? { ...rec } : undefined;
  }

  getKeyByChargeId(chargeId: string): ApiKeyRecord | undefined {
    for (const rec of this.keys.values()) {
      if (rec.chargeId === chargeId) return { ...rec };
    }
    return undefined;
  }

  putKey(record: ApiKeyRecord): void {
    this.keys.set(record.key, { ...record });
  }

  updateKey(key: string, patch: Partial<ApiKeyRecord>): ApiKeyRecord | undefined {
    const current = this.keys.get(key);
    if (!current) return undefined;
    const updated: ApiKeyRecord = { ...current, ...patch, key: current.key };
    this.keys.set(key, updated);
    return { ...updated };
  }

  allKeys(): ApiKeyRecord[] {
    return [...this.keys.values()].map((r) => ({ ...r }));
  }
}
