// popup.js — SmartTabs popup (current window quick view)
import { findDuplicates } from './lib/tabs.js';

const tabListEl = document.getElementById('tab-list');
const statusEl = document.getElementById('status');
const btnManager = document.getElementById('btn-manager');
const btnAnalyze = document.getElementById('btn-analyze');
const btnClose = document.getElementById('btn-close-selected');
const btnSettings = document.getElementById('btn-settings');

let currentTabs = [];
let selectedIds = new Set();

let CATEGORY_COLORS = {
  'Research': '#1e66f5', 'Work': '#40a02b', 'Social Media': '#e64553',
  'Entertainment': '#fe640b', 'News': '#df8e1d', 'Shopping': '#8839ef',
  'Reference': '#179299', 'Other': '#6c7086',
};

// Load custom category colors from rules
sendMessage('get-rules').then(rules => {
  if (rules && rules.customCategories) {
    for (const c of rules.customCategories) {
      CATEGORY_COLORS[c.name] = c.color;
    }
  }
});

// --- Helpers ---
function sendMessage(command, data = {}) {
  return new Promise(resolve => chrome.runtime.sendMessage({ command, data }, resolve));
}

function showStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
  statusEl.classList.remove('hidden');
}

function hideStatus() {
  statusEl.classList.add('hidden');
}

function categoryClass(cat) {
  return 'cat-' + cat.toLowerCase().replace(/\s+/g, '-');
}

