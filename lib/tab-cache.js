// lib/tab-cache.js — IndexedDB per-URL analysis cache

const DB_NAME = 'SmartTabsCache';
const DB_VERSION = 1;
const STORE_NAME = 'tab_analysis';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'url' });
        store.createIndex('timestamp', 'timestamp');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

/**
 * Look up cached analysis for a list of URLs.
 * Returns a Map<url, {category, reason}> for hits.
 * Only stable per-URL fields are cached — score and doomScroll
 * depend on cross-tab context and are computed post-merge.
 */
export async function getCachedAnalysis(urls) {
  const db = await openDB();
  const now = Date.now();
  const results = new Map();

  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);

  const promises = urls.map(url => new Promise((resolve) => {
    const req = store.get(url);
    req.onsuccess = () => {
      const record = req.result;
      if (record && (now - record.timestamp) < MAX_AGE_MS) {
        results.set(url, {
          category: record.category,
          reason: record.reason,
        });
      }
      resolve();
    };
    req.onerror = () => resolve(); // skip on error
  }));

  await Promise.all(promises);
  return results;
}

/**
 * Save analysis results for a batch of tabs.
 * Only stores stable per-URL fields (category, reason).
 * @param {Array<{url, category, reason}>} analyzedTabs
 */
export async function cacheAnalysisResults(analyzedTabs) {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const now = Date.now();

  for (const tab of analyzedTabs) {
    if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) continue;
    store.put({
      url: tab.url,
      category: tab.category,
      reason: tab.reason,
      timestamp: now,
    });
  }

  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Remove entries older than MAX_AGE_MS.
 */
export async function pruneCache() {
  const db = await openDB();
  const cutoff = Date.now() - MAX_AGE_MS;
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const index = store.index('timestamp');
  const range = IDBKeyRange.upperBound(cutoff);

  const req = index.openCursor(range);
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };

  return new Promise((resolve) => { tx.oncomplete = resolve; });
}

/**
 * Clear entire cache.
 */
export async function clearCache() {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  tx.objectStore(STORE_NAME).clear();
  return new Promise((resolve) => { tx.oncomplete = resolve; });
}

/**
 * Get cache stats: entry count and estimated size in bytes.
 */
export async function getCacheStats() {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);

  return new Promise((resolve) => {
    const countReq = store.count();
    let estimatedBytes = 0;
    const cursorReq = store.openCursor();

    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        estimatedBytes += JSON.stringify(cursor.value).length * 2; // UTF-16
        cursor.continue();
      }
    };

    tx.oncomplete = () => {
      resolve({ entries: countReq.result, bytes: estimatedBytes });
    };
    tx.onerror = () => resolve({ entries: 0, bytes: 0 });
  });
}
