import { DB_NAME, DB_VERSION, STORES } from './schema.js';

export class DevSchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DevSchemaError';
    this.code = 'DEV_SCHEMA_ERROR';
  }
}

// One shared connection for the panel's lifetime: opening IndexedDB on every
// read/write was needless churn. Reset on failure so a dev schema fix retries.
let dbPromise = null;

function createStore(db, storeName, config) {
  const store = db.createObjectStore(storeName, { keyPath: config.keyPath });
  for (const index of config.indexes || []) {
    store.createIndex(index.name, index.keyPath, index.options || {});
  }
}

function ensureStoreIndexes(store, config) {
  for (const index of config.indexes || []) {
    if (!store.indexNames.contains(index.name)) {
      store.createIndex(index.name, index.keyPath, index.options || {});
    }
  }
}

function createMissingStores(db, tx) {
  for (const [storeName, config] of Object.entries(STORES)) {
    if (!db.objectStoreNames.contains(storeName)) {
      createStore(db, storeName, config);
    } else if (tx) {
      // Dev convenience: if store exists but index is missing during upgrade, create it.
      const store = tx.objectStore(storeName);
      ensureStoreIndexes(store, config);
    }
  }
}

function getMissingStores(db) {
  return Object.keys(STORES).filter((name) => !db.objectStoreNames.contains(name));
}

function assertSchema(db) {
  const missing = getMissingStores(db);
  if (missing.length === 0) return;

  const message = "IndexedDB schema is out of date. In DevTools > Application > IndexedDB, delete the 'jobpilot' database (or remove and reload the unpacked extension), then reopen the side panel.";
  const err = new DevSchemaError(message);
  console.error('[JobPilot AI] DevSchemaError:', message, 'Missing stores:', missing);
  // Close so the user can delete the DB in DevTools; the next open re-checks.
  db.close();
  throw err;
}

export function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction;
      try {
        createMissingStores(db, tx);
      } catch (err) {
        console.error('JobPilot AI: DB schema setup failed', err);
        try { tx.abort(); } catch (_e) { /* ignore */ }
        dbPromise = null;
        reject(err);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      try {
        assertSchema(db);
        resolve(db);
      } catch (err) {
        dbPromise = null;
        reject(err);
      }
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

export async function withStore(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;

    try {
      result = fn(store, tx);
    } catch (err) {
      reject(err);
      return;
    }

    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function getAll(storeName) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error || new Error(`Failed to read from ${storeName}`));
    tx.onabort = () => reject(tx.error || new Error(`Failed to read from ${storeName}`));
  });
}

export async function getByKey(storeName, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error || new Error(`Failed to read from ${storeName}`));
    tx.onabort = () => reject(tx.error || new Error(`Failed to read from ${storeName}`));
  });
}

export async function putValue(storeName, value) {
  return withStore(storeName, 'readwrite', (store) => {
    store.put(value);
  });
}

export async function deleteByKey(storeName, key) {
  return withStore(storeName, 'readwrite', (store) => {
    store.delete(key);
  });
}
