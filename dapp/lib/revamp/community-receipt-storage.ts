import type {WorkflowSignedStorage} from "./reward-workflow-signed-action";

const databaseName = "ckboost-qa-community-release";
const storeName = "receipts";
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(new Error("The browser could not open persisted QA receipt storage."));
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Close any older QA deployment tabs, then refresh this page."));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

function readReceipt(db: IDBDatabase, key: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(new Error("The browser could not read the saved QA receipt."));
  });
}

/** Full signed bytes are kept in IndexedDB. Legacy active receipts remain
 * readable until the same exact receipt has been committed to the new store. */
export async function openCommunityReceiptStorage(
  key: string,
  validateLegacy: (raw: string) => void,
): Promise<WorkflowSignedStorage> {
  const db = await openDatabase();
  const values = new Map<string, string | null>([[key, await readReceipt(db, key)]]);
  function commit(changes: readonly (readonly [string, string | null])[]) {
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite", {durability: "strict"});
      const store = transaction.objectStore(storeName);
      let reason = "The browser could not save the QA receipt. Check browser storage and try again.";
      transaction.onabort = () => reject(new Error(reason));
      transaction.oncomplete = () => {
        for (const [entry, value] of changes) values.set(entry, value);
        resolve();
      };
      for (const [entry, value] of changes) {
        const request = store.get(entry);
        request.onsuccess = () => {
          const current: string | null = request.result ?? null;
          if (current !== (values.get(entry) ?? null) && (entry === key || current !== value)) {
            reason = "The saved release changed in another tab. Refresh this page before continuing.";
            transaction.abort();
            return;
          }
          if (value === null) store.delete(entry);
          else store.put(value, entry);
        };
      }
    });
  }
  const legacy = localStorage.getItem(key);
  if (legacy !== null) {
    validateLegacy(legacy);
    const current = values.get(key);
    if (current !== null && current !== undefined && current !== legacy) {
      throw new Error("Two saved QA deployment receipts differ. Keep both for recovery.");
    }
    if (current !== legacy) await commit([[key, legacy]]);
    if (localStorage.getItem(key) === legacy) localStorage.removeItem(key);
  }

  return {
    getItem: entry => values.get(entry) ?? null,
    setItem: () => { throw new Error("QA receipt writes require an IndexedDB transaction."); },
    removeItem: () => { throw new Error("QA receipt removal requires an IndexedDB transaction."); },
    commit,
  };
}
