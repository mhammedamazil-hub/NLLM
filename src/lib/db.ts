/**
 * IndexedDB persistence layer (browser only).
 *
 * Schema version history:
 *   v1 – notebooks, sources, sourceTexts, messages, notes, artifacts, settings
 *   v2 – spaces (AI build spaces per notebook)
 *
 * Upgrades are applied incrementally in `upgrade()` so future versions can add
 * stores/indexes without destroying user data.
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  Artifact,
  Message,
  Note,
  Notebook,
  Prefs,
  ProviderConfig,
  Source,
  SourceText,
  Space,
  WorkspaceExport,
} from "./types";
import { DEFAULT_PREFS } from "./types";

export const DB_NAME = "marginalia";
export const DB_VERSION = 2;
export const EXPORT_VERSION = 1;

interface MarginaliaDB extends DBSchema {
  notebooks: { key: string; value: Notebook; indexes: { updatedAt: number } };
  sources: { key: string; value: Source; indexes: { notebookId: string } };
  sourceTexts: { key: string; value: SourceText };
  messages: { key: string; value: Message; indexes: { notebookId: string } };
  notes: { key: string; value: Note; indexes: { notebookId: string } };
  artifacts: { key: string; value: Artifact; indexes: { notebookId: string } };
  settings: { key: string; value: { key: string; value: unknown } };
  spaces: { key: string; value: Space; indexes: { notebookId: string } };
}

let dbPromise: Promise<IDBPDatabase<MarginaliaDB>> | null = null;

export class DbUnavailableError extends Error {
  constructor(msg = "IndexedDB is not available in this browser context.") {
    super(msg);
    this.name = "DbUnavailableError";
  }
}

export function getDb(): Promise<IDBPDatabase<MarginaliaDB>> {
  if (typeof indexedDB === "undefined") return Promise.reject(new DbUnavailableError());
  if (!dbPromise) {
    dbPromise = openDB<MarginaliaDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore("notebooks", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
          db.createObjectStore("sources", { keyPath: "id" }).createIndex("notebookId", "notebookId");
          db.createObjectStore("sourceTexts", { keyPath: "sourceId" });
          db.createObjectStore("messages", { keyPath: "id" }).createIndex("notebookId", "notebookId");
          db.createObjectStore("notes", { keyPath: "id" }).createIndex("notebookId", "notebookId");
          db.createObjectStore("artifacts", { keyPath: "id" }).createIndex("notebookId", "notebookId");
          db.createObjectStore("settings", { keyPath: "key" });
        }
        if (oldVersion < 2) {
          db.createObjectStore("spaces", { keyPath: "id" }).createIndex("notebookId", "notebookId");
        }
      },
      blocked() {
        console.warn("[db] upgrade blocked by another open tab");
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

/* ---------- Notebooks ---------- */
export const notebooksRepo = {
  async all(): Promise<Notebook[]> {
    const db = await getDb();
    const list = await db.getAll("notebooks");
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async put(nb: Notebook) {
    return (await getDb()).put("notebooks", nb);
  },
  async get(id: string) {
    return (await getDb()).get("notebooks", id);
  },
  /** Deletes the notebook and everything that belongs to it in one transaction. */
  async deleteCascade(id: string) {
    const db = await getDb();
    const tx = db.transaction(
      ["notebooks", "sources", "sourceTexts", "messages", "notes", "artifacts", "spaces"],
      "readwrite",
    );
    const sources = await tx.objectStore("sources").index("notebookId").getAllKeys(id);
    await Promise.all(sources.map((sid) => tx.objectStore("sourceTexts").delete(sid)));
    await Promise.all(sources.map((sid) => tx.objectStore("sources").delete(sid)));
    for (const store of ["messages", "notes", "artifacts", "spaces"] as const) {
      const keys = await tx.objectStore(store).index("notebookId").getAllKeys(id);
      await Promise.all(keys.map((k) => tx.objectStore(store).delete(k)));
    }
    await tx.objectStore("notebooks").delete(id);
    await tx.done;
  },
};

/* ---------- Sources ---------- */
export const sourcesRepo = {
  async byNotebook(notebookId: string): Promise<Source[]> {
    const db = await getDb();
    const list = await db.getAllFromIndex("sources", "notebookId", notebookId);
    return list.sort((a, b) => a.createdAt - b.createdAt);
  },
  async put(source: Source) {
    return (await getDb()).put("sources", source);
  },
  async putText(sourceId: string, text: string) {
    return (await getDb()).put("sourceTexts", { sourceId, text });
  },
  async getText(sourceId: string): Promise<string> {
    const row = await (await getDb()).get("sourceTexts", sourceId);
    return row?.text ?? "";
  },
  async delete(id: string) {
    const db = await getDb();
    const tx = db.transaction(["sources", "sourceTexts"], "readwrite");
    await Promise.all([tx.objectStore("sources").delete(id), tx.objectStore("sourceTexts").delete(id)]);
    await tx.done;
  },
};

/* ---------- Messages ---------- */
export const messagesRepo = {
  async byNotebook(notebookId: string): Promise<Message[]> {
    const db = await getDb();
    const list = await db.getAllFromIndex("messages", "notebookId", notebookId);
    return list.sort((a, b) => a.createdAt - b.createdAt);
  },
  async put(m: Message) {
    return (await getDb()).put("messages", m);
  },
  async delete(id: string) {
    return (await getDb()).delete("messages", id);
  },
  async clearNotebook(notebookId: string) {
    const db = await getDb();
    const tx = db.transaction("messages", "readwrite");
    const keys = await tx.store.index("notebookId").getAllKeys(notebookId);
    await Promise.all(keys.map((k) => tx.store.delete(k)));
    await tx.done;
  },
};

/* ---------- Notes ---------- */
export const notesRepo = {
  async byNotebook(notebookId: string): Promise<Note[]> {
    const db = await getDb();
    const list = await db.getAllFromIndex("notes", "notebookId", notebookId);
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async put(n: Note) {
    return (await getDb()).put("notes", n);
  },
  async delete(id: string) {
    return (await getDb()).delete("notes", id);
  },
};

/* ---------- Artifacts ---------- */
export const artifactsRepo = {
  async byNotebook(notebookId: string): Promise<Artifact[]> {
    const db = await getDb();
    const list = await db.getAllFromIndex("artifacts", "notebookId", notebookId);
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async put(a: Artifact) {
    return (await getDb()).put("artifacts", a);
  },
  async delete(id: string) {
    return (await getDb()).delete("artifacts", id);
  },
};

/* ---------- Spaces ---------- */
export const spacesRepo = {
  async byNotebook(notebookId: string): Promise<Space[]> {
    const db = await getDb();
    const list = await db.getAllFromIndex("spaces", "notebookId", notebookId);
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async put(space: Space) {
    return (await getDb()).put("spaces", space);
  },
  async delete(id: string) {
    return (await getDb()).delete("spaces", id);
  },
};

/* ---------- Settings (provider config + prefs) ---------- */
const PROVIDER_KEY = "provider";
const PREFS_KEY = "prefs";

export const settingsRepo = {
  async get<T>(key: string): Promise<T | null> {
    const row = await (await getDb()).get("settings", key);
    return (row?.value as T | undefined) ?? null;
  },
  /**
   * Durability matters here (handwriting, skills, provider config): idb's
   * put() resolves on request success, which can precede transaction commit,
   * so we await tx.done before reporting success.
   */
  async set(key: string, value: unknown) {
    const db = await getDb();
    const tx = db.transaction("settings", "readwrite");
    if (value === null || value === undefined) await tx.store.delete(key);
    else await tx.store.put({ key, value });
    await tx.done;
  },
  async getProvider(): Promise<ProviderConfig | null> {
    const row = await (await getDb()).get("settings", PROVIDER_KEY);
    return (row?.value as ProviderConfig | undefined) ?? null;
  },
  async setProvider(cfg: ProviderConfig | null) {
    const db = await getDb();
    if (cfg) await db.put("settings", { key: PROVIDER_KEY, value: cfg });
    else await db.delete("settings", PROVIDER_KEY);
  },
  async getPrefs(): Promise<Prefs> {
    const row = await (await getDb()).get("settings", PREFS_KEY);
    return { ...DEFAULT_PREFS, ...((row?.value as Partial<Prefs> | undefined) ?? {}) };
  },
  async setPrefs(prefs: Prefs) {
    return (await getDb()).put("settings", { key: PREFS_KEY, value: prefs });
  },
};

/* ---------- Export / Import ---------- */
export async function exportWorkspace(): Promise<WorkspaceExport> {
  const db = await getDb();
  const [notebooks, sources, sourceTexts, messages, notes, artifacts, spaces, prefs] = await Promise.all([
    db.getAll("notebooks"),
    db.getAll("sources"),
    db.getAll("sourceTexts"),
    db.getAll("messages"),
    db.getAll("notes"),
    db.getAll("artifacts"),
    db.getAll("spaces"),
    settingsRepo.getPrefs(),
  ]);
  // Provider credentials are intentionally NOT exported.
  return {
    app: "marginalia",
    version: EXPORT_VERSION,
    exportedAt: Date.now(),
    notebooks,
    sources,
    sourceTexts,
    messages,
    notes,
    artifacts,
    spaces,
    prefs,
  };
}

export function validateExport(data: unknown): data is WorkspaceExport {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    d.app === "marginalia" &&
    typeof d.version === "number" &&
    Array.isArray(d.notebooks) &&
    Array.isArray(d.sources) &&
    Array.isArray(d.sourceTexts)
  );
}

/** Merges an export into the current database (existing ids are overwritten). */
export async function importWorkspace(data: WorkspaceExport): Promise<{ notebooks: number }> {
  const db = await getDb();
  const tx = db.transaction(
    ["notebooks", "sources", "sourceTexts", "messages", "notes", "artifacts", "spaces"],
    "readwrite",
  );
  await Promise.all([
    ...data.notebooks.map((n) => tx.objectStore("notebooks").put(n)),
    ...data.sources.map((s) => tx.objectStore("sources").put(s)),
    ...data.sourceTexts.map((s) => tx.objectStore("sourceTexts").put(s)),
    ...(data.messages ?? []).map((m) => tx.objectStore("messages").put(m)),
    ...(data.notes ?? []).map((n) => tx.objectStore("notes").put(n)),
    ...(data.artifacts ?? []).map((a) => tx.objectStore("artifacts").put(a)),
    ...(data.spaces ?? []).map((sp) => tx.objectStore("spaces").put(sp)),
  ]);
  await tx.done;
  return { notebooks: data.notebooks.length };
}

export async function wipeDatabase() {
  const db = await getDb();
  const tx = db.transaction(
    ["notebooks", "sources", "sourceTexts", "messages", "notes", "artifacts", "settings", "spaces"],
    "readwrite",
  );
  await Promise.all(
    (["notebooks", "sources", "sourceTexts", "messages", "notes", "artifacts", "settings", "spaces"] as const).map((s) =>
      tx.objectStore(s).clear(),
    ),
  );
  await tx.done;
}
