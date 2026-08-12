// manager.js — SmartTabs full manager

const windowsListEl = document.getElementById('windows-list');
const summaryEl = document.getElementById('summary');
const statusEl = document.getElementById('status');
const searchEl = document.getElementById('search');
const filterEl = document.getElementById('filter-category');
const btnAnalyze = document.getElementById('btn-analyze');
const btnClose = document.getElementById('btn-close-selected');
const btnSettings = document.getElementById('btn-settings');
const btnYoutube = document.getElementById('btn-youtube');

let allWindows = [];
let allTabs = [];
let selectedIds = new Set();
let analysisResults = null;
let localAnalysisMap = new Map(); // persists analysis across tab reloads
let managerTabId = null;

// Detect the manager's own tab ID so we never close ourselves
chrome.tabs.getCurrent(tab => { if (tab) managerTabId = tab.id; });

let CATEGORY_COLORS = {
  'Research': '#1e66f5', 'Work': '#40a02b', 'Social Media': '#e64553',
  'Entertainment': '#fe640b', 'News': '#df8e1d', 'Shopping': '#8839ef',
  'Reference': '#179299', 'Other': '#6c7086',
};

function sendMessage(command, data = {}) {
  return new Promise(resolve => chrome.runtime.sendMessage({ command, data }, resolve));
}

function showStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
  statusEl.classList.remove('hidden');
}
function hideStatus() { statusEl.classList.add('hidden'); }

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}
function extractDomain(url) {
  try { return new URL(url).hostname; } catch { return url; }
}
function formatDomainPath(url) {
  try {
    const u = new URL(url);
    let host = u.hostname.replace(/^www\./, '');
    let path = u.pathname === '/' ? '' : u.pathname;
    if (path.length > 35) path = path.slice(0, 32) + '...';
    return host + path;
  } catch { return url; }
}
function categoryClass(cat) { return 'cat-' + cat.toLowerCase().replace(/\s+/g, '-'); }
function scoreClass(s) { return s >= 7 ? 'high' : s >= 4 ? 'mid' : 'low'; }

// --- Find duplicates ---
function findDuplicates(tabs) {
  const map = {};
  for (const t of tabs) {
    if (!t.url || t.url.startsWith('chrome://') || t.url.startsWith('chrome-extension://')) continue;
    const key = t.url.split('#')[0];
    if (!map[key]) map[key] = [];
    map[key].push(t.id);
  }
  const dupes = new Set();
  for (const ids of Object.values(map)) {
    if (ids.length > 1) ids.forEach(id => dupes.add(id));
  }
  return dupes;
}

// --- Close with slide animation ---
function closeTabWithAnim(tabId) {
  const card = windowsListEl.querySelector(`[data-tab-id="${tabId}"]`);
  if (card) card.classList.add('closing');
  setTimeout(async () => {
    await sendMessage('close-tabs', { tabIds: [tabId] });
    // Remove from allWindows and local analysis map
    for (const win of allWindows) {
      win.tabs = win.tabs.filter(t => t.id !== tabId);
    }
    allTabs = allWindows.flatMap(w => w.tabs);
    selectedIds.delete(tabId);
    localAnalysisMap.delete(tabId);
    if (analysisResults) {
      const analyzed = allTabs.filter(t => t.category);
      analysisResults = analyzed.length ? buildLocalSummary(analyzed) : null;
    }
    render();
    if (analysisResults) renderSummary(analysisResults);
  }, 300);
}

let lastRenderedDoomIds = [];

async function closeDoomTabs() {
  const doomIds = [...lastRenderedDoomIds];
  if (!doomIds.length) return;
  doomIds.forEach(id => {
    const card = windowsListEl.querySelector(`[data-tab-id="${id}"]`);
    if (card) card.classList.add('closing');
  });
  setTimeout(async () => {
    await sendMessage('close-tabs', { tabIds: doomIds });
    const doomSet = new Set(doomIds);
    for (const win of allWindows) {
      win.tabs = win.tabs.filter(t => !doomSet.has(t.id));
    }
    allTabs = allWindows.flatMap(w => w.tabs);
    doomIds.forEach(id => { selectedIds.delete(id); localAnalysisMap.delete(id); });
    if (analysisResults) {
      const analyzed = allTabs.filter(t => t.category);
      analysisResults = analyzed.length ? buildLocalSummary(analyzed) : null;
    }
    render();
    if (analysisResults) renderSummary(analysisResults);
  }, 300);
}

