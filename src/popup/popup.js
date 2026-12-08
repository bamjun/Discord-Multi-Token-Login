/**
 * Discord Multi-Token Login — Popup / Side Panel UI Logic
 */

const STORAGE_KEY = 'accounts';
const LANG_STORAGE_KEY = 'language';

const { DEFAULT_LANG, SUPPORTED_LANGS, t } = window.DTL_I18N;

let currentLang = DEFAULT_LANG;
let accounts = [];
let isolatedTabs = [];
let selectedIds = new Set();
let lastSelectedId = null;
let searchQuery = '';
let toastTimer = null;

// DOM elements
const elAccountCount = document.getElementById('accountCount');
const elAccountList = document.getElementById('accountList');
const elEmptyState = document.getElementById('emptyState');
const elSearchWrap = document.getElementById('searchWrap');
const elInputSearch = document.getElementById('inputSearch');
const elSelectionBar = document.getElementById('selectionBar');
const elSelectionBatchRow = document.getElementById('selectionBatchRow');
const elChkSelectAll = document.getElementById('chkSelectAll');
const elBtnClearSelection = document.getElementById('btnClearSelection');
const elBtnOpenSelected = document.getElementById('btnOpenSelected');
const elBtnBatchCopy = document.getElementById('btnBatchCopy');
const elBtnBatchRecheck = document.getElementById('btnBatchRecheck');
const elBtnBatchDelete = document.getElementById('btnBatchDelete');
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
const elBtnRefreshBackupJson = document.getElementById('btnRefreshBackupJson');
const elInputBackupJson = document.getElementById('inputBackupJson');
const elBtnCopyBackupJson = document.getElementById('btnCopyBackupJson');
const elBtnPasteBackupJson = document.getElementById('btnPasteBackupJson');
const elBtnRestoreJson = document.getElementById('btnRestoreJson');
const elToast = document.getElementById('toast');
const elHoverTooltip = document.getElementById('hoverTooltip');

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
  for (const el of document.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', tr(el.dataset.i18nAria));
  }
  for (const el of document.querySelectorAll('[data-i18n-tooltip]')) {
    el.setAttribute('data-tooltip', tr(el.dataset.i18nTooltip));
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

async function fetchAndAttachProfile(account, { save = true } = {}) {
  const accountId = account.id;
  const res = await sendBg('FETCH_PROFILE', { token: account.token });
  // Always look up the live entry in `accounts` in case storage.onChanged replaced array references
  const target = accounts.find((a) => a.id === accountId) || account;
  if (res.ok && res.profile) {
    target.profile = res.profile;
    target.status = 'valid';
    if (!target.label) {
      target.label = res.profile.globalName || res.profile.username;
    }
  } else {
    target.status = res.status === 401 ? 'invalid' : 'unknown';
  }
  target.updatedAt = Date.now();
  if (save) {
    await saveAccounts();
  }
  return res;
}

function getFilteredAccounts() {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return accounts;
  return accounts.filter((a) => {
    const label = (a.label || '').toLowerCase();
    const handle = (a.profile?.handle || '').toLowerCase();
    const globalName = (a.profile?.globalName || '').toLowerCase();
    return label.includes(q) || handle.includes(q) || globalName.includes(q);
  });
}

function pruneSelection() {
  const validIds = new Set(accounts.map((a) => a.id));
  for (const id of selectedIds) {
    if (!validIds.has(id)) selectedIds.delete(id);
  }
  if (lastSelectedId && !validIds.has(lastSelectedId)) {
    lastSelectedId = null;
  }
}

function updateSelectionBar(filtered) {
  elSelectionBar.classList.toggle('hidden', accounts.length === 0);
  if (accounts.length === 0) return;

  const visibleSelectedCount = filtered.filter((a) => selectedIds.has(a.id)).length;
  elChkSelectAll.checked = filtered.length > 0 && visibleSelectedCount === filtered.length;
  elChkSelectAll.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < filtered.length;

  const totalSelected = selectedIds.size;
  elBtnClearSelection.classList.toggle('hidden', totalSelected === 0);
  elSelectionBatchRow.classList.toggle('hidden', totalSelected === 0);
  elBtnOpenSelected.disabled = totalSelected === 0;
  elBtnOpenSelected.textContent =
    totalSelected > 0 ? tr('openSelectedBtn', { count: totalSelected }) : tr('openSelectedBtnIdle');
}

function render() {
  pruneSelection();
  elAccountCount.textContent = String(accounts.length);
  elSearchWrap.classList.toggle('hidden', accounts.length < 3);

  const filtered = getFilteredAccounts();
  updateSelectionBar(filtered);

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
    const isSelected = selectedIds.has(acc.id);
    const card = document.createElement('div');
    card.className = `account-card${isSelected ? ' selected' : ''}`;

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
        <input type="checkbox" class="checkbox card-checkbox" data-action="toggle-select" ${isSelected ? 'checked' : ''} aria-label="${escapeHtml(tr('selectCardAria'))}" />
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
                ? `<button class="iso-pill" data-action="focus-iso" data-tooltip="${escapeHtml(tr('isoBadgeTooltip'))}">${escapeHtml(tr('isoBadge'))}</button>`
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
          <button class="icon-btn" data-action="copy" aria-label="${escapeHtml(tr('copyAria'))}" data-tooltip="${escapeHtml(tr('copyTooltip'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
          </button>
          <button class="icon-btn" data-action="refresh" aria-label="${escapeHtml(tr('refreshAria'))}" data-tooltip="${escapeHtml(tr('refreshTooltip'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="23 4 23 10 17 10"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          </button>
          <button class="icon-btn" data-action="edit" aria-label="${escapeHtml(tr('editAria'))}" data-tooltip="${escapeHtml(tr('editTooltip'))}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9"/>
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
          </button>
          <button class="icon-btn danger" data-action="delete" aria-label="${escapeHtml(tr('deleteAria'))}" data-tooltip="${escapeHtml(tr('deleteTooltip'))}">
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
        <button class="btn btn-primary" data-action="switch" data-tooltip="${escapeHtml(tr('switchTooltip'))}">${escapeHtml(tr('switchBtn'))}</button>
        <button class="btn btn-green" data-action="open-iso" data-tooltip="${escapeHtml(tr('openIsoTooltip'))}">${escapeHtml(tr('openIsoBtn'))}</button>
      </div>
    `;

    card.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      if (action === 'toggle-select') {
        const checked = btn.checked;
        if (e.shiftKey && lastSelectedId) {
          const startIdx = filtered.findIndex((item) => item.id === lastSelectedId);
          const endIdx = filtered.findIndex((item) => item.id === acc.id);
          if (startIdx !== -1 && endIdx !== -1) {
            const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
            for (let idx = from; idx <= to; idx++) {
              if (checked) {
                selectedIds.add(filtered[idx].id);
              } else {
                selectedIds.delete(filtered[idx].id);
              }
            }
          }
        } else if (checked) {
          selectedIds.add(acc.id);
        } else {
          selectedIds.delete(acc.id);
        }
        lastSelectedId = acc.id;
        render();
        return;
      }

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
          await refreshIsolatedTabs();
          render();
          showToast(tr('toastIsoOpened', { label: displayLabel }), 'success');
        } else {
          showToast(formatBgError(res, 'toastIsoFail'), 'error');
        }
      } else if (action === 'focus-iso' && isoTab) {
        await sendBg('FOCUS_TAB', { tabId: isoTab.tabId });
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

function buildBackupJsonText() {
  const payload = {
    exportedAt: new Date().toISOString(),
    version: 1,
    accounts: accounts.map(({ label, token, profile }) => ({
      label,
      token,
      profile: profile || null,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

function populateBackupTextarea() {
  elInputBackupJson.value = accounts.length > 0 ? buildBackupJsonText() : '';
}

// Event Listeners
elLangSelect.addEventListener('change', (e) => {
  hideHoverTooltip();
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

function looksLikeToken(val) {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  return s.length >= 30 && !s.includes(' ') && !s.includes('@') && s.split('.').length >= 3;
}

function parseTokenLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    for (let i = parts.length - 1; i >= 0; i--) {
      const candidate = cleanToken(parts[i]);
      if (looksLikeToken(candidate)) {
        return {
          label: i > 0 ? parts[0].trim() : '',
          token: candidate,
        };
      }
    }
  }

  const single = cleanToken(trimmed);
  if (!single) return null;
  return { label: '', token: single };
}

function parseRestoreInput(text) {
  const trimmed = String(text || '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.accounts) ? parsed.accounts : null;
    if (!list) {
      throw new Error(tr('toastRestoreInvalid'));
    }
    return list;
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  for (const line of lines) {
    const entry = parseTokenLine(line);
    if (entry && looksLikeToken(entry.token)) {
      items.push(entry);
    }
  }

  if (items.length === 0) {
    throw new Error(tr('toastRestoreInvalid'));
  }
  return items;
}

async function fetchProfilesInChunks(list, chunkSize = 5) {
  for (let i = 0; i < list.length; i += chunkSize) {
    const chunk = list.slice(i, i + chunkSize);
    await Promise.all(chunk.map((acc) => fetchAndAttachProfile(acc, { save: false })));
    await saveAccounts();
    render();
  }
}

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
    const parsedLine = parseTokenLine(line);
    const token = parsedLine?.token || '';
    const label = parsedLine?.label || '';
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
    await fetchProfilesInChunks(newAccounts, 5);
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
  if (isHidden) {
    populateBackupTextarea();
  }
});

elBtnRefreshBackupJson.addEventListener('click', () => {
  if (accounts.length === 0) {
    elInputBackupJson.value = '';
    showToast(tr('toastBackupEmptyList'), 'info');
    return;
  }
  populateBackupTextarea();
  showToast(tr('toastBackupRefreshed', { count: accounts.length }), 'info');
});

elBtnCopyBackupJson.addEventListener('click', async () => {
  const text = elInputBackupJson.value.trim() || (accounts.length > 0 ? buildBackupJsonText() : '');
  if (!text) {
    showToast(tr('toastBackupNothingToCopy'), 'error');
    return;
  }
  elInputBackupJson.value = text;
  try {
    await navigator.clipboard.writeText(text);
    showToast(tr('toastBackupCopied'), 'success');
  } catch {
    elInputBackupJson.select();
    showToast(tr('toastBackupCopyFail'), 'error');
  }
});

elBtnPasteBackupJson.addEventListener('click', async () => {
  try {
    const clipText = await navigator.clipboard.readText();
    if (!clipText.trim()) {
      showToast(tr('toastClipboardEmpty'), 'error');
      return;
    }
    elInputBackupJson.value = clipText;
    showToast(tr('toastClipboardPasted'), 'info');
  } catch {
    elInputBackupJson.focus();
    showToast(tr('toastClipboardManualPaste'), 'info');
  }
});

elBtnRestoreJson.addEventListener('click', async () => {
  const text = elInputBackupJson.value.trim();
  if (!text) {
    showToast(tr('toastRestoreEmpty'), 'error');
    return;
  }

  elBtnRestoreJson.disabled = true;
  try {
    const list = parseRestoreInput(text);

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
      showToast(tr('toastBulkFetching', { count: toRefresh.length }), 'info', 4000);
      await fetchProfilesInChunks(toRefresh, 5);
    }
    populateBackupTextarea();
    showToast(
      skipped > 0
        ? tr('toastRestoreDoneSkipped', { added, skipped })
        : tr('toastRestoreDone', { added }),
      'success'
    );
  } catch (err) {
    showToast(err?.message || tr('toastRestoreParseFail'), 'error');
  } finally {
    elBtnRestoreJson.disabled = false;
  }
});

elInputSearch.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  render();
});

elChkSelectAll.addEventListener('change', () => {
  const filtered = getFilteredAccounts();
  if (elChkSelectAll.checked) {
    for (const acc of filtered) {
      selectedIds.add(acc.id);
    }
  } else {
    for (const acc of filtered) {
      selectedIds.delete(acc.id);
    }
  }
  render();
});

elBtnClearSelection.addEventListener('click', () => {
  selectedIds.clear();
  lastSelectedId = null;
  render();
});

elBtnOpenSelected.addEventListener('click', async () => {
  const selectedAccounts = accounts.filter((a) => selectedIds.has(a.id));
  if (selectedAccounts.length === 0) return;

  if (selectedAccounts.length > 10) {
    const ok = window.confirm(tr('confirmBatchOpen', { count: selectedAccounts.length }));
    if (!ok) return;
  }

  hideHoverTooltip();
  elBtnOpenSelected.disabled = true;
  elChkSelectAll.disabled = true;
  showToast(tr('toastBatchOpening', { count: selectedAccounts.length }), 'info', 4000);

  const items = selectedAccounts.map((acc) => ({
    token: acc.token,
    accountId: acc.id,
    label: acc.label || acc.profile?.globalName || tr('unnamed'),
  }));

  const res = await sendBg('OPEN_ISOLATED_TABS_BATCH', { items });
  elChkSelectAll.disabled = false;

  if (res.ok) {
    selectedIds.clear();
    lastSelectedId = null;
    await refreshIsolatedTabs();
    render();
    if (res.failed > 0) {
      showToast(tr('toastBatchOpenedPartial', { opened: res.opened, failed: res.failed }), 'info', 3200);
    } else {
      showToast(tr('toastBatchOpened', { opened: res.opened }), 'success');
    }
  } else {
    render();
    showToast(formatBgError(res, 'toastBatchFail'), 'error');
  }
});

elBtnBatchCopy.addEventListener('click', async () => {
  const selectedAccounts = accounts.filter((a) => selectedIds.has(a.id));
  if (selectedAccounts.length === 0) return;

  const text = selectedAccounts.map((a) => a.token).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    showToast(tr('toastBatchCopied', { count: selectedAccounts.length }), 'success');
  } catch {
    showToast(tr('toastCopyFail'), 'error');
  }
});

elBtnBatchRecheck.addEventListener('click', async () => {
  const selectedAccounts = accounts.filter((a) => selectedIds.has(a.id));
  if (selectedAccounts.length === 0) return;

  hideHoverTooltip();
  elBtnBatchRecheck.disabled = true;
  elBtnBatchDelete.disabled = true;
  elBtnOpenSelected.disabled = true;
  showToast(tr('toastBatchRechecking', { count: selectedAccounts.length }), 'info', 4000);

  const CHUNK_SIZE = 5;
  let valid = 0;
  let invalid = 0;

  for (let i = 0; i < selectedAccounts.length; i += CHUNK_SIZE) {
    const chunk = selectedAccounts.slice(i, i + CHUNK_SIZE);
    const results = await Promise.all(chunk.map((acc) => fetchAndAttachProfile(acc, { save: false })));
    for (const res of results) {
      if (res.ok) valid++;
      else invalid++;
    }
    await saveAccounts();
    render();
  }

  elBtnBatchRecheck.disabled = false;
  elBtnBatchDelete.disabled = false;
  render();
  showToast(
    tr('toastBatchRecheckDone', { total: selectedAccounts.length, valid, invalid }),
    invalid === 0 ? 'success' : 'info',
    3500
  );
});

elBtnBatchDelete.addEventListener('click', async () => {
  const selectedAccounts = accounts.filter((a) => selectedIds.has(a.id));
  if (selectedAccounts.length === 0) return;

  const ok = window.confirm(tr('confirmBatchDelete', { count: selectedAccounts.length }));
  if (!ok) return;

  hideHoverTooltip();
  const count = selectedAccounts.length;
  accounts = accounts.filter((a) => !selectedIds.has(a.id));
  selectedIds.clear();
  lastSelectedId = null;
  await saveAccounts();
  render();
  showToast(tr('toastBatchDeleted', { count }), 'info');
});

// 1-second hover tooltip for all buttons with [data-tooltip]
const TOOLTIP_DELAY_MS = 1000;
let tooltipTimer = null;
let tooltipTarget = null;

function hideHoverTooltip() {
  clearTimeout(tooltipTimer);
  tooltipTimer = null;
  tooltipTarget = null;
  elHoverTooltip.classList.remove('visible');
  elHoverTooltip.classList.add('hidden');
}

function positionHoverTooltip(target) {
  const rect = target.getBoundingClientRect();
  const margin = 8;
  const gap = 7;

  elHoverTooltip.style.left = '0px';
  elHoverTooltip.style.top = '0px';
  elHoverTooltip.classList.remove('hidden');

  const tipRect = elHoverTooltip.getBoundingClientRect();
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));

  let top = rect.bottom + gap;
  if (top + tipRect.height + margin > window.innerHeight && rect.top - tipRect.height - gap >= margin) {
    top = rect.top - tipRect.height - gap;
  }

  elHoverTooltip.style.left = `${Math.round(left)}px`;
  elHoverTooltip.style.top = `${Math.round(top)}px`;
  requestAnimationFrame(() => {
    if (tooltipTarget === target) {
      elHoverTooltip.classList.add('visible');
    }
  });
}

document.addEventListener('mouseover', (e) => {
  const target = e.target.closest('[data-tooltip]');
  if (!target) return;
  if (target === tooltipTarget) return;

  hideHoverTooltip();
  const text = target.getAttribute('data-tooltip');
  if (!text) return;

  tooltipTarget = target;
  tooltipTimer = setTimeout(() => {
    if (tooltipTarget !== target || !target.isConnected) return;
    elHoverTooltip.textContent = text;
    positionHoverTooltip(target);
  }, TOOLTIP_DELAY_MS);
});

document.addEventListener('mouseout', (e) => {
  if (!tooltipTarget) return;
  const related = e.relatedTarget;
  if (related && tooltipTarget.contains(related)) return;
  hideHoverTooltip();
});

document.addEventListener('mousedown', hideHoverTooltip);
window.addEventListener('blur', hideHoverTooltip);
elAccountList.addEventListener('scroll', hideHoverTooltip, { passive: true });

// Keep open sidebar in sync when isolated tabs, accounts, or language change
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'session' && changes.isolatedTabs) {
    refreshIsolatedTabs().then(render);
  } else if (areaName === 'local' && changes[STORAGE_KEY]) {
    accounts = Array.isArray(changes[STORAGE_KEY].newValue) ? changes[STORAGE_KEY].newValue : [];
    render();
  } else if (areaName === 'local' && changes[LANG_STORAGE_KEY]) {
    const next = changes[LANG_STORAGE_KEY].newValue;
    if (SUPPORTED_LANGS.includes(next) && next !== currentLang) {
      currentLang = next;
      applyTranslations();
      render();
    }
  }
});

// Initialize
(async () => {
  await Promise.all([loadLanguage(), loadAccounts(), refreshIsolatedTabs()]);
  render();
})();
