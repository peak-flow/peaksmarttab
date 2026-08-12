// lib/youtube-api.js — YouTube Data API v3 integration
// Fetches video metadata (channel, description, category) with batching + IndexedDB cache

const YT_DB_NAME = 'SmartTabsYouTube';
const YT_DB_VERSION = 1;
const YT_STORE = 'video_details';
const YT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (video metadata rarely changes)
const YT_BATCH_SIZE = 50; // YouTube API max per request
const DESC_TRUNCATE = 150; // chars to keep for AI prompt

let ytDbPromise = null;

function openYtDB() {
  if (ytDbPromise) return ytDbPromise;
  ytDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(YT_DB_NAME, YT_DB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(YT_STORE)) {
        const store = db.createObjectStore(YT_STORE, { keyPath: 'videoId' });
        store.createIndex('timestamp', 'timestamp');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      ytDbPromise = null;
      reject(request.error);
    };
  });
  return ytDbPromise;
}

// --- Video ID extraction ---
const YT_ID_REGEX = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;

export function getVideoId(url) {
  const match = url.match(YT_ID_REGEX);
  return match ? match[1] : null;
}

export function isYouTubeVideo(url) {
  return !!getVideoId(url);
}

// --- Cache operations ---
async function getCachedVideos(videoIds) {
  const db = await openYtDB();
  const now = Date.now();
  const results = new Map();
  const tx = db.transaction(YT_STORE, 'readonly');
  const store = tx.objectStore(YT_STORE);

  const promises = videoIds.map(id => new Promise(resolve => {
    const req = store.get(id);
    req.onsuccess = () => {
      const record = req.result;
      if (record && (now - record.timestamp) < YT_MAX_AGE_MS) {
        results.set(id, record);
      }
      resolve();
    };
    req.onerror = () => resolve();
  }));

  await Promise.all(promises);
  return results;
}

