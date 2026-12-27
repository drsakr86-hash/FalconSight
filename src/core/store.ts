import type { Report } from './report';
import { LISTS } from './schema';
import { LEGACY_CLINICIANS, LEGACY_DOCTORS, LEGACY_KEY, readLegacy } from './legacy';

export interface Settings {
  clinicName: string; clinicInfo: string; logo: string; signature: string;
  referring: string[]; clinicians: string[]; lastClinician: string; dark: boolean; lastBackup: string;
}
export const defaultSettings = (): Settings => ({
  clinicName: 'FalconSight Pro', clinicInfo: '', logo: '', signature: '',
  referring: [...LISTS.referring] as string[], clinicians: [...LISTS.clinicians] as string[], lastClinician: '', dark: false, lastBackup: '',
});

const wrap = <T>(q: IDBRequest<T>) => new Promise<T>((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });

export class Store {
  private constructor(private db: IDBDatabase) {}

  static async open(name = 'falconsight'): Promise<Store> {
    const q = indexedDB.open(name, 1);
    q.onupgradeneeded = () => {
      q.result.createObjectStore('reports', { keyPath: 'id' });
      q.result.createObjectStore('meta');
    };
    return new Store(await wrap(q));
  }

  private tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((ok, no) => {
      const t = this.db.transaction(store, mode);
      const q = run(t.objectStore(store));
      // Wait for the transaction, not the request: only then is the data on disk.
      t.oncomplete = () => ok(q.result);
      t.onerror = t.onabort = () => no(t.error ?? q.error);
    });
  }

  async all(): Promise<Report[]> {
    const r = await this.tx<Report[]>('reports', 'readonly', s => s.getAll());
    return r.sort((a, b) => b.exam.date.localeCompare(a.exam.date) || b.updatedAt.localeCompare(a.updatedAt));
  }
  get = (id: string) => this.tx<Report | undefined>('reports', 'readonly', s => s.get(id));

  /** Refuses to overwrite a final report, whatever the caller asks. */
  async put(r: Report): Promise<void> {
    r.updatedAt = new Date().toISOString();
    const copy = structuredClone(r);
    // Check and write in one transaction, so a second tab cannot approve in between.
    await new Promise<void>((ok, no) => {
      const t = this.db.transaction('reports', 'readwrite'), s = t.objectStore('reports');
      let final = false;
      const q = s.get(r.id) as IDBRequest<Report | undefined>;
      q.onsuccess = () => { if (q.result?.status === 'final') { final = true; t.abort(); } else s.put(copy); };
      t.oncomplete = () => ok();
      t.onabort = () => no(final ? new Error('This report is final and cannot be changed.') : t.error);
    });
  }
  remove = (id: string) => this.tx('reports', 'readwrite', s => s.delete(id)).then(() => undefined);

  async settings(): Promise<Settings> {
    return { ...defaultSettings(), ...((await this.tx<Partial<Settings> | undefined>('meta', 'readonly', s => s.get('settings'))) ?? {}) };
  }
  saveSettings = (v: Settings) => this.tx('meta', 'readwrite', s => s.put(structuredClone(v), 'settings')).then(() => undefined);

  /** The doctor's own Anthropic key. Kept apart from the settings and never put in a backup. */
  aiKey = async () => (await this.tx<string | undefined>('meta', 'readonly', s => s.get('aiKey'))) ?? '';
  async saveAiKey(key: string): Promise<void> {
    if (key) await this.tx('meta', 'readwrite', s => s.put(key, 'aiKey'));
    else await this.tx('meta', 'readwrite', s => s.delete('aiKey'));
  }

  /** Adds reports from a backup. A final report already here is never replaced;
   *  otherwise the most recently updated copy wins. */
  async merge(reports: Report[]): Promise<{ added: number; updated: number; kept: number }> {
    const res = { added: 0, updated: 0, kept: 0 };
    for (const r of reports) {
      const old = await this.get(r.id);
      if (old && (old.status === 'final' || old.updatedAt >= r.updatedAt)) { res.kept++; continue; }
      await this.tx('reports', 'readwrite', s => s.put(r));
      if (old) res.updated++; else res.added++;
    }
    return res;
  }

  /** One-time import of data left by v13 and earlier. The old copy is left in place. */
  async migrate(ls: Storage): Promise<{ imported: number; skipped: number; hadKey: boolean } | null> {
    const hadKey = ls.getItem(LEGACY_KEY) !== null;
    ls.removeItem(LEGACY_KEY); // the old version could send this key through a third-party proxy
    if (await this.tx('meta', 'readonly', s => s.get('migrated'))) return null;
    const { reports, skipped } = readLegacy(ls);
    await this.merge(reports);
    const st = await this.settings();
    for (const [k, prop] of [[LEGACY_DOCTORS, 'referring'], [LEGACY_CLINICIANS, 'clinicians']] as const) {
      try {
        const a: unknown = JSON.parse(ls.getItem(k) ?? 'null');
        if (Array.isArray(a)) st[prop] = [...new Set([...st[prop], ...a.filter((x): x is string => typeof x === 'string')])];
      } catch { /* a damaged list only loses custom names */ }
    }
    await this.saveSettings(st);
    await this.tx('meta', 'readwrite', s => s.put(new Date().toISOString(), 'migrated'));
    return { imported: reports.length, skipped, hadKey };
  }
}