// --- Render ---
function render() {
  const search = searchEl.value.toLowerCase();
  const catFilter = filterEl.value;
  const duplicateIds = findDuplicates(allTabs);

  windowsListEl.innerHTML = '';

  // Collect all filtered tabs across windows
  let filteredTabs = [];
  for (const win of allWindows) {
    let tabs = win.tabs;
    if (search) tabs = tabs.filter(t => t.title.toLowerCase().includes(search) || t.url.toLowerCase().includes(search));
    if (catFilter) tabs = tabs.filter(t => t.category === catFilter);
    filteredTabs.push(...tabs);
  }

  const hasAnalysis = filteredTabs.some(t => t.category);

  if (hasAnalysis) {
    renderAnalyzedGrid(filteredTabs, duplicateIds);
  } else {
    renderWindowGroups(search, catFilter, duplicateIds);
  }
}

function renderAnalyzedGrid(tabs, duplicateIds) {
  // Sort by score ascending (low to high)
  const sorted = [...tabs].sort((a, b) => (a.score || 0) - (b.score || 0));

  // Track doom tabs from the current filtered view
  const byCategory = {};
  let doomCount = 0;
  lastRenderedDoomIds = [];
  for (const t of sorted) {
    if (t.category) byCategory[t.category] = (byCategory[t.category] || 0) + 1;
    if (t.doomScroll) { doomCount++; lastRenderedDoomIds.push(t.id); }
  }
  const total = sorted.length;

  // Summary bar
  const barWrap = document.createElement('div');
  barWrap.className = 'summary-bar-wrap';
  const bar = document.createElement('div');
  bar.className = 'summary-bar';
  for (const [cat, count] of Object.entries(byCategory)) {
    const seg = document.createElement('div');
    seg.className = 'summary-bar-seg';
    seg.style.width = (count / total * 100) + '%';
    seg.style.background = CATEGORY_COLORS[cat] || '#6c7086';
    bar.appendChild(seg);
  }
  barWrap.appendChild(bar);
  windowsListEl.appendChild(barWrap);

  // Close doom button
  if (doomCount > 0) {
    const doomBtn = document.createElement('button');
    doomBtn.className = 'close-doom-btn';
    doomBtn.innerHTML = `&#9888; Close ${doomCount} Doom Scroll Tab${doomCount === 1 ? '' : 's'}`;
    doomBtn.addEventListener('click', closeDoomTabs);
    windowsListEl.appendChild(doomBtn);
  }

  // Group by category
  const groups = {};
  for (const tab of sorted) {
    const cat = tab.category || 'Other';
    (groups[cat] = groups[cat] || []).push(tab);
  }

  for (const [cat, catTabs] of Object.entries(groups)) {
    const section = document.createElement('div');
    section.className = 'category-group';

    const heading = document.createElement('div');
    heading.className = 'category-heading';
    heading.innerHTML = `<span class="category-pill ${categoryClass(cat)}">${cat}</span> <span class="cat-count">${catTabs.length} tab${catTabs.length === 1 ? '' : 's'}</span>`;

    const closeGroupBtn = document.createElement('button');
    closeGroupBtn.className = 'close-group-btn';
    closeGroupBtn.textContent = `Close ${catTabs.length}`;
    closeGroupBtn.title = `Close all ${cat} tabs`;
    closeGroupBtn.addEventListener('click', async () => {
      const ids = catTabs.map(t => t.id);
      await sendMessage('close-tabs', { tabIds: ids });
      const closedSet = new Set(ids);
      allWindows.forEach(win => {
        win.tabs = win.tabs.filter(t => !closedSet.has(t.id));
      });
      ids.forEach(id => { selectedIds.delete(id); localAnalysisMap.delete(id); });
      renderTabs();
    });
    heading.appendChild(closeGroupBtn);
    section.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'analyzed-grid';

    for (const tab of catTabs) {
      grid.appendChild(buildTabCard(tab, duplicateIds.has(tab.id)));
    }

    section.appendChild(grid);
    windowsListEl.appendChild(section);
  }
}

