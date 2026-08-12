// lib/tabs.js — Shared tab query and grouping logic

/**
 * Get all windows with their tabs, grouped and sorted.
 * @returns {Promise<{windows: Array<{id, focused, tabs: Array}>}>}
 */
export async function getAllWindowsWithTabs() {
  const windows = await chrome.windows.getAll({ populate: true });
  return {
    windows: windows
      .sort((a, b) => (b.focused ? 1 : 0) - (a.focused ? 1 : 0))
      .map(win => ({
        id: win.id,
        focused: win.focused,
        tabs: win.tabs.map(normalizeTab),
      })),
  };
}

/**
 * Get tabs for the current window only.
 * @returns {Promise<{tabs: Array}>}
 */
export async function getCurrentWindowTabs() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  return { tabs: tabs.map(normalizeTab) };
}

/**
 * Normalize a Chrome tab object to our data shape.
 */
function normalizeTab(tab) {
  return {
    id: tab.id,
    windowId: tab.windowId,
    title: tab.title || 'New Tab',
    url: tab.url || '',
    favIconUrl: tab.favIconUrl || '',
    pinned: tab.pinned,
    active: tab.active,
  };
}

/**
 * Find duplicate tabs (same URL across all windows).
 * @param {Array<{id, url}>} tabs
 * @returns {Map<string, Array<number>>} url → [tabId, tabId, ...]
 */
export function findDuplicates(tabs) {
  const urlMap = new Map();
  for (const tab of tabs) {
    if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) continue;
    const key = tab.url.split('#')[0];
    if (!urlMap.has(key)) urlMap.set(key, []);
    urlMap.get(key).push(tab.id);
  }
  const dupes = new Map();
  for (const [url, ids] of urlMap) {
    if (ids.length > 1) dupes.set(url, ids);
  }
  return dupes;
}

/**
 * Merge AI analysis results into tab objects.
 * @param {Array} tabs - normalized tabs
 * @param {Array} analysis - AI results [{id, category, score, doomScroll, reason}]
 * @returns {Array} tabs with analysis merged in
 */
export function mergeAnalysis(tabs, analysis) {
  const analysisMap = new Map();
  for (const item of analysis) {
    analysisMap.set(item.id, item);
  }
  return tabs.map(tab => {
    const ai = analysisMap.get(tab.id);
    if (ai) {
      return { ...tab, category: ai.category, score: ai.score, doomScroll: ai.doomScroll, reason: ai.reason };
    }
    return tab;
  });
}

/**
 * Generate a simple hash of tab URLs for cache key.
 * @param {Array<{url: string}>} tabs
 * @returns {string}
 */
export function tabsHash(tabs) {
  const urls = tabs.map(t => t.url).sort().join('|');
  let hash = 0;
  for (let i = 0; i < urls.length; i++) {
    hash = ((hash << 5) - hash + urls.charCodeAt(i)) | 0;
  }
  return String(hash);
}
