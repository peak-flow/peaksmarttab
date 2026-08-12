// settings.js — SmartTabs settings page with logs

const providerSelect = document.getElementById('provider');
const geminiSection = document.getElementById('gemini-section');
const lmSection = document.getElementById('lmstudio-section');
const geminiKey = document.getElementById('gemini-key');
const lmEndpoint = document.getElementById('lm-endpoint');
const lmModel = document.getElementById('lm-model');
const youtubeKey = document.getElementById('youtube-key');

function sendMessage(command, data = {}) {
  return new Promise(resolve => chrome.runtime.sendMessage({ command, data }, resolve));
}

// --- Back button ---
document.getElementById('back-btn').addEventListener('click', () => {
  if (history.length > 1) {
    history.back();
  } else {
    window.close();
  }
});

// --- Tab navigation ---
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`panel-${btn.dataset.tab}`).classList.add('active');

    if (btn.dataset.tab === 'logs') loadLogs();
    if (btn.dataset.tab === 'rules') loadRulesState();
  });
});

// --- Settings ---
function toggleSections() {
  const p = providerSelect.value;
  geminiSection.style.display = p === 'gemini' ? 'block' : 'none';
  lmSection.style.display = p === 'lmstudio' ? 'block' : 'none';
}
providerSelect.addEventListener('change', toggleSections);

async function loadSettings() {
  const s = await sendMessage('get-settings');
  providerSelect.value = s.provider || 'gemini';
  geminiKey.value = s.geminiApiKey || '';
  lmEndpoint.value = s.lmEndpoint || 'http://192.168.77.1:1234';
  lmModel.value = s.lmModel || '';
  youtubeKey.value = s.youtubeApiKey || '';
  toggleSections();
}

document.getElementById('save').addEventListener('click', async () => {
  const data = {
    provider: providerSelect.value,
    geminiApiKey: geminiKey.value.trim(),
    lmEndpoint: lmEndpoint.value.trim(),
    lmModel: lmModel.value,
    youtubeApiKey: youtubeKey.value.trim(),
  };
  await sendMessage('save-settings', data);
  const status = document.getElementById('save-status');
  status.textContent = 'Saved!';
  status.className = 'test-status ok';
  setTimeout(() => { status.textContent = ''; }, 2000);
});

document.getElementById('test-gemini').addEventListener('click', async () => {
  const status = document.getElementById('gemini-status');
  status.textContent = 'Testing...';
  status.className = 'test-status';
  await sendMessage('save-settings', { provider: 'gemini', geminiApiKey: geminiKey.value.trim() });
  const result = await sendMessage('test-provider');
  status.textContent = result.ok ? `Connected (${result.model})` : result.error;
  status.className = `test-status ${result.ok ? 'ok' : 'fail'}`;
});

document.getElementById('test-lm').addEventListener('click', async () => {
  const status = document.getElementById('lm-status');
  status.textContent = 'Testing...';
  status.className = 'test-status';
  await sendMessage('save-settings', { provider: 'lmstudio', lmEndpoint: lmEndpoint.value.trim(), lmModel: lmModel.value });
  const result = await sendMessage('test-provider');
  status.textContent = result.ok ? `Connected (${result.model})` : result.error;
  status.className = `test-status ${result.ok ? 'ok' : 'fail'}`;
});