async function cacheVideos(videos) {
  const db = await openYtDB();
  const tx = db.transaction(YT_STORE, 'readwrite');
  const store = tx.objectStore(YT_STORE);
  const now = Date.now();

  for (const v of videos) {
    store.put({ ...v, timestamp: now });
  }

  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// --- Fetch from YouTube API ---
async function fetchBatch(videoIds, apiKey) {
  const idString = videoIds.join(',');
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${idString}&key=${apiKey}`;

  const response = await fetch(url);
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`YouTube API ${response.status}: ${err}`);
  }

  const data = await response.json();
  if (!data.items) return [];

  return data.items.map(item => ({
    videoId: item.id,
    channelTitle: item.snippet.channelTitle || '',
    description: item.snippet.description || '',
    categoryId: item.snippet.categoryId || '',
    tags: (item.snippet.tags || []).slice(0, 5), // keep top 5 tags
    duration: item.contentDetails?.duration || '',
    viewCount: item.statistics?.viewCount || '0',
  }));
}

// --- YouTube category ID to name ---
const CATEGORY_MAP = {
  '1': 'Film & Animation', '2': 'Autos & Vehicles', '10': 'Music',
  '15': 'Pets & Animals', '17': 'Sports', '18': 'Short Movies',
  '19': 'Travel & Events', '20': 'Gaming', '21': 'Videoblogging',
  '22': 'People & Blogs', '23': 'Comedy', '24': 'Entertainment',
  '25': 'News & Politics', '26': 'Howto & Style', '27': 'Education',
  '28': 'Science & Technology', '29': 'Nonprofits & Activism',
};

export function getCategoryName(categoryId) {
  return CATEGORY_MAP[categoryId] || 'Unknown';
}

/**
 * Enrich YouTube tabs with API metadata.
 * Uses IndexedDB cache first, batches uncached IDs (50 per request).
 * Returns Map<videoId, metadata> for all successfully fetched videos.
 */
export async function enrichYouTubeTabs(tabs, apiKey) {
  if (!apiKey) return new Map();

  // Extract video IDs from YouTube tabs
  const videoTabs = [];
  for (const tab of tabs) {
    const videoId = getVideoId(tab.url);
    if (videoId) videoTabs.push({ ...tab, videoId });
  }
  if (videoTabs.length === 0) return new Map();

  const allVideoIds = [...new Set(videoTabs.map(t => t.videoId))];

  // Check cache
  const cached = await getCachedVideos(allVideoIds);
  const uncachedIds = allVideoIds.filter(id => !cached.has(id));

  console.log(`[SmartTabs YT API] ${cached.size} cached, ${uncachedIds.length} to fetch`);

  // Batch fetch uncached
  if (uncachedIds.length > 0) {
    for (let i = 0; i < uncachedIds.length; i += YT_BATCH_SIZE) {
      const batch = uncachedIds.slice(i, i + YT_BATCH_SIZE);
      try {
        const results = await fetchBatch(batch, apiKey);
        await cacheVideos(results);
        for (const r of results) {
          cached.set(r.videoId, r);
        }
      } catch (e) {
        console.warn(`[SmartTabs YT API] Batch fetch failed:`, e.message);
        // Continue with remaining batches
      }
      // Small delay between batches to avoid rate limits
      if (i + YT_BATCH_SIZE < uncachedIds.length) {
        await new Promise(r => setTimeout(r, 100));
      }
    }
  }

  return cached;
}

/**
 * Format YouTube metadata for inclusion in AI prompt.
 * Keeps it concise: channel + truncated description + YT category.
 */
export function formatForPrompt(metadata) {
  if (!metadata) return '';

  const parts = [];
  if (metadata.channelTitle) parts.push(`ch:${metadata.channelTitle}`);
  if (metadata.categoryId) parts.push(`yt:${getCategoryName(metadata.categoryId)}`);
  if (metadata.description) {
    const desc = metadata.description.replace(/\n/g, ' ').trim();
    const truncated = desc.length > DESC_TRUNCATE ? desc.slice(0, DESC_TRUNCATE) + '...' : desc;
    if (truncated) parts.push(`desc:${truncated}`);
  }
  return parts.join(' | ');
}

/**
 * Prune expired entries from YouTube cache.
 */
export async function pruneYtCache() {
  try {
    const db = await openYtDB();
    const cutoff = Date.now() - YT_MAX_AGE_MS;
    const tx = db.transaction(YT_STORE, 'readwrite');
    const store = tx.objectStore(YT_STORE);
    const index = store.index('timestamp');
    const range = IDBKeyRange.upperBound(cutoff);

    const req = index.openCursor(range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) { cursor.delete(); cursor.continue(); }
    };
    return new Promise(resolve => { tx.oncomplete = resolve; });
  } catch (e) {
    console.warn('[SmartTabs YT API] Prune failed:', e);
  }
}

/**
 * Get YouTube cache stats.
 */
export async function getYtCacheStats() {
  try {
    const db = await openYtDB();
    const tx = db.transaction(YT_STORE, 'readonly');
    const store = tx.objectStore(YT_STORE);

    return new Promise((resolve) => {
      const countReq = store.count();
      let estimatedBytes = 0;
      const cursorReq = store.openCursor();

      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          estimatedBytes += JSON.stringify(cursor.value).length * 2;
          cursor.continue();
        }
      };

      tx.oncomplete = () => {
        resolve({ entries: countReq.result, bytes: estimatedBytes });
      };
      tx.onerror = () => resolve({ entries: 0, bytes: 0 });
    });
  } catch {
    return { entries: 0, bytes: 0 };
  }
}

/**
 * Clear entire YouTube cache.
 */
export async function clearYtCache() {
  const db = await openYtDB();
  const tx = db.transaction(YT_STORE, 'readwrite');
  tx.objectStore(YT_STORE).clear();
  return new Promise((resolve) => { tx.oncomplete = resolve; });
}