function buildTabCard(tab, isDuplicate) {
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
    closeTabWithAnim(tab.id);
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

  if (isDuplicate) {
    const badge = document.createElement('span');
    badge.className = 'duplicate-badge';
    badge.textContent = 'Dup';
    top.appendChild(badge);
  }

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

function renderWindowGroups(search, catFilter, duplicateIds) {
  for (const win of allWindows) {
    let tabs = win.tabs;
    if (search) tabs = tabs.filter(t => t.title.toLowerCase().includes(search) || t.url.toLowerCase().includes(search));
    if (catFilter) tabs = tabs.filter(t => t.category === catFilter);
    if (tabs.length === 0) continue;

    const group = document.createElement('div');
    group.className = 'window-group';

    const header = document.createElement('div');
    header.className = 'window-header';
    header.innerHTML = `
      <span class="arrow">\u25BC</span>
      <span class="window-label">${win.focused ? 'Current Window' : 'Window ' + win.id}</span>
      ${win.focused ? '<span class="focused-badge">Focused</span>' : ''}
      <span class="tab-count">(${tabs.length})</span>
    `;
    header.addEventListener('click', () => {
      const tabsEl = group.querySelector('.window-tabs');
      const arrow = header.querySelector('.arrow');
      tabsEl.classList.toggle('collapsed');
      arrow.classList.toggle('collapsed');
    });

    const tabsContainer = document.createElement('div');
    tabsContainer.className = 'window-tabs';

    for (const tab of tabs) {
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

      if (duplicateIds.has(tab.id)) {
        const badge = document.createElement('span');
        badge.className = 'duplicate-badge';
        badge.textContent = 'Duplicate';
        row.appendChild(badge);
      }

      const closeBtn = document.createElement('button');
      closeBtn.className = 'tab-row-close';
      closeBtn.textContent = '✕';
      closeBtn.title = 'Close tab';
      closeBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await chrome.tabs.remove(tab.id);
        selectedIds.delete(tab.id);
      });
      row.appendChild(closeBtn);

      tabsContainer.appendChild(row);
    }

    group.appendChild(header);
    group.appendChild(tabsContainer);
    windowsListEl.appendChild(group);
  }
}

function renderSummary(summary) {
  if (!summary) { summaryEl.classList.add('hidden'); return; }
  summaryEl.classList.remove('hidden');
  let html = `<div class="summary-item"><span class="count">${summary.total}</span><span class="label">Total Tabs</span></div>`;
  if (summary.doom_scroll_count > 0) {
    html += `<div class="summary-item"><span class="count" style="color:#e64553">${summary.doom_scroll_count}</span><span class="label">Doom Scrolling</span></div>`;
  }
  for (const [cat, count] of Object.entries(summary.by_category || {})) {
    html += `<div class="summary-item"><span class="count">${count}</span><span class="label">${cat}</span></div>`;
  }
  summaryEl.innerHTML = html;
}

// --- Actions ---
async function loadTabs() {
  const result = await sendMessage('get-tabs');
  allWindows = result.windows;
  // Filter out the manager tab itself so it can't be accidentally closed
  if (managerTabId) {
    for (const win of allWindows) {
      win.tabs = win.tabs.filter(t => t.id !== managerTabId);
    }
  }
  allTabs = allWindows.flatMap(w => w.tabs);

  // Re-apply analysis from local map (survives tab add/remove)
  if (localAnalysisMap.size > 0) {
    applyAnalysisMap(localAnalysisMap);
  } else {
    // First load: try session cache rehydration
    const cached = await sendMessage('get-cached-analysis', { tabs: allTabs });
    if (cached && cached.tabs) {
      const sessionMap = new Map(cached.tabs.map(t => [t.id, t]));
      applyAnalysisMap(sessionMap);
      // Populate local map for future reloads
      for (const [id, data] of sessionMap) localAnalysisMap.set(id, data);
      analysisResults = cached.summary || null;
    }
  }

  // Rebuild summary from current analyzed tabs if we have analysis
  if (localAnalysisMap.size > 0 && !analysisResults) {
    const analyzed = allTabs.filter(t => t.category);
    if (analyzed.length) {
      analysisResults = buildLocalSummary(analyzed);
    }
  }

  render();
  if (analysisResults) {
    // Recompute summary from live tab set
    const analyzed = allTabs.filter(t => t.category);
    if (analyzed.length) analysisResults = buildLocalSummary(analyzed);
    renderSummary(analysisResults);
  }
}

