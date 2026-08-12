// youtube.js — SmartTabs YouTube tab manager

const contentEl = document.getElementById('content');
const statusEl = document.getElementById('status');
const tabCountEl = document.getElementById('tab-count');
const btnAnalyze = document.getElementById('btn-analyze');
const btnCloseAll = document.getElementById('btn-close-all');
const backBtn = document.getElementById('back-btn');

let ytTabs = [];
let topicGroups = null; // null = not analyzed yet

// --- Helpers ---

function sendMessage(command, data = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ command, data }, resolve);
  });
}

function showStatus(msg, type = 'loading') {
  statusEl.textContent = msg;
  statusEl.className = `status ${type}`;
}

function hideStatus() {
  statusEl.className = 'status hidden';
}

function faviconUrl(tab) {
  return tab.favIconUrl || `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(tab.url)}&size=32`;
}

function isYouTubeVideo(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (host !== 'youtube.com' && host !== 'm.youtube.com') return false;
    return u.pathname.startsWith('/watch') || u.pathname.startsWith('/shorts');
  } catch { return false; }
}

// --- Load YouTube tabs ---

async function loadYouTubeTabs() {
  const result = await sendMessage('get-tabs');
  const allTabs = [];
  for (const win of result.windows) {
    for (const tab of win.tabs) {
      if (isYouTubeVideo(tab.url)) {
        allTabs.push(tab);
      }
    }
  }
  ytTabs = allTabs;
  tabCountEl.textContent = `${ytTabs.length} tab${ytTabs.length !== 1 ? 's' : ''}`;
  btnCloseAll.style.display = ytTabs.length > 0 ? '' : 'none';

  // Check cache — rebuild topic groups from cached entries
  const cacheData = await chrome.storage.local.get('smarttabs_yt_cache');
  const ytCache = cacheData.smarttabs_yt_cache || {};
  const cachedGroups = new Map();
  let uncachedCount = 0;

  for (const tab of ytTabs) {
    const hit = ytCache[tab.url];
    if (hit) {
      const key = hit.topic.toLowerCase();
      if (!cachedGroups.has(key)) cachedGroups.set(key, { name: hit.topic, tabs: [] });
      cachedGroups.get(key).tabs.push({ id: tab.id, summary: hit.summary });
    } else {
      uncachedCount++;
    }
  }

  if (cachedGroups.size > 0) {
    topicGroups = [...cachedGroups.values()];
    // If some tabs are uncached, add them as "New" group
    if (uncachedCount > 0) {
      const uncachedTabs = ytTabs.filter(t => !ytCache[t.url]);
      topicGroups.push({ name: 'New (not yet analyzed)', tabs: uncachedTabs.map(t => ({ id: t.id, summary: '' })) });
    }
  }

  render();
}

// --- Render ---

function render() {
  contentEl.innerHTML = '';
  if (!ytTabs.length) {
    contentEl.innerHTML = '<p class="empty-state">No YouTube video tabs open.</p>';
    return;
  }

  if (topicGroups) {
    renderTopicGroups();
  } else {
    renderTabList();
  }
}

function renderTabList() {
  const list = document.createElement('div');
  list.className = 'yt-tab-list';

  for (const tab of ytTabs) {
    const row = document.createElement('div');
    row.className = 'yt-tab-row';
    row.addEventListener('click', () => chrome.tabs.update(tab.id, { active: true }).then(() => chrome.windows.update(tab.windowId, { focused: true })));

    const favicon = document.createElement('img');
    favicon.className = 'tab-favicon';
    favicon.src = faviconUrl(tab);
    favicon.onerror = () => { favicon.src = 'assets/icons/icon-16.png'; };

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.title || tab.url;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'tab-close';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Close tab';
    closeBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await chrome.tabs.remove(tab.id);
      ytTabs = ytTabs.filter(t => t.id !== tab.id);
      tabCountEl.textContent = `${ytTabs.length} tab${ytTabs.length !== 1 ? 's' : ''}`;
      btnCloseAll.style.display = ytTabs.length > 0 ? '' : 'none';
      render();
    });

    row.appendChild(favicon);
    row.appendChild(title);
    row.appendChild(closeBtn);
    list.appendChild(row);
  }

  contentEl.appendChild(list);
}

function renderTopicGroups() {
  for (const group of topicGroups) {
    // Filter to only tabs that still exist
    const activeTabs = group.tabs.filter(gt => ytTabs.some(yt => yt.id === gt.id));
    if (!activeTabs.length) continue;

    const groupEl = document.createElement('div');
    groupEl.className = 'topic-group';

    // Heading
    const heading = document.createElement('div');
    heading.className = 'topic-heading';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'topic-name';
    nameSpan.textContent = group.name;

    const countSpan = document.createElement('span');
    countSpan.className = 'topic-count';
    countSpan.textContent = activeTabs.length;

    const popOutBtn = document.createElement('button');
    popOutBtn.className = 'topic-btn pop-out';
    popOutBtn.textContent = 'Pop Out';
    popOutBtn.title = 'Move to new window';
    popOutBtn.addEventListener('click', () => popOutGroup(activeTabs));

    const closeAllBtn = document.createElement('button');
    closeAllBtn.className = 'topic-btn close-all';
    closeAllBtn.textContent = '✕ Close All';
    closeAllBtn.title = 'Close all tabs in this topic';
    closeAllBtn.addEventListener('click', () => closeGroup(activeTabs));

    heading.appendChild(nameSpan);
    heading.appendChild(countSpan);
    heading.appendChild(popOutBtn);
    heading.appendChild(closeAllBtn);
    groupEl.appendChild(heading);

    // Cards
    const grid = document.createElement('div');
    grid.className = 'topic-grid';

    for (const gt of activeTabs) {
      const tab = ytTabs.find(t => t.id === gt.id);
      if (!tab) continue;
      grid.appendChild(buildCard(tab, gt.summary));
    }

    groupEl.appendChild(grid);
    contentEl.appendChild(groupEl);
  }
}