function scoreClass(score) {
  if (score >= 7) return 'high';
  if (score >= 4) return 'mid';
  return 'low';
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function extractDomain(url) {
  try { return new URL(url).hostname; } catch { return url; }
}

function formatDomainPath(url) {
  try {
    const u = new URL(url);
    let host = u.hostname.replace(/^www\./, '');
    let path = u.pathname === '/' ? '' : u.pathname;
    if (path.length > 30) path = path.slice(0, 27) + '...';
    return host + path;
  } catch { return url; }
}

// --- Close with slide animation ---
function closeTabWithAnim(tabId, card) {
  card.classList.add('closing');
  setTimeout(async () => {
    await sendMessage('close-tabs', { tabIds: [tabId] });
    currentTabs = currentTabs.filter(t => t.id !== tabId);
    selectedIds.delete(tabId);
    renderTabs(currentTabs);
  }, 300);
}

async function closeDoomTabs() {
  const doomIds = currentTabs.filter(t => t.doomScroll).map(t => t.id);
  if (!doomIds.length) return;
  // Animate all doom cards
  doomIds.forEach(id => {
    const card = tabListEl.querySelector(`[data-tab-id="${id}"]`);
    if (card) card.classList.add('closing');
  });
  setTimeout(async () => {
    await sendMessage('close-tabs', { tabIds: doomIds });
    currentTabs = currentTabs.filter(t => !t.doomScroll);
    doomIds.forEach(id => selectedIds.delete(id));
    renderTabs(currentTabs);
  }, 300);
}

// --- Render ---
function renderTabs(tabs) {
  tabListEl.innerHTML = '';
  const hasAnalysis = tabs.some(t => t.category);
  if (hasAnalysis) {
    renderAnalyzedGrid(tabs);
  } else {
    renderPlainList(tabs);
  }
}

function renderPlainList(tabs) {
  for (const tab of tabs) {
    tabListEl.appendChild(buildTabRow(tab));
  }
}

function renderAnalyzedGrid(tabs) {
  // Sort by score ascending (low to high)
  const sorted = [...tabs].sort((a, b) => (a.score || 0) - (b.score || 0));

  // Summary bar + stats
  renderSummary(sorted);

  // Close doom button
  const doomCount = sorted.filter(t => t.doomScroll).length;
  if (doomCount > 0) {
    const doomBtn = document.createElement('button');
    doomBtn.className = 'close-doom-btn';
    doomBtn.innerHTML = `&#9888; Close ${doomCount} Doom Scroll Tab${doomCount === 1 ? '' : 's'}`;
    doomBtn.addEventListener('click', closeDoomTabs);
    tabListEl.appendChild(doomBtn);
  }

  // Group by category
  const groups = {};
  for (const tab of sorted) {
    const cat = tab.category || 'Other';
    (groups[cat] = groups[cat] || []).push(tab);
  }

  for (const [cat, catTabs] of Object.entries(groups)) {
    const group = document.createElement('div');
    group.className = 'category-group';

    const heading = document.createElement('div');
    heading.className = 'category-heading';
    heading.innerHTML = `<span class="category-pill ${categoryClass(cat)}">${cat}</span> <span class="cat-count">${catTabs.length}</span>`;

    const closeGroupBtn = document.createElement('button');
    closeGroupBtn.className = 'close-group-btn';
    closeGroupBtn.title = `Close all ${cat} tabs`;
    closeGroupBtn.textContent = '✕ Close All';
    closeGroupBtn.addEventListener('click', async () => {
      const ids = catTabs.map(t => t.id).filter(id => id !== undefined);
      if (!ids.length) return;
      await chrome.tabs.remove(ids);
      selectedIds = new Set([...selectedIds].filter(id => !ids.includes(id)));
      loadTabs();
    });
    heading.appendChild(closeGroupBtn);
    group.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'analyzed-grid';

    for (const tab of catTabs) {
      grid.appendChild(buildTabCard(tab));
    }

    group.appendChild(grid);
    tabListEl.appendChild(group);
  }
}

function renderSummary(tabs) {
  const byCategory = {};
  let doomCount = 0;
  for (const t of tabs) {
    if (t.category) {
      byCategory[t.category] = (byCategory[t.category] || 0) + 1;
      if (t.doomScroll) doomCount++;
    }
  }
  if (!Object.keys(byCategory).length) return;

  // Summary bar
  const total = tabs.length;
  const bar = document.createElement('div');
  bar.className = 'summary-bar';
  for (const [cat, count] of Object.entries(byCategory)) {
    const seg = document.createElement('div');
    seg.className = 'summary-bar-seg';
    seg.style.width = (count / total * 100) + '%';
    seg.style.background = CATEGORY_COLORS[cat] || '#6c7086';
    bar.appendChild(seg);
  }
  tabListEl.appendChild(bar);

  // Stat boxes
  const box = document.createElement('div');
  box.className = 'summary-box';
  let html = '<h3>Summary</h3><div class="summary-stats">';
  html += `<div class="stat"><div class="stat-value">${total}</div><div class="stat-label">Total</div></div>`;
  if (doomCount > 0) html += `<div class="stat"><div class="stat-value" style="color:#e64553">${doomCount}</div><div class="stat-label">Doom</div></div>`;
  for (const [cat, count] of Object.entries(byCategory)) {
    html += `<div class="stat"><div class="stat-value">${count}</div><div class="stat-label">${cat}</div></div>`;
  }
  html += '</div>';
  box.innerHTML = html;
  tabListEl.appendChild(box);
}

function buildTabCard(tab) {
  const card = document.createElement('div');
  card.className = 'tab-card';
  card.dataset.tabId = tab.id;

  // Close button (always visible)
  const closeBtn = document.createElement('button');
  closeBtn.className = 'card-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.title = 'Close tab';
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTabWithAnim(tab.id, card);
  });
  card.appendChild(closeBtn);

  const top = document.createElement('div');
  top.className = 'card-top';

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selectedIds.has(tab.id);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selectedIds.add(tab.id);
    else selectedIds.delete(tab.id);
    btnClose.disabled = selectedIds.size === 0;
  });
  checkbox.addEventListener('click', e => e.stopPropagation());

  const favicon = document.createElement('img');
  favicon.className = 'tab-favicon';
  favicon.src = tab.favIconUrl || `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(tab.url)}&size=32`;
  favicon.onerror = () => { favicon.src = 'assets/icons/icon-16.png'; };

  top.appendChild(checkbox);
  top.appendChild(favicon);

  if (tab.doomScroll) {
    const doom = document.createElement('span');
    doom.className = 'doom-flag';
    doom.title = tab.reason;
    doom.textContent = '\u26A0';
    top.appendChild(doom);
  }

  const score = document.createElement('span');
  score.className = `score ${scoreClass(tab.score)}`;
  score.textContent = tab.score;
  top.appendChild(score);

  card.appendChild(top);

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = tab.title;
  card.appendChild(title);

  const urlEl = document.createElement('div');
  urlEl.className = 'card-url';
  urlEl.textContent = formatDomainPath(tab.url);
  card.appendChild(urlEl);

  if (tab.reason) {
    const reason = document.createElement('div');
    reason.className = 'card-reason';
    reason.textContent = tab.reason;
    card.appendChild(reason);
  }

  card.addEventListener('click', () => {
    chrome.tabs.update(tab.id, { active: true });
    chrome.windows.update(tab.windowId, { focused: true });
  });

  return card;
}