function applyAnalysisMap(map) {
  for (const win of allWindows) {
    win.tabs = win.tabs.map(tab => {
      const ai = map.get(tab.id);
      return ai ? { ...tab, ...ai } : tab;
    });
  }
  allTabs = allWindows.flatMap(w => w.tabs);
}

function buildLocalSummary(tabs) {
  const byCategory = {};
  let doomCount = 0;
  for (const t of tabs) {
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
    if (t.doomScroll) doomCount++;
  }
  return { total: tabs.length, by_category: byCategory, doom_scroll_count: doomCount, suggested_close: [] };
}

async function analyzeTabs() {
  btnAnalyze.disabled = true;
  btnAnalyze.textContent = 'Analyzing...';
  showStatus(`Checking cache...`);

  const result = await sendMessage('analyze-tabs', { tabs: allTabs });

  if (result.ok) {
    const analysisMap = new Map(result.tabs.map(t => [t.id, t]));
    // Persist to local map so analysis survives tab add/remove reloads
    localAnalysisMap = analysisMap;
    applyAnalysisMap(analysisMap);
    analysisResults = result.summary;
    
    const statsText = [];
    if (result.fromCache > 0) statsText.push(`${result.fromCache} from cache`);
    if (result.fromAI > 0) statsText.push(`${result.fromAI} analyzed by AI`);
    showStatus(statsText.length ? statsText.join(', ') : 'No results found.');
    
    render();
    renderSummary(result.summary);
    setTimeout(hideStatus, 5000);
  } else {
    showStatus(result.error || 'Analysis failed', true);
  }

  btnAnalyze.disabled = false;
  btnAnalyze.textContent = 'Analyze All Tabs';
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
  if (analysisResults) renderSummary(analysisResults);
}

// --- Real-time tab updates ---
chrome.tabs.onCreated.addListener(() => loadTabs());
chrome.tabs.onRemoved.addListener(() => loadTabs());
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.title || changeInfo.url || changeInfo.favIconUrl) loadTabs();
});
chrome.windows.onCreated.addListener(() => loadTabs());
chrome.windows.onRemoved.addListener(() => loadTabs());

// --- Events ---
searchEl.addEventListener('input', render);
filterEl.addEventListener('change', render);
btnAnalyze.addEventListener('click', analyzeTabs);
document.getElementById('btn-dupes').addEventListener('click', closeDuplicateTabs);
btnClose.addEventListener('click', closeSelected);
btnSettings.addEventListener('click', () => chrome.runtime.openOptionsPage());
btnYoutube.addEventListener('click', () => chrome.tabs.create({ url: 'youtube.html' }));

async function closeDuplicateTabs() {
  const queryTabs = await chrome.tabs.query({});
  // Group by URL (strip fragment), keep one per URL
  const urlMap = {};
  for (const t of queryTabs) {
    if (!t.url || t.url.startsWith('chrome://') || t.url.startsWith('chrome-extension://')) continue;
    const key = t.url.split('#')[0];
    if (!urlMap[key]) urlMap[key] = [];
    urlMap[key].push(t);
  }
  const activeTabs = new Set(queryTabs.filter(t => t.active).map(t => t.id));
  const toClose = [];
  for (const tabs of Object.values(urlMap)) {
    if (tabs.length <= 1) continue;
    const keep = tabs.find(t => activeTabs.has(t.id)) || tabs[0];
    for (const t of tabs) {
      if (t.id !== keep.id) toClose.push(t.id);
    }
  }
  if (toClose.length === 0) {
    showStatus('No duplicate tabs found');
    setTimeout(hideStatus, 3000);
    return;
  }
  await chrome.tabs.remove(toClose);
  showStatus(`Closed ${toClose.length} duplicate tab${toClose.length === 1 ? '' : 's'}`);
  setTimeout(hideStatus, 3000);
  await loadTabs();
}

// --- Init ---
// Load custom category colors from rules
sendMessage('get-rules').then(rules => {
  if (rules && rules.customCategories) {
    for (const c of rules.customCategories) {
      CATEGORY_COLORS[c.name] = c.color;
    }
  }
});
loadTabs();
