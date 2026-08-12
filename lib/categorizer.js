// lib/categorizer.js — Prompt builder and response parser

const CATEGORIES = ['Research', 'Work', 'Social Media', 'Entertainment', 'News', 'Shopping', 'Reference', 'Other'];

/**
 * Build the analysis prompt from a list of tabs.
 * @param {Array<{id, title, url}>} tabs
 * @param {string[]} [allCategories] - full category list including custom (defaults to built-in)
 * @param {Map} [ytMetadata] - optional Map<videoId, {channelTitle, description, categoryId}>
 * @returns {string}
 */
export function buildPrompt(tabs, allCategories, ytMetadata) {
  const cats = allCategories || CATEGORIES;
  const tabList = tabs.map((t, i) => {
    let line = `[${t.id}] "${t.title}" — ${extractDomain(t.url)}`;
    // Append YouTube metadata if available
    if (ytMetadata && t._ytMeta) {
      line += ` | ${t._ytMeta}`;
    }
    return line;
  }).join('\n');

  return `Analyze these browser tabs. For each tab, assign:
1. category: one of ${cats.join(', ')}
2. score: 1-10 productivity score (10 = highly productive/useful)
3. reason: one short sentence explaining the categorization

YouTube tabs include extra metadata (ch=channel, yt=YouTube category, desc=description snippet). Use this for more accurate categorization.

Tabs:
${tabList}

Respond ONLY with valid JSON, no markdown fences, no explanation:
{"tabs": [{"id": <tab_id>, "category": "<category>", "score": <1-10>, "reason": "<reason>"}]}`;
}

/**
 * Parse AI response text into structured data.
 * Falls back gracefully for malformed responses.
 * @param {string} responseText
 * @param {Array<{id}>} originalTabs - for fallback
 * @returns {{tabs: Array, summary: object}}
 */
/**
 * @param {string} responseText
 * @param {Array<{id}>} originalTabs - for fallback
 * @param {string[]} [allCategories] - full category list including custom
 */
export function parseResponse(responseText, originalTabs, allCategories) {
  const cats = allCategories || CATEGORIES;
  let text = responseText.trim();

  // Strip markdown fences
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }

  try {
    const data = JSON.parse(text);

    // Handle both {"tabs": [...]} and bare array [...]
    const rawTabs = Array.isArray(data) ? data : data.tabs;
    if (!Array.isArray(rawTabs)) {
      return fallbackResponse(originalTabs);
    }

    const tabs = rawTabs.map(t => ({
      id: t.id,
      category: cats.includes(t.category) ? t.category : 'Other',
      score: typeof t.score === 'number' ? Math.max(1, Math.min(10, Math.round(t.score))) : 5,
      doomScroll: false, // computed post-merge by computeDoomScroll()
      reason: String(t.reason || ''),
    }));

    return { tabs, summary: buildSummary(tabs) };
  } catch (e) {
    console.warn('SmartTabs: Failed to parse AI response, using fallback', e);
    return fallbackResponse(originalTabs);
  }
}

function fallbackResponse(tabs) {
  const fallbackTabs = tabs.map(t => ({
    id: t.id,
    category: 'Other',
    score: 5,
    doomScroll: false,
    reason: 'Could not analyze — AI response was malformed',
  }));
  return { tabs: fallbackTabs, summary: buildSummary(fallbackTabs) };
}

function buildSummary(tabs) {
  const byCategory = {};
  let doomCount = 0;
  for (const t of tabs) {
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
    if (t.doomScroll) doomCount++;
  }
  return { total: tabs.length, by_category: byCategory, doom_scroll_count: doomCount, suggested_close: [] };
}

function extractDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

const DOOM_DOMAINS = new Set([
  'reddit.com', 'twitter.com', 'x.com', 'facebook.com', 'instagram.com',
  'tiktok.com', 'twitch.tv', 'tumblr.com', 'pinterest.com',
  'threads.net', 'bsky.app',
]);

const DOOM_CATEGORIES = new Set(['Social Media', 'Entertainment']);

/**
 * Compute doomScroll and adjust scores based on cross-tab context.
 * This runs after merging cached + fresh results so decisions
 * reflect the actual set of open tabs, not stale per-URL judgments.
 * @param {Array<{id, category, score, reason, url}>} tabs - all tabs with category assigned
 * @returns {Array} tabs with doomScroll and adjusted score
 */
export function computeDoomScroll(tabs) {
  // Count tabs per domain for doom-scroll pattern detection
  const domainCounts = {};
  for (const tab of tabs) {
    const domain = extractDomain(tab.url).replace(/^www\./, '');
    domainCounts[domain] = (domainCounts[domain] || 0) + 1;
  }

  return tabs.map(tab => {
    const domain = extractDomain(tab.url).replace(/^www\./, '');
    const isDoomCategory = DOOM_CATEGORIES.has(tab.category);
    const isDoomDomain = DOOM_DOMAINS.has(domain);
    const hasManyFromSameDomain = domainCounts[domain] >= 3;

    const doomScroll = isDoomCategory && (isDoomDomain || hasManyFromSameDomain);

    // Adjust score: doom-scroll tabs get capped at 3
    let score = tab.score;
    if (doomScroll && score > 3) score = 3;

    return { ...tab, doomScroll, score };
  });
}

export { CATEGORIES, buildSummary };
