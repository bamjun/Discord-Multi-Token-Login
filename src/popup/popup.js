/**
 * Discord Multi-Token Login — Popup UI Logic
 */

const STORAGE_KEY = 'accounts';
const LANG_STORAGE_KEY = 'language';

const { DEFAULT_LANG, SUPPORTED_LANGS, t } = window.DTL_I18N;

let currentLang = DEFAULT_LANG;
let accounts = [];
let isolatedTabs = [];
let searchQuery = '';
let toastTimer = null;

// DOM elements
const elAccountCount = document.getElementById('accountCount');
const elAccountList = document.getElementById('accountList');
const elEmptyState = document.getElementById('emptyState');
const elSearchWrap = document.getElementById('searchWrap');
const elInputSearch = document.getElementById('inputSearch');
const elLangSelect = document.getElementById('langSelect');

const elSingleAddSection = document.getElementById('singleAddSection');
const elBulkAddSection = document.getElementById('bulkAddSection');
const elBackupPanel = document.getElementById('backupPanel');

const elInputLabel = document.getElementById('inputLabel');
const elInputToken = document.getElementById('inputToken');
const elBtnToggleTokenVis = document.getElementById('btnToggleTokenVis');
const elBtnAddToken = document.getElementById('btnAddToken');

const elInputBulkTokens = document.getElementById('inputBulkTokens');
const elBtnBulkAdd = document.getElementById('btnBulkAdd');
const elBtnToggleBulk = document.getElementById('btnToggleBulk');
const elBtnCloseBulk = document.getElementById('btnCloseBulk');

const elBtnExtract = document.getElementById('btnExtract');
const elBtnToggleBackup = document.getElementById('btnToggleBackup');
const elBtnExportJson = document.getElementById('btnExportJson');
const elBtnImportJson = document.getElementById('btnImportJson');
const elFileImportInput = document.getElementById('fileImportInput');
const elToast = document.getElementById('toast');

function tr(key, vars) {
  return t(currentLang, key, vars);
}

function formatBgError(res, fallbackKey) {
  if (res?.errorCode) {
    return tr(res.errorCode, { status: res.status ?? '' });
  }
  return res?.error || tr(fallbackKey);
}

function applyTranslations() {
  document.documentElement.lang = currentLang;
  elLangSelect.value = currentLang;

  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = tr(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    el.title = tr(el.dataset.i18nTitle);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = tr(el.dataset.i18nPlaceholder);
  }
}

async function loadLanguage() {
  const data = await chrome.storage.local.get(LANG_STORAGE_KEY);
  const saved = data[LANG_STORAGE_KEY];
  currentLang = SUPPORTED_LANGS.includes(saved) ? saved : DEFAULT_LANG;
  applyTranslations();
}

async function saveLanguage(lang) {
  currentLang = SUPPORTED_LANGS.includes(lang) ? lang : DEFAULT_LANG;
  await chrome.storage.local.set({ [LANG_STORAGE_KEY]: currentLang });
  applyTranslations();
  render();
}

function showToast(message, type = 'info', durationMs = 2600) {
  elToast.textContent = message;
  elToast.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elToast.classList.add('hidden');
  }, durationMs);
}

function sendBg(type, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(resp || { ok: false, errorCode: 'errNoResponse' });
      }
    });
  });
}

