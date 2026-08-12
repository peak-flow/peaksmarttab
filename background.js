// SmartTabs — Service Worker
import { getAllWindowsWithTabs, getCurrentWindowTabs, tabsHash } from './lib/tabs.js';
import { buildSummary, computeDoomScroll } from './lib/categorizer.js';
import { GeminiProvider } from './lib/providers/gemini.js';
import { LMStudioProvider } from './lib/providers/lmstudio.js';
import { getLogs, clearLogs, logApiCall } from './lib/api-logger.js';
import { getCachedAnalysis, cacheAnalysisResults, pruneCache, clearCache } from './lib/tab-cache.js';
import { loadRules, saveRules, saveOverrides, saveCustomCategories, getCategories, getCategoryScore, matchRules } from './lib/rules.js';
import { enrichYouTubeTabs, getVideoId, formatForPrompt, pruneYtCache } from './lib/youtube-api.js';

const BATCH_SIZE = 10;

// --- Badge ---
async function updateBadge() {
  const tabs = await chrome.tabs.query({});
  chrome.action.setBadgeText({ text: String(tabs.length) });
  chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
}

chrome.tabs.onCreated.addListener(updateBadge);
chrome.tabs.onRemoved.addListener(updateBadge);
chrome.runtime.onStartup.addListener(() => { updateBadge(); pruneCache(); pruneYtCache(); });
chrome.runtime.onInstalled.addListener(() => { updateBadge(); pruneCache(); pruneYtCache(); });

// --- Manager shortcut (single-instance) ---
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'open-manager') {
    const extUrl = chrome.runtime.getURL('manager.html');
    const existing = await chrome.tabs.query({ url: extUrl });
    if (existing.length >= 1) {
      const keep = existing[0];
      if (existing.length > 1) {
        await chrome.tabs.remove(existing.slice(1).map(t => t.id));
      }
      await chrome.tabs.update(keep.id, { active: true });
      await chrome.windows.update(keep.windowId, { focused: true });
    } else {
      chrome.tabs.create({ url: 'manager.html' });
    }
  }
});

// --- Provider factory ---
async function getProvider() {
  const settings = await chrome.storage.local.get(['provider', 'geminiApiKey', 'lmEndpoint', 'lmModel']);
  const provider = settings.provider || 'gemini';

  if (provider === 'gemini') {
    if (!settings.geminiApiKey) throw new Error('Gemini API key not configured. Open SmartTabs settings.');
    return new GeminiProvider(settings.geminiApiKey);
  }
  if (provider === 'lmstudio') {
    return new LMStudioProvider(settings.lmEndpoint, settings.lmModel);
  }
  throw new Error(`Unknown provider: ${provider}`);
}

