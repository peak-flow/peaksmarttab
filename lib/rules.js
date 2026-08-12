// lib/rules.js — Domain-based rules engine with custom categories
// Three-tier priority: user overrides > core rules > AI

const STORAGE_KEY_RULES = 'smarttabs_core_rules';
const STORAGE_KEY_OVERRIDES = 'smarttabs_overrides';
const STORAGE_KEY_CATEGORIES = 'smarttabs_custom_categories';

const BUILTIN_CATEGORIES = [
  'Research', 'Work', 'Social Media', 'Entertainment', 'News', 'Shopping', 'Reference', 'Other',
  'AI/ML', 'Dev Tools', 'Learning', 'Infra',
];

const BUILTIN_CATEGORY_COLORS = {
  'Research': '#1e66f5', 'Work': '#40a02b', 'Social Media': '#e64553',
  'Entertainment': '#fe640b', 'News': '#df8e1d', 'Shopping': '#8839ef',
  'Reference': '#179299', 'Other': '#6c7086',
  'AI/ML': '#f472b6', 'Dev Tools': '#38bdf8', 'Learning': '#a78bfa', 'Infra': '#34d399',
};

const BUILTIN_CATEGORY_SCORES = {
  'Research': 8, 'Work': 9, 'Social Media': 3, 'Entertainment': 3,
  'News': 5, 'Shopping': 4, 'Reference': 7, 'Other': 5,
  'AI/ML': 8, 'Dev Tools': 8, 'Learning': 7, 'Infra': 8,
};

const DEFAULT_CORE_RULES = [
  // AI/ML
  { id: 'r10', pattern: 'huggingface.co', category: 'AI/ML', tags: [] },
  { id: 'r11', pattern: 'kaggle.com', category: 'AI/ML', tags: [] },
  { id: 'r12', pattern: 'arxiv.org', category: 'AI/ML', tags: [] },
  { id: 'r13', pattern: 'docs.coqui.ai', category: 'AI/ML', tags: [] },
  { id: 'r14', pattern: 'chat.qwen.ai', category: 'AI/ML', tags: [] },
  // Dev Tools
  { id: 'r20', pattern: 'github.com', category: 'Dev Tools', tags: ['repo'] },
  { id: 'r21', pattern: 'plugins.jetbrains.com', category: 'Dev Tools', tags: [] },
  { id: 'r22', pattern: 'torchlight.dev', category: 'Dev Tools', tags: [] },
  { id: 'r23', pattern: 'fastify.dev', category: 'Dev Tools', tags: [] },
  // Learning
  { id: 'r30', pattern: 'zerotomastery.io', category: 'Learning', tags: [] },
  { id: 'r31', pattern: 'udemy.com', category: 'Learning', tags: [] },
  { id: 'r32', pattern: 'nostarch.com', category: 'Learning', tags: [] },
  { id: 'r33', pattern: 'meetup.com', category: 'Learning', tags: [] },
  // Playground
  { id: 'r40', pattern: 'aistudio.google.com', category: 'Playground', tags: ['gemini'] },
  { id: 'r41', pattern: 'comfyuiweb.com', category: 'Playground', tags: [] },
  { id: 'r42', pattern: 'repoprompt.com', category: 'Playground', tags: [] },
  // Infra
  { id: 'r50', pattern: 'cloud.digitalocean.com', category: 'Infra', tags: [] },
  { id: 'r51', pattern: 'signin.aws.amazon.com', category: 'Infra', tags: [] },
  { id: 'r52', pattern: 'forge.laravel.com', category: 'Infra', tags: [] },
  // Tickets
  { id: 'r60', pattern: 'freshservice.com', category: 'Tickets', tags: ['ticket'] },
  // Documents
  { id: 'r70', pattern: 'sharepoint.com', category: 'Documents', tags: [] },
  // Collaboration
  { id: 'r80', pattern: 'slack.com', category: 'Collaboration', tags: [] },
  // Research
  { id: 'r90', pattern: 'substack.com', category: 'Research', tags: [] },
  // Search — path-based rules (google.com/search, not google.com/drive)
  { id: 'r100', pattern: 'google.com/search', category: 'Search', tags: [] },
  { id: 'r101', pattern: 'search.brave.com', category: 'Search', tags: [] },
  // AI Chat Tools
  { id: 'r110', pattern: 'claude.ai', category: 'AI/ML', tags: ['claude'] },
  { id: 'r111', pattern: 'chatgpt.com', category: 'AI/ML', tags: ['chatgpt'] },
  { id: 'r112', pattern: 'chat.openai.com', category: 'AI/ML', tags: ['chatgpt'] },
  { id: 'r113', pattern: 'gemini.google.com', category: 'AI/ML', tags: ['gemini'] },
  // Protocol-based rules (matched by scheme, not domain)
  { id: 'r200', pattern: 'file://', category: 'Local Files', tags: [] },
  { id: 'r201', pattern: 'chrome-extension://', category: 'Extensions', tags: [] },
];

