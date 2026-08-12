// lib/api-logger.js — Logs API requests and responses to chrome.storage.session

const MAX_LOGS = 50;
const STORAGE_KEY = 'api_logs';

export async function logApiCall({ provider, endpoint, request, response, error, durationMs }) {
  try {
    const entry = {
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      timestamp: new Date().toISOString(),
      provider,
      endpoint,
      request,
      response: error ? null : response,
      error: error || null,
      durationMs,
    };

    const stored = await chrome.storage.session.get(STORAGE_KEY);
    const logs = stored[STORAGE_KEY] || [];
    logs.unshift(entry);

    // Trim old entries
    if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;

    await chrome.storage.session.set({ [STORAGE_KEY]: logs });
    return entry;
  } catch (e) {
    // Logging is best-effort — never break the success path
    console.warn('SmartTabs: failed to log API call:', e.message);
    return null;
  }
}

export async function getLogs() {
  const stored = await chrome.storage.session.get(STORAGE_KEY);
  return stored[STORAGE_KEY] || [];
}

export async function clearLogs() {
  await chrome.storage.session.remove(STORAGE_KEY);
}
