import { DB_NAME, DB_VERSION, STORES } from './schema.js';

export class DevSchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DevSchemaError';
    this.code = 'DEV_SCHEMA_ERROR';
  }
}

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
  db.close();
  throw err;
}

export function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction;
      try {
        createMissingStores(db, tx);
      } catch (err) {
        console.error('JobPilot AI: DB schema setup failed', err);
        try { tx.abort(); } catch (_e) { /* ignore */ }
        reject(err);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      try {
        assertSchema(db);
        resolve(db);
      } catch (err) {
        reject(err);
      }
    };

    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
  });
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
      db.close();
      reject(err);
      return;
    }

    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      const err = tx.error || new Error('IndexedDB transaction failed');
      db.close();
      reject(err);
    };
    tx.onabort = () => {
      const err = tx.error || new Error('IndexedDB transaction aborted');
      db.close();
      reject(err);
    };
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
    tx.oncomplete = () => db.close();
    tx.onabort = () => { db.close(); reject(tx.error || new Error(`Failed to read from ${storeName}`)); };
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
    tx.oncomplete = () => db.close();
    tx.onabort = () => { db.close(); reject(tx.error || new Error(`Failed to read from ${storeName}`)); };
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