// --- Message router ---
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { command, data } = message;

  switch (command) {
    case 'get-tabs':
      getAllWindowsWithTabs().then(sendResponse);
      return true;

    case 'get-current-window-tabs':
      getCurrentWindowTabs().then(sendResponse);
      return true;

    case 'analyze-tabs':
      (async () => {
        try {
          const tabs = data.tabs;

          // Load rules and categories
          const { coreRules, overrides, customCategories } = await loadRules();
          const allCategories = getCategories(customCategories);

          // 0. Filter internal URLs and apply domain rules
          const ruleResults = [];
          const analyzableTabs = [];
          const pendingTagsMap = new Map();

          for (const tab of tabs) {
            // Skip internal/extension pages entirely — don't show in results
            if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('about:') || tab.url.startsWith('edge://')) {
              continue;
            } else {
              const ruleMatch = matchRules(tab.url, coreRules, overrides);
              if (ruleMatch && ruleMatch.category) {
                ruleResults.push({
                  id: tab.id, url: tab.url,
                  category: ruleMatch.category,
                  score: getCategoryScore(ruleMatch.category, customCategories),
                  doomScroll: false,
                  reason: ruleMatch.reason,
                  source: ruleMatch.source,
                  tags: ruleMatch.tags || [],
                });
              } else {
                if (ruleMatch && ruleMatch.tags && ruleMatch.tags.length) {
                  pendingTagsMap.set(tab.id, ruleMatch.tags);
                }
                analyzableTabs.push(tab);
              }
            }
          }

          // 1. Check IndexedDB cache for each URL
          const urls = analyzableTabs.map(t => t.url);
          const cached = await getCachedAnalysis(urls);

          // 2. Split into cached hits vs uncached
          const cachedResults = [];
          const uncachedTabs = [];
          for (const tab of analyzableTabs) {
            const hit = cached.get(tab.url);
            if (hit) {
              cachedResults.push({
                id: tab.id, url: tab.url,
                category: hit.category,
                score: getCategoryScore(hit.category, customCategories),
                doomScroll: false,
                reason: hit.reason,
                source: 'cache',
                tags: [],
              });
            } else {
              uncachedTabs.push(tab);
            }
          }

          // 2.5. Enrich YouTube tabs with API metadata (channel, description, category)
          const settings = await chrome.storage.local.get(['youtubeApiKey']);
          let ytMetadata = new Map();
          if (settings.youtubeApiKey) {
            try {
              ytMetadata = await enrichYouTubeTabs(uncachedTabs, settings.youtubeApiKey);
              // Attach formatted metadata to uncached tabs for prompt enrichment
              for (const tab of uncachedTabs) {
                const videoId = getVideoId(tab.url);
                if (videoId && ytMetadata.has(videoId)) {
                  tab._ytMeta = formatForPrompt(ytMetadata.get(videoId));
                }
              }
            } catch (e) {
              console.warn('SmartTabs: YouTube API enrichment failed:', e.message);
            }
          }

          // 3. Batch uncached tabs in groups of BATCH_SIZE
          const freshResults = [];
          if (uncachedTabs.length > 0) {
            const provider = await getProvider();
            const totalBatches = Math.ceil(uncachedTabs.length / BATCH_SIZE);

            for (let i = 0; i < uncachedTabs.length; i += BATCH_SIZE) {
              const currentBatch = Math.floor(i / BATCH_SIZE) + 1;
              // Send progress update
              chrome.runtime.sendMessage({
                command: 'analysis-progress',
                data: {
                  current: currentBatch,
                  total: totalBatches,
                  batchSize: BATCH_SIZE,
                  remaining: uncachedTabs.length - i
                }
              }).catch(() => {}); // Ignore errors if popup closed

              const batch = uncachedTabs.slice(i, i + BATCH_SIZE);
              try {
                const batchResult = await provider.analyze(batch, allCategories);
                // Attach URLs for caching — match by ID first, fall back to index
                const withUrls = batchResult.tabs.map((r, idx) => {
                  const orig = batch.find(t => t.id === r.id || t.id === Number(r.id))
                    || batch[idx]; // index fallback if AI returned wrong/stringified ID
                  return { ...r, id: orig?.id ?? r.id, url: orig?.url };
                });
                freshResults.push(...withUrls);
                await cacheAnalysisResults(withUrls);
              } catch (batchErr) {
                console.warn(`SmartTabs: batch ${currentBatch}/${totalBatches} failed:`, batchErr.message);
                // Use fallback results for failed batch so analysis continues
                const fallback = batch.map(t => ({
                  id: t.id, url: t.url, category: 'Other', score: 5,
                  doomScroll: false, reason: 'Batch analysis failed — will retry next time',
                }));
                freshResults.push(...fallback);
              }
            }
          }

          // Attach pending tags from tags-only rule matches
          [...cachedResults, ...freshResults].forEach(result => {
            const pending = pendingTagsMap.get(result.id);
            if (pending) {
              result.tags = [...new Set([...(result.tags || []), ...pending])];
            }
          });

          // 4. Merge all results and compute context-dependent fields
          const mergedTabs = [...ruleResults, ...cachedResults, ...freshResults];
          // Attach URLs to cached results for doom-scroll computation
          for (const r of mergedTabs) {
            if (!r.url) {
              const orig = tabs.find(t => t.id === r.id);
              if (orig) r.url = orig.url;
            }
          }
          const allTabs = computeDoomScroll(mergedTabs);
          const summary = buildSummary(allTabs);
          const result = { tabs: allTabs, summary };

          // Also keep session cache for quick re-renders
          const hash = tabsHash(tabs);
          await chrome.storage.session.set({ [`analysis_${hash}`]: result });

          sendResponse({
            ok: true, ...result,
            fromRules: ruleResults.length,
            fromCache: cachedResults.length,
            fromAI: freshResults.length,
          });
        } catch (e) {
          sendResponse({ ok: false, error: e.message });
        }
      })();
      return true;

    case 'get-cached-analysis':
      (async () => {
        const hash = tabsHash(data.tabs);
        const cached = await chrome.storage.session.get(`analysis_${hash}`);
        sendResponse(cached[`analysis_${hash}`] || null);
      })();
      return true;

    case 'clear-tab-cache':
      clearCache().then(() => sendResponse({ ok: true }));
      return true;

    case 'get-cache-stats':
      (async () => {
        const { getCacheStats } = await import('./lib/tab-cache.js');
        const { getYtCacheStats } = await import('./lib/youtube-api.js');
        const [ai, yt] = await Promise.all([getCacheStats(), getYtCacheStats()]);
        sendResponse({ ai, yt });
      })();
      return true;

    case 'clear-yt-cache':
      (async () => {
        const { clearYtCache } = await import('./lib/youtube-api.js');
        await clearYtCache();
        sendResponse({ ok: true });
      })();
      return true;

    case 'close-tabs':
      chrome.tabs.remove(data.tabIds).then(() => {
        sendResponse({ closed: data.tabIds.length });
      });
      return true;

    case 'get-settings':
      chrome.storage.local.get(['provider', 'geminiApiKey', 'lmEndpoint', 'lmModel', 'youtubeApiKey']).then(sendResponse);
      return true;

    case 'save-settings':
      chrome.storage.local.set(data).then(() => sendResponse({ ok: true }));
      return true;

    case 'test-provider':
      (async () => {
        try {
          const provider = await getProvider();
          const result = await provider.testConnection();
          sendResponse(result);
        } catch (e) {
          sendResponse({ ok: false, error: e.message });
        }
      })();
      return true;

    case 'get-logs':
      getLogs().then(sendResponse);
      return true;

    case 'clear-logs':
      clearLogs().then(() => sendResponse({ ok: true }));
      return true;

    // --- Rules CRUD ---
    case 'get-rules':
      loadRules().then(sendResponse);
      return true;

    case 'save-core-rules':
      saveRules(data.rules).then(() => sendResponse({ ok: true }));
      return true;

    case 'save-overrides':
      saveOverrides(data.overrides).then(() => sendResponse({ ok: true }));
      return true;

    case 'save-override':
      (async () => {
        const { overrides } = await loadRules();
        overrides[data.url] = { category: data.category, tags: data.tags || [], reason: data.reason || 'User override' };
        await saveOverrides(overrides);
        sendResponse({ ok: true });
      })();
      return true;

    case 'remove-override':
      (async () => {
        const { overrides } = await loadRules();
        delete overrides[data.url];
        await saveOverrides(overrides);
        sendResponse({ ok: true });
      })();
      return true;

    case 'save-custom-categories':
      saveCustomCategories(data.categories).then(() => sendResponse({ ok: true }));
      return true;

    case 'analyze-youtube':
      (async () => {
        try {
          const tabs = data.tabs;
          const settings = await chrome.storage.local.get(['provider', 'geminiApiKey', 'lmEndpoint', 'lmModel']);
          const providerName = (settings.provider || 'gemini') === 'gemini' ? 'Gemini' : 'LM Studio';

          // Load YouTube cache
          const cacheData = await chrome.storage.local.get('smarttabs_yt_cache');
          const ytCache = cacheData.smarttabs_yt_cache || {};

          // Split into cached vs uncached
          const cachedResults = []; // { id, url, topic, summary }
          const uncachedTabs = [];
          for (const tab of tabs) {
            const hit = ytCache[tab.url];
            if (hit) {
              cachedResults.push({ id: tab.id, url: tab.url, topic: hit.topic, summary: hit.summary });
            } else {
              uncachedTabs.push(tab);
            }
          }

          const allTopics = [];

          // Build topic groups from cached results
          if (cachedResults.length) {
            const cachedMap = new Map();
            for (const r of cachedResults) {
              const key = r.topic.toLowerCase();
              if (!cachedMap.has(key)) cachedMap.set(key, { name: r.topic, tabs: [] });
              cachedMap.get(key).tabs.push({ id: r.id, summary: r.summary });
            }
            allTopics.push(...cachedMap.values());
          }

          // Batch uncached tabs
          const totalBatches = Math.ceil(uncachedTabs.length / BATCH_SIZE);

          for (let i = 0; i < uncachedTabs.length; i += BATCH_SIZE) {
            const batch = uncachedTabs.slice(i, i + BATCH_SIZE);
            const currentBatch = Math.floor(i / BATCH_SIZE) + 1;

            // Send progress update
            chrome.runtime.sendMessage({
              command: 'youtube-progress',
              data: { current: currentBatch, total: totalBatches, remaining: tabs.length - i }
            }).catch(() => {});

            const tabList = batch.map(t => `[${t.id}] "${t.title}"`).join('\n');
            const prompt = `You are analyzing YouTube video tabs. For each tab, assign a descriptive topic tag and write a one-line summary of what the video is about based on the title.

Group related videos under the same topic. Topics should be descriptive and specific (e.g., "AI/ML Tutorials", "Political Commentary", "Music", "Coding - Python", "Tech Reviews").

Here are the YouTube tabs:
${tabList}

Return JSON in this exact format:
{"topics": [{"name": "<topic>", "tabs": [{"id": <tabId>, "summary": "<one-line summary>"}]}]}

Rules:
- Every tab must appear in exactly one topic
- Use the exact tab IDs provided
- Keep summaries concise (under 15 words)
- Merge similar topics rather than creating too many groups`;

            let apiUrl, requestBody;

            if (providerName === 'Gemini') {
              apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${settings.geminiApiKey}`;
              requestBody = {
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
              };
            } else {
              const endpoint = settings.lmEndpoint || 'http://192.168.77.1:1234/v1';
              const model = settings.lmModel || 'qwen3-30b';
              apiUrl = `${endpoint}/chat/completions`;
              requestBody = {
                model,
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.2,
                max_tokens: 4096,
                response_format: { type: 'json_object' },
              };
            }

            const start = performance.now();
            const response = await fetch(apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(requestBody),
            });

            if (!response.ok) {
              const err = await response.text();
              const durationMs = Math.round(performance.now() - start);
              const safeUrl = apiUrl.replace(settings.geminiApiKey || '', '***');
              await logApiCall({ provider: providerName, endpoint: safeUrl, request: requestBody, error: `HTTP ${response.status}: ${err}`, durationMs });
              console.warn(`SmartTabs YouTube: batch ${currentBatch}/${totalBatches} failed: HTTP ${response.status}`);
              // Fallback: put each tab in an "Uncategorized" topic
              allTopics.push({ name: 'Uncategorized', tabs: batch.map(t => ({ id: t.id, summary: 'Analysis failed' })) });
              continue;
            }

            const responseData = await response.json();
            const durationMs = Math.round(performance.now() - start);
            const safeUrl = apiUrl.replace(settings.geminiApiKey || '', '***');
            await logApiCall({ provider: providerName, endpoint: safeUrl, request: requestBody, response: responseData, durationMs });

            let text;
            if (providerName === 'Gemini') {
              text = responseData.candidates?.[0]?.content?.parts?.[0]?.text;
            } else {
              text = responseData.choices?.[0]?.message?.content;
            }

            if (!text) {
              allTopics.push({ name: 'Uncategorized', tabs: batch.map(t => ({ id: t.id, summary: 'Empty response' })) });
              continue;
            }

            const cleaned = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
            const parsed = JSON.parse(cleaned);
            if (parsed.topics) {
              // Cache each result by URL
              for (const topic of parsed.topics) {
                for (const t of topic.tabs) {
                  const orig = batch.find(b => b.id === t.id || b.id === Number(t.id));
                  if (orig) {
                    ytCache[orig.url] = { topic: topic.name, summary: t.summary, cachedAt: Date.now() };
                  }
                }
              }
              allTopics.push(...parsed.topics);
            }
          }

          // Save updated cache
          await chrome.storage.local.set({ smarttabs_yt_cache: ytCache });

          // Merge topics with the same name across batches
          const mergedMap = new Map();
          for (const topic of allTopics) {
            const key = topic.name.toLowerCase();
            if (mergedMap.has(key)) {
              mergedMap.get(key).tabs.push(...topic.tabs);
            } else {
              mergedMap.set(key, { name: topic.name, tabs: [...topic.tabs] });
            }
          }

          sendResponse({ ok: true, topics: [...mergedMap.values()], fromCache: cachedResults.length, fromAI: uncachedTabs.length });
        } catch (e) {
          sendResponse({ ok: false, error: e.message });
        }
      })();
      return true;

    default:
      console.warn('SmartTabs: unknown command', command);
      return false;
  }
});