function buildTabRow(tab) {
  const row = document.createElement('div');
  row.className = 'tab-row' + (tab.active ? ' active' : '');

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selectedIds.has(tab.id);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selectedIds.add(tab.id);
    else selectedIds.delete(tab.id);
    btnClose.disabled = selectedIds.size === 0;
  });

  const favicon = document.createElement('img');
  favicon.className = 'tab-favicon';
  favicon.src = tab.favIconUrl || `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(tab.url)}&size=32`;
  favicon.onerror = () => { favicon.src = 'assets/icons/icon-16.png'; };

  const info = document.createElement('div');
  info.className = 'tab-info';
  info.innerHTML = `<div class="tab-title">${escapeHtml(tab.title)}</div><div class="tab-url">${escapeHtml(extractDomain(tab.url))}</div>`;
  info.addEventListener('click', () => {
    chrome.tabs.update(tab.id, { active: true });
    chrome.windows.update(tab.windowId, { focused: true });
  });

  row.appendChild(checkbox);
  row.appendChild(favicon);
  row.appendChild(info);

  return row;
}

// --- Actions ---
async function loadTabs() {
  const result = await sendMessage('get-current-window-tabs');
  currentTabs = result.tabs;

  // Try to rehydrate analysis from session cache
  const cached = await sendMessage('get-cached-analysis', { tabs: currentTabs });
  if (cached && cached.tabs) {
    const analysisMap = new Map(cached.tabs.map(t => [t.id, t]));
    currentTabs = currentTabs.map(tab => {
      const ai = analysisMap.get(tab.id);
      return ai ? { ...tab, ...ai } : tab;
    });
  }

  renderTabs(currentTabs);
}

async function analyzeTabs() {
  btnAnalyze.disabled = true;
  btnAnalyze.textContent = 'Analyzing...';
  showStatus(`Checking cache...`);

  const result = await sendMessage('analyze-tabs', { tabs: currentTabs });

  if (result.ok) {
    const analysisMap = new Map(result.tabs.map(t => [t.id, t]));
    currentTabs = currentTabs.map(tab => {
      const ai = analysisMap.get(tab.id);
      return ai ? { ...tab, ...ai } : tab;
    });
    
    const statsText = [];
    if (result.fromCache > 0) statsText.push(`${result.fromCache} from cache`);
    if (result.fromAI > 0) statsText.push(`${result.fromAI} analyzed by AI`);
    showStatus(statsText.length ? statsText.join(', ') : 'No results found.');
    
    renderTabs(currentTabs);
    setTimeout(hideStatus, 5000);
  } else {
    showStatus(result.error || 'Analysis failed', true);
  }

  btnAnalyze.disabled = false;
  btnAnalyze.textContent = 'Analyze';
}

// --- Listeners ---
chrome.runtime.onMessage.addListener((message) => {
  if (message.command === 'analysis-progress') {
    const { current, total, remaining } = message.data;
    showStatus(`Analyzing batch ${current} of ${total} (${remaining} tabs remaining)...`);
  }
});

async function closeSelected() {
  const tabIds = [...selectedIds];
  if (tabIds.length === 0) return;
  await sendMessage('close-tabs', { tabIds });
  selectedIds.clear();
  btnClose.disabled = true;
  await loadTabs();
}

// --- Close Duplicate Tabs ---
async function closeDuplicateTabs() {
  const allTabs = await chrome.tabs.query({});
  const dupes = findDuplicates(allTabs);
  if (dupes.size === 0) {
    showStatus('No duplicate tabs found');
    setTimeout(hideStatus, 3000);
    return;
  }
  const activeTabs = new Set(allTabs.filter(t => t.active).map(t => t.id));
  const toClose = [];
  for (const [, ids] of dupes) {
    const keep = ids.find(id => activeTabs.has(id)) || ids[0];
    for (const id of ids) {
      if (id !== keep) toClose.push(id);
    }
  }
  await chrome.tabs.remove(toClose);
  showStatus(`Closed ${toClose.length} duplicate tab${toClose.length === 1 ? '' : 's'}`);
  setTimeout(hideStatus, 3000);
  await loadTabs();
}

// --- Single-instance extension page helper ---
async function openSingletonPage(pagePath) {
  const extUrl = chrome.runtime.getURL(pagePath);
  const existing = await chrome.tabs.query({ url: extUrl });
  if (existing.length >= 1) {
    // Focus the first, close extras
    const keep = existing[0];
    if (existing.length > 1) {
      await chrome.tabs.remove(existing.slice(1).map(t => t.id));
    }
    await chrome.tabs.update(keep.id, { active: true });
    await chrome.windows.update(keep.windowId, { focused: true });
  } else {
    chrome.tabs.create({ url: pagePath });
  }
  window.close();
}

// --- Init ---
btnManager.addEventListener('click', () => openSingletonPage('manager.html'));
document.getElementById('btn-youtube').addEventListener('click', () => openSingletonPage('youtube.html'));
btnAnalyze.addEventListener('click', analyzeTabs);
document.getElementById('btn-dupes').addEventListener('click', closeDuplicateTabs);
btnClose.addEventListener('click', closeSelected);
btnSettings.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
document.getElementById('btn-extensions').addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions' });
});

loadTabs();