function buildCard(tab, summary) {
  const card = document.createElement('div');
  card.className = 'yt-card';
  card.addEventListener('click', () => chrome.tabs.update(tab.id, { active: true }).then(() => chrome.windows.update(tab.windowId, { focused: true })));

  const top = document.createElement('div');
  top.className = 'card-top';

  const favicon = document.createElement('img');
  favicon.className = 'tab-favicon';
  favicon.src = faviconUrl(tab);
  favicon.onerror = () => { favicon.src = 'assets/icons/icon-16.png'; };
  top.appendChild(favicon);
  card.appendChild(top);

  const titleEl = document.createElement('div');
  titleEl.className = 'card-title';
  titleEl.textContent = tab.title || tab.url;
  card.appendChild(titleEl);

  if (summary) {
    const sumEl = document.createElement('div');
    sumEl.className = 'card-summary';
    sumEl.textContent = summary;
    card.appendChild(sumEl);
  }

  const closeBtn = document.createElement('button');
  closeBtn.className = 'card-close';
  closeBtn.textContent = '✕';
  closeBtn.title = 'Close tab';
  closeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    card.classList.add('closing');
    await chrome.tabs.remove(tab.id);
    ytTabs = ytTabs.filter(t => t.id !== tab.id);
    tabCountEl.textContent = `${ytTabs.length} tab${ytTabs.length !== 1 ? 's' : ''}`;
    btnCloseAll.style.display = ytTabs.length > 0 ? '' : 'none';
    setTimeout(() => render(), 300);
  });
  card.appendChild(closeBtn);

  return card;
}

// --- Actions ---

async function closeGroup(groupTabs) {
  const ids = groupTabs.map(gt => gt.id).filter(id => id !== undefined);
  if (!ids.length) return;
  await chrome.tabs.remove(ids);
  ytTabs = ytTabs.filter(t => !ids.includes(t.id));
  tabCountEl.textContent = `${ytTabs.length} tab${ytTabs.length !== 1 ? 's' : ''}`;
  btnCloseAll.style.display = ytTabs.length > 0 ? '' : 'none';
  render();
}

async function popOutGroup(groupTabs) {
  const ids = groupTabs.map(gt => gt.id).filter(id => id !== undefined);
  if (!ids.length) return;

  // Create new window with the first tab
  const newWin = await chrome.windows.create({ tabId: ids[0] });
  // Move remaining tabs to the new window
  if (ids.length > 1) {
    await chrome.tabs.move(ids.slice(1), { windowId: newWin.id, index: -1 });
  }

  // Remove these tabs from our list since they moved
  ytTabs = ytTabs.filter(t => !ids.includes(t.id));
  tabCountEl.textContent = `${ytTabs.length} tab${ytTabs.length !== 1 ? 's' : ''}`;
  btnCloseAll.style.display = ytTabs.length > 0 ? '' : 'none';
  render();
}

async function analyzeTopics() {
  if (!ytTabs.length) return;

  btnAnalyze.disabled = true;
  showStatus(`Analyzing ${ytTabs.length} YouTube tabs...`, 'loading');

  const tabData = ytTabs.map(t => ({ id: t.id, title: t.title, url: t.url }));

  const result = await sendMessage('analyze-youtube', { tabs: tabData });

  if (!result || !result.ok) {
    showStatus(result?.error || 'Analysis failed', 'error');
    btnAnalyze.disabled = false;
    return;
  }

  topicGroups = result.topics;
  const fromCache = result.fromCache || 0;
  const fromAI = result.fromAI || 0;
  showStatus(`Found ${topicGroups.length} topics (${fromCache} cached, ${fromAI} analyzed)`, 'success');
  setTimeout(hideStatus, 3000);
  btnAnalyze.disabled = false;
  render();
}

// --- Events ---

backBtn.addEventListener('click', () => {
  chrome.tabs.update({ url: chrome.runtime.getURL('manager.html') });
});

btnAnalyze.addEventListener('click', analyzeTopics);

btnCloseAll.addEventListener('click', async () => {
  const ids = ytTabs.map(t => t.id);
  if (!ids.length) return;
  await chrome.tabs.remove(ids);
  ytTabs = [];
  topicGroups = null;
  tabCountEl.textContent = '0 tabs';
  btnCloseAll.style.display = 'none';
  render();
});

// Listen for progress updates
chrome.runtime.onMessage.addListener((message) => {
  if (message.command === 'youtube-progress') {
    const { current, total, remaining } = message.data;
    showStatus(`Analyzing batch ${current}/${total} (${remaining} tabs remaining)...`, 'loading');
  }
});

// Listen for tab changes
chrome.tabs.onRemoved.addListener((tabId) => {
  if (ytTabs.some(t => t.id === tabId)) {
    ytTabs = ytTabs.filter(t => t.id !== tabId);
    tabCountEl.textContent = `${ytTabs.length} tab${ytTabs.length !== 1 ? 's' : ''}`;
    btnCloseAll.style.display = ytTabs.length > 0 ? '' : 'none';
    render();
  }
});

// Init
loadYouTubeTabs();