function cleanToken(raw) {
  return String(raw || '').trim().replace(/^["']|["']$/g, '').trim();
}

function maskToken(token) {
  if (!token) return '';
  if (token.length <= 12) return '••••••';
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}

function generateId() {
  return `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function loadAccounts() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  accounts = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
}

async function saveAccounts() {
  await chrome.storage.local.set({ [STORAGE_KEY]: accounts });
}

async function refreshIsolatedTabs() {
  const res = await sendBg('GET_ISOLATED_TABS');
  isolatedTabs = res.ok && Array.isArray(res.tabs) ? res.tabs : [];
}

function getIsolatedTabForAccount(accountId) {
  return isolatedTabs.find((tab) => tab.accountId === accountId) || null;
}

async function fetchAndAttachProfile(account) {
  const res = await sendBg('FETCH_PROFILE', { token: account.token });
  if (res.ok && res.profile) {
    account.profile = res.profile;
    account.status = 'valid';
    if (!account.label) {
      account.label = res.profile.globalName || res.profile.username;
    }
  } else {
    account.status = res.status === 401 ? 'invalid' : 'unknown';
  }
  account.updatedAt = Date.now();
  await saveAccounts();
  return res;
}

function render() {
  elAccountCount.textContent = String(accounts.length);
  elSearchWrap.classList.toggle('hidden', accounts.length < 3);

  const q = searchQuery.trim().toLowerCase();
  const filtered = q
    ? accounts.filter((a) => {
        const label = (a.label || '').toLowerCase();
        const handle = (a.profile?.handle || '').toLowerCase();
        const globalName = (a.profile?.globalName || '').toLowerCase();
        return label.includes(q) || handle.includes(q) || globalName.includes(q);
      })
    : accounts;

  elAccountList.innerHTML = '';

  if (accounts.length === 0) {
    elEmptyState.classList.remove('hidden');
    return;
  }
  elEmptyState.classList.add('hidden');

  if (filtered.length === 0) {
    const noMatch = document.createElement('div');
    noMatch.className = 'empty-state';
    noMatch.innerHTML = `<p class="empty-sub">${escapeHtml(tr('noSearchResults'))}</p>`;
    elAccountList.appendChild(noMatch);
    return;
  }

  for (const acc of filtered) {
    const card = document.createElement('div');
    card.className = 'account-card';

    const isoTab = getIsolatedTabForAccount(acc.id);
    const displayLabel = acc.label || acc.profile?.globalName || tr('unnamed');
    const handleText =
      acc.profile?.handle || (acc.status === 'invalid' ? tr('invalidTokenSub') : tr('unverifiedSub'));
    const initial = (displayLabel[0] || '?').toUpperCase();

    const statusClass = acc.status === 'valid' ? 'valid' : acc.status === 'invalid' ? 'invalid' : '';
    const statusTitle =
      acc.status === 'valid'
        ? tr('statusValid')
        : acc.status === 'invalid'
          ? tr('statusInvalid')
          : tr('statusUnknown');

    card.innerHTML = `
      <div class="card-top">
        <div class="avatar-wrap">
          ${
            acc.profile?.avatarUrl
              ? `<img class="avatar-img" src="${acc.profile.avatarUrl}" alt="" />`
              : `<div class="avatar-fallback">${escapeHtml(initial)}</div>`
          }
          <span class="status-dot ${statusClass}" title="${escapeHtml(statusTitle)}"></span>
        </div>
        <div class="card-info">
          <div class="card-title-row">
            <span class="card-label" title="${escapeHtml(displayLabel)}">${escapeHtml(displayLabel)}</span>
            ${
              isoTab
                ? `<button class="iso-pill" data-action="focus-iso" title="${escapeHtml(tr('isoBadgeTitle'))}">${escapeHtml(tr('isoBadge'))}</button>`
                : ''
            }
          </div>
          <div class="card-sub">
            <span class="card-handle">${escapeHtml(handleText)}</span>
            <span>·</span>
            <span class="card-token-mask">${escapeHtml(maskToken(acc.token))}</span>
          </div>
        </div>
        <div class="card-mini-actions">
          <button class="icon-btn" data-action="copy" title="${escapeHtml(tr('copyTitle'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
          </button>
          <button class="icon-btn" data-action="refresh" title="${escapeHtml(tr('refreshTitle'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="23 4 23 10 17 10"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          </button>
          <button class="icon-btn" data-action="edit" title="${escapeHtml(tr('editTitle'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9"/>
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
          </button>
          <button class="icon-btn danger" data-action="delete" title="${escapeHtml(tr('deleteTitle'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              <path d="M10 11v6"/>
              <path d="M14 11v6"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="card-actions">
        <button class="btn btn-primary" data-action="switch">${escapeHtml(tr('switchBtn'))}</button>
        <button class="btn btn-green" data-action="open-iso">${escapeHtml(tr('openIsoBtn'))}</button>
      </div>
    `;

    card.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      if (action === 'switch') {
        btn.disabled = true;
        const res = await sendBg('SWITCH_CURRENT_TAB', {
          token: acc.token,
          accountId: acc.id,
          label: displayLabel,
        });
        btn.disabled = false;
        if (res.ok) {
          showToast(tr('toastSwitched', { label: displayLabel }), 'success');
          window.close();
        } else {
          showToast(formatBgError(res, 'toastSwitchFail'), 'error');
        }
      } else if (action === 'open-iso') {
        btn.disabled = true;
        const res = await sendBg('OPEN_ISOLATED_TAB', {
          token: acc.token,
          accountId: acc.id,
          label: displayLabel,
        });
        btn.disabled = false;
        if (res.ok) {
          showToast(tr('toastIsoOpened', { label: displayLabel }), 'success');
          window.close();
        } else {
          showToast(formatBgError(res, 'toastIsoFail'), 'error');
        }
      } else if (action === 'focus-iso' && isoTab) {
        await sendBg('FOCUS_TAB', { tabId: isoTab.tabId });
        window.close();
      } else if (action === 'copy') {
        try {
          await navigator.clipboard.writeText(acc.token);
          showToast(tr('toastCopied'), 'success');
        } catch {
          showToast(tr('toastCopyFail'), 'error');
        }
      } else if (action === 'refresh') {
        showToast(tr('toastCheckingProfile'), 'info', 1500);
        const res = await fetchAndAttachProfile(acc);
        render();
        if (res.ok) {
          showToast(tr('toastProfileUpdated', { handle: res.profile.handle }), 'success');
        } else {
          showToast(formatBgError(res, 'toastProfileFail'), 'error');
        }
      } else if (action === 'edit') {
        const nextLabel = window.prompt(tr('editPrompt'), acc.label || '');
        if (nextLabel !== null) {
          acc.label = nextLabel.trim() || acc.profile?.globalName || '';
          await saveAccounts();
          render();
          showToast(tr('toastLabelUpdated'), 'success');
        }
      } else if (action === 'delete') {
        accounts = accounts.filter((item) => item.id !== acc.id);
        await saveAccounts();
        render();
        showToast(tr('toastDeleted', { label: displayLabel }), 'info');
      }
    });

    elAccountList.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function addSingleAccount(rawToken, rawLabel = '') {
  const token = cleanToken(rawToken);
  if (!token) {
    showToast(tr('toastEnterToken'), 'error');
    return false;
  }

  const existing = accounts.find((a) => a.token === token);
  if (existing) {
    showToast(tr('toastDuplicateToken', { label: existing.label || tr('unnamed') }), 'error');
    return false;
  }

  const acc = {
    id: generateId(),
    label: rawLabel.trim(),
    token,
    profile: null,
    status: 'unknown',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  accounts.unshift(acc);
  await saveAccounts();
  render();

  const res = await fetchAndAttachProfile(acc);
  render();
  if (res.ok) {
    showToast(tr('toastAdded', { label: acc.label || tr('unnamed') }), 'success');
  } else {
    showToast(tr('toastSavedWithWarn', { reason: formatBgError(res, 'toastProfileFail') }), 'info');
  }
  return true;
}

// Event Listeners
elLangSelect.addEventListener('change', (e) => {
  saveLanguage(e.target.value);
});

elBtnToggleTokenVis.addEventListener('click', () => {
  const isPwd = elInputToken.type === 'password';
  elInputToken.type = isPwd ? 'text' : 'password';
});

elBtnAddToken.addEventListener('click', async () => {
  elBtnAddToken.disabled = true;
  const ok = await addSingleAccount(elInputToken.value, elInputLabel.value);
  elBtnAddToken.disabled = false;
  if (ok) {
    elInputToken.value = '';
    elInputLabel.value = '';
  }
});

elInputToken.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    elBtnAddToken.click();
  }
});

elBtnToggleBulk.addEventListener('click', () => {
  const showingBulk = !elBulkAddSection.classList.contains('hidden');
  elBulkAddSection.classList.toggle('hidden', showingBulk);
  elSingleAddSection.classList.toggle('hidden', !showingBulk);
  elBtnToggleBulk.classList.toggle('active', !showingBulk);
});

elBtnCloseBulk.addEventListener('click', () => {
  elBulkAddSection.classList.add('hidden');
  elSingleAddSection.classList.remove('hidden');
  elBtnToggleBulk.classList.remove('active');
});

elBtnBulkAdd.addEventListener('click', async () => {
  const lines = elInputBulkTokens.value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    showToast(tr('toastBulkEmpty'), 'error');
    return;
  }

  elBtnBulkAdd.disabled = true;
  let added = 0;
  let skipped = 0;
  const newAccounts = [];

  for (const line of lines) {
    let label = '';
    let token = line;
    const lastColonIdx = line.lastIndexOf(':');
    // Support both "label:token" and "email:password:token" formats
    if (lastColonIdx > 0) {
      const candidate = cleanToken(line.slice(lastColonIdx + 1));
      if (candidate.split('.').length >= 3) {
        token = candidate;
        const firstColonIdx = line.indexOf(':');
        label = line.slice(0, firstColonIdx).trim();
      }
    }
    token = cleanToken(token);
    if (!token || accounts.some((a) => a.token === token)) {
      skipped++;
      continue;
    }

    const acc = {
      id: generateId(),
      label,
      token,
      profile: null,
      status: 'unknown',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    accounts.unshift(acc);
    newAccounts.push(acc);
    added++;
  }

  await saveAccounts();
  render();

  if (newAccounts.length > 0) {
    showToast(tr('toastBulkFetching', { count: added }), 'info');
    await Promise.all(newAccounts.map((acc) => fetchAndAttachProfile(acc)));
    render();
  }

  elInputBulkTokens.value = '';
  elBtnBulkAdd.disabled = false;
  elBtnCloseBulk.click();
  showToast(
    skipped > 0
      ? tr('toastBulkDoneSkipped', { added, skipped })
      : tr('toastBulkDone', { added }),
    'success'
  );
});

elBtnExtract.addEventListener('click', async () => {
  elBtnExtract.disabled = true;
  const res = await sendBg('EXTRACT_CURRENT_TOKEN');
  elBtnExtract.disabled = false;

  if (!res.ok || !res.token) {
    showToast(formatBgError(res, 'toastExtractFail'), 'error', 3200);
    return;
  }

  const existing = accounts.find((a) => a.token === res.token);
  if (existing) {
    showToast(tr('toastAlreadyListed', { label: existing.label || tr('unnamed') }), 'info');
    return;
  }

  await addSingleAccount(res.token, '');
});

elBtnToggleBackup.addEventListener('click', () => {
  const isHidden = elBackupPanel.classList.contains('hidden');
  elBackupPanel.classList.toggle('hidden', !isHidden);
  elBtnToggleBackup.classList.toggle('active', isHidden);
});

elBtnExportJson.addEventListener('click', () => {
  if (accounts.length === 0) {
    showToast(tr('toastNothingToExport'), 'error');
    return;
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    version: 1,
    accounts: accounts.map(({ label, token, profile }) => ({
      label,
      token,
      profile: profile || null,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `discord-tokens-backup-${dateStr}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(tr('toastExported', { count: accounts.length }), 'success');
});

elBtnImportJson.addEventListener('click', () => {
  elFileImportInput.value = '';
  elFileImportInput.click();
});

elFileImportInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.accounts) ? parsed.accounts : null;
    if (!list) {
      throw new Error(tr('toastImportInvalid'));
    }

    let added = 0;
    let skipped = 0;
    const toRefresh = [];

    for (const item of list) {
      const token = cleanToken(typeof item === 'string' ? item : item?.token);
      if (!token || accounts.some((a) => a.token === token)) {
        skipped++;
        continue;
      }
      const acc = {
        id: generateId(),
        label: typeof item === 'object' && item?.label ? String(item.label).trim() : '',
        token,
        profile: typeof item === 'object' && item?.profile ? item.profile : null,
        status: 'unknown',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      accounts.push(acc);
      if (!acc.profile) toRefresh.push(acc);
      added++;
    }

    await saveAccounts();
    render();
    if (toRefresh.length > 0) {
      await Promise.all(toRefresh.map((acc) => fetchAndAttachProfile(acc)));
      render();
    }
    showToast(
      skipped > 0
        ? tr('toastImportDoneSkipped', { added, skipped })
        : tr('toastImportDone', { added }),
      'success'
    );
  } catch (err) {
    showToast(err?.message || tr('toastImportFail'), 'error');
  }
});

elInputSearch.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  render();
});

// Initialize
(async () => {
  await Promise.all([loadLanguage(), loadAccounts(), refreshIsolatedTabs()]);
  render();
})();