document.getElementById('test-youtube').addEventListener('click', async () => {
  const status = document.getElementById('youtube-status');
  const key = youtubeKey.value.trim();
  if (!key) {
    status.textContent = 'Enter an API key first';
    status.className = 'test-status fail';
    return;
  }
  status.textContent = 'Testing...';
  status.className = 'test-status';
  try {
    // Test with a known video (Rick Astley - Never Gonna Give You Up)
    const resp = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=dQw4w9WgXcQ&key=${key}`);
    const data = await resp.json();
    if (data.error) {
      status.textContent = data.error.message || 'API error';
      status.className = 'test-status fail';
    } else if (data.items && data.items.length > 0) {
      status.textContent = `Connected (quota: 10,000 units/day)`;
      status.className = 'test-status ok';
    } else {
      status.textContent = 'Unexpected response';
      status.className = 'test-status fail';
    }
  } catch (e) {
    status.textContent = e.message;
    status.className = 'test-status fail';
  }
});

document.getElementById('fetch-models').addEventListener('click', async () => {
  await sendMessage('save-settings', { provider: 'lmstudio', lmEndpoint: lmEndpoint.value.trim() });
  const result = await sendMessage('test-provider');
  if (result.ok && result.models) {
    lmModel.innerHTML = '<option value="">Default</option>';
    for (const m of result.models) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      lmModel.appendChild(opt);
    }
  }
});

// --- Logs ---
function formatJson(obj) {
  try {
    return JSON.stringify(obj, null, 2);
  } catch {
    return String(obj);
  }
}

function formatTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) +
    '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function getTokenCount(entry) {
  // Gemini: response.usageMetadata.totalTokenCount
  const usage = entry.response?.usageMetadata;
  if (usage) return { prompt: usage.promptTokenCount || 0, completion: usage.candidatesTokenCount || 0, total: usage.totalTokenCount || 0 };
  // LM Studio / OpenAI-compatible: response.usage.total_tokens
  const u2 = entry.response?.usage;
  if (u2) return { prompt: u2.prompt_tokens || 0, completion: u2.completion_tokens || 0, total: u2.total_tokens || 0 };
  return null;
}

function renderLog(entry) {
  const isError = !!entry.error;
  const tokens = getTokenCount(entry);
  const div = document.createElement('div');
  div.className = `log-entry${isError ? ' error' : ''}`;

  div.innerHTML = `
    <div class="log-header">
      <span class="log-provider">${entry.provider}</span>
      <span class="log-time">${formatTime(entry.timestamp)}</span>
      ${tokens ? `<span class="log-tokens" title="Prompt: ${tokens.prompt} | Completion: ${tokens.completion}">${tokens.total} tok</span>` : ''}
      <span class="log-duration">${entry.durationMs}ms</span>
    </div>
    <div class="log-endpoint">${entry.endpoint}</div>
    ${isError ? `<div style="font-size:12px;color:#e64553;margin-bottom:6px;">${entry.error}</div>` : ''}
    <button class="log-toggle">Show details</button>
    <button class="log-copy">Copy JSON</button>
    <div class="log-body">
      <div class="log-section-label">Request</div>
      <pre class="log-json">${escapeHtml(formatJson(entry.request))}</pre>
      ${entry.response ? `<div class="log-section-label">Response</div><pre class="log-json">${escapeHtml(formatJson(entry.response))}</pre>` : ''}
    </div>
  `;

  div.querySelector('.log-toggle').addEventListener('click', (e) => {
    const body = div.querySelector('.log-body');
    const open = body.classList.toggle('open');
    e.target.textContent = open ? 'Hide details' : 'Show details';
  });

  div.querySelector('.log-copy').addEventListener('click', (e) => {
    const json = JSON.stringify({ request: entry.request, response: entry.response || null, error: entry.error || null }, null, 2);
    navigator.clipboard.writeText(json).then(() => {
      e.target.textContent = 'Copied!';
      e.target.classList.add('copied');
      setTimeout(() => { e.target.textContent = 'Copy JSON'; e.target.classList.remove('copied'); }, 2000);
    });
  });

  return div;
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function loadLogs() {
  const logs = await sendMessage('get-logs');
  const list = document.getElementById('logs-list');
  const count = document.getElementById('log-count');
  let totalTokens = 0;
  for (const entry of logs) {
    const t = getTokenCount(entry);
    if (t) totalTokens += t.total;
  }
  const tokenStr = totalTokens ? ` \u00b7 ${totalTokens.toLocaleString()} tokens` : '';
  count.textContent = `${logs.length} entr${logs.length === 1 ? 'y' : 'ies'}${tokenStr}`;

  list.innerHTML = '';
  if (!logs.length) {
    list.innerHTML = '<p class="empty-state">No API calls logged yet. Run an analysis to see logs here.</p>';
    return;
  }
  for (const entry of logs) {
    list.appendChild(renderLog(entry));
  }
}

document.getElementById('refresh-logs').addEventListener('click', loadLogs);

document.getElementById('clear-logs').addEventListener('click', async () => {
  await sendMessage('clear-logs');
  loadLogs();
});

// --- Rules ---
const BUILTIN_CATEGORIES = ['Research', 'Work', 'Social Media', 'Entertainment', 'News', 'Shopping', 'Reference', 'Other'];
const BUILTIN_CATEGORY_COLORS = {
  'Research': '#1e66f5', 'Work': '#40a02b', 'Social Media': '#e64553',
  'Entertainment': '#fe640b', 'News': '#df8e1d', 'Shopping': '#8839ef',
  'Reference': '#179299', 'Other': '#6c7086',
};
const BUILTIN_CATEGORY_SCORES = {
  'Research': 8, 'Work': 9, 'Social Media': 3, 'Entertainment': 3,
  'News': 5, 'Shopping': 4, 'Reference': 7, 'Other': 5,
};

let rulesState = { coreRules: [], overrides: {}, customCategories: [] };

function getAllCategories() {
  return [...BUILTIN_CATEGORIES, ...rulesState.customCategories.map(c => c.name)];
}
function getCatColor(name) {
  if (BUILTIN_CATEGORY_COLORS[name]) return BUILTIN_CATEGORY_COLORS[name];
  const c = rulesState.customCategories.find(x => x.name === name);
  return c ? c.color : '#6c7086';
}

async function loadRulesState() {
  rulesState = await sendMessage('get-rules');
  renderRulesTab();
}

function renderRulesTab() {
  renderCategoriesList();
  renderRulesList();
  renderOverridesList();
}

function renderCategoriesList() {
  const el = document.getElementById('categories-list');
  const builtins = BUILTIN_CATEGORIES.map(name => ({
    name, color: BUILTIN_CATEGORY_COLORS[name], score: BUILTIN_CATEGORY_SCORES[name], builtin: true
  }));
  const customs = rulesState.customCategories.map(c => ({ ...c, builtin: false }));
  const all = [...builtins, ...customs];

  el.innerHTML = all.map(cat => `
    <div class="category-item ${cat.builtin ? 'is-builtin' : ''}">
      <div>
        <span class="category-swatch" style="background:${escapeHtml(cat.color)}"></span>
        <span class="cat-name">${escapeHtml(cat.name)}</span>
        <span class="cat-meta"> score ${cat.score}${cat.builtin ? ' (built-in)' : ''}</span>
      </div>
      ${cat.builtin ? '' : `<div>
        <button class="btn-small cat-edit" data-name="${escapeHtml(cat.name)}">Edit</button>
        <button class="btn-small btn-danger cat-delete" data-name="${escapeHtml(cat.name)}">Delete</button>
      </div>`}
    </div>
  `).join('');

  el.querySelectorAll('.cat-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      rulesState.customCategories = rulesState.customCategories.filter(c => c.name !== btn.dataset.name);
      await sendMessage('save-custom-categories', { categories: rulesState.customCategories });
      renderRulesTab();
    });
  });
  el.querySelectorAll('.cat-edit').forEach(btn => {
    btn.addEventListener('click', () => {
      const cat = rulesState.customCategories.find(c => c.name === btn.dataset.name);
      if (cat) showCategoryEditor(cat);
    });
  });
}

function showCategoryEditor(existing) {
  const isEdit = Boolean(existing);
  const cat = existing || { name: '', color: '#7a8cff', score: 5 };
  const el = document.getElementById('category-editor');
  el.innerHTML = `
    <div class="rule-editor-form">
      <div class="editor-row">
        <div><label>Name</label><input type="text" id="cat-name" value="${escapeHtml(cat.name)}" placeholder="DevOps"></div>
        <div><label>Color</label><input type="color" id="cat-color" value="${cat.color}" style="height:30px;padding:1px;"></div>
        <div><label>Score (1-10)</label><input type="number" id="cat-score" value="${cat.score}" min="1" max="10"></div>
      </div>
      <div><button class="btn-small" id="cat-save">${isEdit ? 'Update' : 'Add'}</button> <button class="btn-small" id="cat-cancel">Cancel</button></div>
    </div>
  `;
  document.getElementById('cat-cancel').addEventListener('click', () => { el.innerHTML = ''; });
  document.getElementById('cat-save').addEventListener('click', async () => {
    const name = document.getElementById('cat-name').value.trim();
    if (!name) return;
    const color = document.getElementById('cat-color').value;
    const score = Math.max(1, Math.min(10, parseInt(document.getElementById('cat-score').value) || 5));

    if (BUILTIN_CATEGORIES.includes(name)) return;
    if (isEdit) {
      const idx = rulesState.customCategories.findIndex(c => c.name === existing.name);
      if (idx >= 0) rulesState.customCategories[idx] = { name, color, score };
    } else {
      if (rulesState.customCategories.some(c => c.name === name)) return;
      rulesState.customCategories.push({ name, color, score });
    }
    await sendMessage('save-custom-categories', { categories: rulesState.customCategories });
    el.innerHTML = '';
    renderRulesTab();
  });
}

function renderRulesList() {
  const el = document.getElementById('rules-list');
  if (!rulesState.coreRules.length) {
    el.innerHTML = '<p class="empty-state">No domain rules.</p>';
    return;
  }
  el.innerHTML = rulesState.coreRules.map(rule => `
    <div class="rule-item">
      <div>
        <span class="rule-pattern">${escapeHtml(rule.pattern)}</span>
        <span class="rule-category"> &rarr; ${rule.category ? escapeHtml(rule.category) : '<em>AI decides</em>'}</span>
        ${(rule.tags && rule.tags.length) ? rule.tags.map(t => `<span class="tag-pill">${escapeHtml(t)}</span>`).join(' ') : ''}
      </div>
      <div>
        <button class="btn-small rule-edit" data-id="${escapeHtml(rule.id)}">Edit</button>
        <button class="btn-small btn-danger rule-delete" data-id="${escapeHtml(rule.id)}">Delete</button>
      </div>
    </div>
  `).join('');

  el.querySelectorAll('.rule-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      rulesState.coreRules = rulesState.coreRules.filter(r => r.id !== btn.dataset.id);
      await sendMessage('save-core-rules', { rules: rulesState.coreRules });
      renderRulesTab();
    });
  });
  el.querySelectorAll('.rule-edit').forEach(btn => {
    btn.addEventListener('click', () => {
      const rule = rulesState.coreRules.find(r => r.id === btn.dataset.id);
      if (rule) showRuleEditor(rule);
    });
  });
}

function showRuleEditor(existing) {
  const isEdit = Boolean(existing);
  const rule = existing || { pattern: '', category: null, tags: [] };
  const el = document.getElementById('rule-editor');
  const cats = getAllCategories();
  const catOpts = ['', ...cats].map(c =>
    `<option value="${escapeHtml(c)}" ${(rule.category || '') === c ? 'selected' : ''}>${c || '-- AI decides --'}</option>`
  ).join('');

  el.innerHTML = `
    <div class="rule-editor-form">
      <div class="editor-row">
        <div><label>Domain pattern</label><input type="text" id="rule-pattern" value="${escapeHtml(rule.pattern)}" placeholder="example.com"></div>
        <div><label>Category</label><select id="rule-category">${catOpts}</select></div>
      </div>
      <div><label>Tags (comma-separated)</label><input type="text" id="rule-tags" value="${escapeHtml((rule.tags || []).join(', '))}" placeholder="repo, ticket"></div>
      <div><button class="btn-small" id="rule-save">${isEdit ? 'Update' : 'Add'}</button> <button class="btn-small" id="rule-cancel">Cancel</button></div>
    </div>
  `;
  document.getElementById('rule-cancel').addEventListener('click', () => { el.innerHTML = ''; });
  document.getElementById('rule-save').addEventListener('click', async () => {
    const pattern = document.getElementById('rule-pattern').value.trim().toLowerCase().replace(/^www\./, '');
    if (!pattern) return;
    const category = document.getElementById('rule-category').value || null;
    const tags = document.getElementById('rule-tags').value.split(',').map(t => t.trim()).filter(Boolean);

    if (isEdit) {
      const idx = rulesState.coreRules.findIndex(r => r.id === rule.id);
      if (idx >= 0) rulesState.coreRules[idx] = { ...rule, pattern, category, tags };
    } else {
      rulesState.coreRules.push({ id: 'r' + Date.now(), pattern, category, tags });
    }
    await sendMessage('save-core-rules', { rules: rulesState.coreRules });
    el.innerHTML = '';
    renderRulesTab();
  });
}

function renderOverridesList() {
  const el = document.getElementById('overrides-list');
  const entries = Object.entries(rulesState.overrides);
  if (!entries.length) {
    el.innerHTML = '<p class="empty-state">No user overrides yet.</p>';
    return;
  }
  el.innerHTML = entries.map(([url, data]) => `
    <div class="override-item">
      <div>
        <span class="rule-pattern" style="word-break:break-all;">${escapeHtml(url.length > 60 ? url.slice(0, 57) + '...' : url)}</span>
        <span class="override-category"> &rarr; ${data.category ? escapeHtml(data.category) : 'none'}</span>
        ${(data.tags && data.tags.length) ? data.tags.map(t => `<span class="tag-pill">${escapeHtml(t)}</span>`).join(' ') : ''}
      </div>
      <button class="btn-small btn-danger override-delete" data-url="${escapeHtml(url)}">Delete</button>
    </div>
  `).join('');

  el.querySelectorAll('.override-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      await sendMessage('remove-override', { url: btn.dataset.url });
      delete rulesState.overrides[btn.dataset.url];
      renderOverridesList();
    });
  });
}

document.getElementById('add-category-btn').addEventListener('click', () => showCategoryEditor(null));
document.getElementById('add-rule-btn').addEventListener('click', () => showRuleEditor(null));
document.getElementById('clear-overrides-btn').addEventListener('click', async () => {
  await sendMessage('save-overrides', { overrides: {} });
  rulesState.overrides = {};
  renderOverridesList();
});

// --- Cache ---
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function loadCacheStats() {
  const el = document.getElementById('cache-stats');
  try {
    const stats = await sendMessage('get-cache-stats');
    if (stats) {
      const aiLine = `AI: ${stats.ai.entries} entries (${formatBytes(stats.ai.bytes)})`;
      const ytLine = `YouTube: ${stats.yt.entries} videos (${formatBytes(stats.yt.bytes)})`;
      const total = stats.ai.bytes + stats.yt.bytes;
      el.textContent = `${aiLine}  ·  ${ytLine}  ·  Total: ${formatBytes(total)}`;
    } else {
      el.textContent = 'Cache stats unavailable';
    }
  } catch {
    el.textContent = 'Cache stats unavailable';
  }
}

document.getElementById('clear-cache').addEventListener('click', async () => {
  const status = document.getElementById('cache-status');
  status.textContent = 'Clearing...';
  status.className = 'test-status';

  const result = await sendMessage('clear-tab-cache');
  if (result && result.ok) {
    status.textContent = 'Cleared!';
    status.className = 'test-status ok';
    loadCacheStats();
  } else {
    status.textContent = 'Failed';
    status.className = 'test-status fail';
  }
  setTimeout(() => { status.textContent = ''; }, 2000);
});

document.getElementById('clear-yt-cache').addEventListener('click', async () => {
  const status = document.getElementById('yt-cache-status');
  status.textContent = 'Clearing...';
  status.className = 'test-status';

  const result = await sendMessage('clear-yt-cache');
  if (result && result.ok) {
    status.textContent = 'Cleared!';
    status.className = 'test-status ok';
    loadCacheStats();
  } else {
    status.textContent = 'Failed';
    status.className = 'test-status fail';
  }
  setTimeout(() => { status.textContent = ''; }, 2000);
});

loadSettings();
loadRulesState();
loadCacheStats();