const DEFAULT_CUSTOM_CATEGORIES = [
  { name: 'Playground',         color: '#fb923c', score: 6 },
  { name: 'Tickets',            color: '#fbbf24', score: 9 },
  { name: 'Documents',          color: '#94a3b8', score: 7 },
  { name: 'Collaboration',      color: '#60a5fa', score: 7 },
  { name: 'Search',             color: '#e2e8f0', score: 5 },
  { name: 'Local Files',        color: '#a3e635', score: 6 },
  { name: 'Extensions',         color: '#c084fc', score: 5 },
];

// --- Storage helpers ---

async function loadRules() {
  const data = await chrome.storage.local.get([STORAGE_KEY_RULES, STORAGE_KEY_OVERRIDES, STORAGE_KEY_CATEGORIES]);
  return {
    coreRules: data[STORAGE_KEY_RULES] || DEFAULT_CORE_RULES,
    overrides: data[STORAGE_KEY_OVERRIDES] || {},
    customCategories: data[STORAGE_KEY_CATEGORIES] || DEFAULT_CUSTOM_CATEGORIES,
  };
}

async function saveRules(coreRules) {
  await chrome.storage.local.set({ [STORAGE_KEY_RULES]: coreRules });
}

async function saveOverrides(overrides) {
  await chrome.storage.local.set({ [STORAGE_KEY_OVERRIDES]: overrides });
}

async function saveCustomCategories(categories) {
  await chrome.storage.local.set({ [STORAGE_KEY_CATEGORIES]: categories });
}

// --- Category helpers ---

function getCategories(customCategories) {
  const customNames = (customCategories || []).map(c => c.name);
  return [...BUILTIN_CATEGORIES, ...customNames];
}

function getCategoryColor(name, customCategories) {
  if (BUILTIN_CATEGORY_COLORS[name]) return BUILTIN_CATEGORY_COLORS[name];
  const custom = (customCategories || []).find(c => c.name === name);
  return custom ? custom.color : '#6c7086';
}

function getCategoryScore(name, customCategories) {
  if (BUILTIN_CATEGORY_SCORES[name] !== undefined) return BUILTIN_CATEGORY_SCORES[name];
  const custom = (customCategories || []).find(c => c.name === name);
  return custom ? custom.score : 5;
}

function getAllCategoryColors(customCategories) {
  const colors = { ...BUILTIN_CATEGORY_COLORS };
  for (const c of (customCategories || [])) {
    colors[c.name] = c.color;
  }
  return colors;
}

// --- Domain matching ---

function ruleDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch { return null; }
}

function matchOverride(url, overrides) {
  const override = overrides[url];
  if (override) return { ...override, source: 'override', reason: 'User override' };
  return null;
}

function matchCoreRule(url, coreRules) {
  // Check protocol-based rules first (e.g. "file://", "chrome-extension://")
  const urlLower = url.toLowerCase();
  for (const rule of coreRules) {
    const pat = rule.pattern.toLowerCase();
    if (pat.endsWith('://') && urlLower.startsWith(pat)) {
      return {
        category: rule.category || null,
        tags: rule.tags || [],
        source: 'rule',
        reason: 'Matched rule: ' + rule.pattern,
      };
    }
  }

  const domain = ruleDomain(url);
  if (!domain) return null;
  let urlPath = '';
  try { urlPath = new URL(url).pathname.toLowerCase(); } catch {}

  let best = null;
  let bestLen = 0;
  for (const rule of coreRules) {
    const pat = rule.pattern.toLowerCase();
    if (pat.endsWith('://')) continue; // skip protocol rules already handled
    const slashIdx = pat.indexOf('/');

    if (slashIdx >= 0) {
      // Pattern has path prefix: e.g. "google.com/search"
      const patDomain = pat.slice(0, slashIdx);
      const patPath = pat.slice(slashIdx); // includes leading /
      const domainMatch = domain === patDomain || domain.endsWith('.' + patDomain);
      if (domainMatch && urlPath.startsWith(patPath)) {
        if (pat.length > bestLen) { best = rule; bestLen = pat.length; }
      }
    } else {
      // Domain-only pattern
      if (domain === pat || domain.endsWith('.' + pat)) {
        if (pat.length > bestLen) { best = rule; bestLen = pat.length; }
      }
    }
  }
  if (!best) return null;
  return {
    category: best.category || null,
    tags: best.tags || [],
    source: 'rule',
    reason: 'Matched rule: ' + best.pattern,
  };
}

function matchRules(url, coreRules, overrides) {
  const override = matchOverride(url, overrides);
  if (override && override.category) return override;
  const rule = matchCoreRule(url, coreRules);
  if (rule && rule.category) return rule;
  // Tags-only matches
  const tagsOnly = override || rule;
  if (tagsOnly && tagsOnly.tags && tagsOnly.tags.length) {
    return { category: null, tags: tagsOnly.tags, source: null, reason: null };
  }
  return null;
}

export {
  BUILTIN_CATEGORIES,
  BUILTIN_CATEGORY_COLORS,
  BUILTIN_CATEGORY_SCORES,
  DEFAULT_CORE_RULES,
  DEFAULT_CUSTOM_CATEGORIES,
  loadRules,
  saveRules,
  saveOverrides,
  saveCustomCategories,
  getCategories,
  getCategoryColor,
  getCategoryScore,
  getAllCategoryColors,
  ruleDomain,
  matchRules,
};
