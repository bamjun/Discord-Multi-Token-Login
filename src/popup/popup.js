/**
 * Discord Multi-Token Login — Popup UI Logic
 */

const STORAGE_KEY = 'accounts';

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
        resolve(resp || { ok: false, error: '응답이 없습니다.' });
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
  return isolatedTabs.find((t) => t.accountId === accountId) || null;
}

async function fetchAndAttachProfile(account) {
  const res = await sendBg('FETCH_PROFILE', { token: account.token });
  if (res.ok && res.profile) {
    account.profile = res.profile;
    account.status = 'valid';
    if (!account.label || account.label === '이름 없음') {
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
    noMatch.innerHTML = '<p class="empty-sub">검색 결과가 없습니다.</p>';
    elAccountList.appendChild(noMatch);
    return;
  }

  for (const acc of filtered) {
    const card = document.createElement('div');
    card.className = 'account-card';

    const isoTab = getIsolatedTabForAccount(acc.id);
    const displayLabel = acc.label || acc.profile?.globalName || '이름 없음';
    const handleText = acc.profile?.handle || (acc.status === 'invalid' ? '유효하지 않은 토큰' : '프로필 미확인');
    const initial = (displayLabel[0] || '?').toUpperCase();

    const statusClass = acc.status === 'valid' ? 'valid' : acc.status === 'invalid' ? 'invalid' : '';
    const statusTitle =
      acc.status === 'valid' ? '유효한 토큰' : acc.status === 'invalid' ? '만료/유효하지 않음' : '미확인';

    card.innerHTML = `
      <div class="card-top">
        <div class="avatar-wrap">
          ${
            acc.profile?.avatarUrl
              ? `<img class="avatar-img" src="${acc.profile.avatarUrl}" alt="" />`
              : `<div class="avatar-fallback">${escapeHtml(initial)}</div>`
          }
          <span class="status-dot ${statusClass}" title="${statusTitle}"></span>
        </div>
        <div class="card-info">
          <div class="card-title-row">
            <span class="card-label" title="${escapeHtml(displayLabel)}">${escapeHtml(displayLabel)}</span>
            ${isoTab ? `<button class="iso-pill" data-action="focus-iso" data-tooltip="이 계정으로 열려 있는 동시 로그인 격리 탭으로 바로 이동합니다.">격리 탭</button>` : ''}
          </div>
          <div class="card-sub">
            <span class="card-handle">${escapeHtml(handleText)}</span>
            <span>·</span>
            <span class="card-token-mask">${escapeHtml(maskToken(acc.token))}</span>
          </div>
        </div>
        <div class="card-mini-actions">
          <button class="icon-btn" data-action="copy" aria-label="토큰 복사" data-tooltip="이 계정의 원본 토큰을 클립보드에 복사합니다.">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
          </button>
          <button class="icon-btn" data-action="refresh" aria-label="프로필 새로고침" data-tooltip="Discord API로 유저명·아바타 및 토큰 유효성을 다시 확인합니다.">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="23 4 23 10 17 10"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          </button>
          <button class="icon-btn" data-action="edit" aria-label="별명 수정" data-tooltip="목록에 표시되는 이 계정의 별명을 수정합니다.">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9"/>
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
          </button>
          <button class="icon-btn danger" data-action="delete" aria-label="삭제" data-tooltip="이 계정을 저장 목록에서 삭제합니다.">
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
        <button class="btn btn-primary" data-action="switch" data-tooltip="현재 활성화된 Discord 탭을 이 계정으로 바로 전환합니다.">현재 탭 전환</button>
        <button class="btn btn-green" data-action="open-iso" data-tooltip="다른 탭의 로그인을 유지한 채, 새 격리 탭에서 이 계정으로 동시에 로그인합니다.">새 탭 동시 로그인</button>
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
          showToast(`"${displayLabel}" 계정으로 전환했습니다.`, 'success');
          await refreshIsolatedTabs();
          render();
        } else {
          showToast(res.error || '계정 전환에 실패했습니다.', 'error');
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
          showToast(`"${displayLabel}" 격리 탭을 열었습니다.`, 'success');
          await refreshIsolatedTabs();
          render();
        } else {
          showToast(res.error || '새 탭 로그인에 실패했습니다.', 'error');
        }
      } else if (action === 'focus-iso' && isoTab) {
        await sendBg('FOCUS_TAB', { tabId: isoTab.tabId });
      } else if (action === 'copy') {
        try {
          await navigator.clipboard.writeText(acc.token);
          showToast('토큰을 클립보드에 복사했습니다.', 'success');
        } catch {
          showToast('클립보드 복사에 실패했습니다.', 'error');
        }
      } else if (action === 'refresh') {
        showToast('프로필을 확인하는 중...', 'info', 1500);
        const res = await fetchAndAttachProfile(acc);
        render();
        if (res.ok) {
          showToast(`프로필 갱신 완료 (${res.profile.handle})`, 'success');
        } else {
          showToast(res.error || '프로필을 불러오지 못했습니다.', 'error');
        }
      } else if (action === 'edit') {
        const nextLabel = window.prompt('새 별명을 입력하세요:', acc.label || '');
        if (nextLabel !== null) {
          acc.label = nextLabel.trim() || acc.profile?.globalName || '이름 없음';
          await saveAccounts();
          render();
          showToast('별명을 수정했습니다.', 'success');
        }
      } else if (action === 'delete') {
        accounts = accounts.filter((item) => item.id !== acc.id);
        await saveAccounts();
        render();
        showToast(`"${displayLabel}" 계정을 삭제했습니다.`, 'info');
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
    showToast('토큰을 입력해 주세요.', 'error');
    return false;
  }

  const existing = accounts.find((a) => a.token === token);
  if (existing) {
    showToast(`이미 저장된 토큰입니다 (${existing.label}).`, 'error');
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
    showToast(`"${acc.label}" 추가 완료!`, 'success');
  } else {
    showToast(`토큰이 저장되었습니다 (${res.error || '프로필 확인 실패'})`, 'info');
  }
  return true;
}

// Event Listeners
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
    showToast('추가할 토큰을 입력해 주세요.', 'error');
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

  // Fetch profiles in parallel (capped cleanly)
  if (newAccounts.length > 0) {
    showToast(`${added}개 추가 중... 프로필 조회하고 있습니다.`, 'info');
    await Promise.all(newAccounts.map((acc) => fetchAndAttachProfile(acc)));
    render();
  }

  elInputBulkTokens.value = '';
  elBtnBulkAdd.disabled = false;
  elBtnCloseBulk.click();
  showToast(`일괄 추가 완료: ${added}개 추가${skipped > 0 ? `, ${skipped}개 중복/건너뜀` : ''}`, 'success');
});

elBtnExtract.addEventListener('click', async () => {
  elBtnExtract.disabled = true;
  const res = await sendBg('EXTRACT_CURRENT_TOKEN');
  elBtnExtract.disabled = false;

  if (!res.ok || !res.token) {
    showToast(res.error || '토큰을 추출하지 못했습니다.', 'error', 3200);
    return;
  }

  const existing = accounts.find((a) => a.token === res.token);
  if (existing) {
    showToast(`현재 탭 계정("${existing.label}")은 이미 목록에 있습니다.`, 'info');
    return;
  }

  await addSingleAccount(res.token, '');
});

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
    showToast('표시할 저장 계정이 없습니다.', 'info');
    return;
  }
  populateBackupTextarea();
  showToast(`현재 ${accounts.length}개 계정의 JSON을 표시했습니다.`, 'info');
});

elBtnCopyBackupJson.addEventListener('click', async () => {
  const text = elInputBackupJson.value.trim() || (accounts.length > 0 ? buildBackupJsonText() : '');
  if (!text) {
    showToast('복사할 JSON 내용이 없습니다.', 'error');
    return;
  }
  elInputBackupJson.value = text;
  try {
    await navigator.clipboard.writeText(text);
    showToast('JSON을 클립보드에 복사했습니다.', 'success');
  } catch {
    elInputBackupJson.select();
    showToast('자동 복사에 실패했습니다. 선택된 텍스트를 직접 복사해 주세요.', 'error');
  }
});

elBtnPasteBackupJson.addEventListener('click', async () => {
  try {
    const clipText = await navigator.clipboard.readText();
    if (!clipText.trim()) {
      showToast('클립보드가 비어 있습니다.', 'error');
      return;
    }
    elInputBackupJson.value = clipText;
    showToast('클립보드 내용을 붙여넣었습니다. [JSON 복원]을 눌러 적용하세요.', 'info');
  } catch {
    elInputBackupJson.focus();
    showToast('입력창에 직접 붙여넣기(Ctrl+V / Cmd+V) 해 주세요.', 'info');
  }
});

elBtnRestoreJson.addEventListener('click', async () => {
  const text = elInputBackupJson.value.trim();
  if (!text) {
    showToast('복원할 JSON 텍스트를 입력하거나 붙여넣어 주세요.', 'error');
    return;
  }

  elBtnRestoreJson.disabled = true;
  try {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.accounts) ? parsed.accounts : null;
    if (!list) {
      throw new Error('올바른 백업 JSON 형식이 아닙니다.');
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
    populateBackupTextarea();
    showToast(`복원 완료: ${added}개 추가${skipped > 0 ? `, ${skipped}개 중복` : ''}`, 'success');
  } catch (err) {
    showToast(err?.message || 'JSON 형식을 해석할 수 없습니다.', 'error');
  } finally {
    elBtnRestoreJson.disabled = false;
  }
});

elInputSearch.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  render();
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

// Keep open sidebar in sync when isolated tabs open/close or accounts change
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'session' && changes.isolatedTabs) {
    refreshIsolatedTabs().then(render);
  } else if (areaName === 'local' && changes[STORAGE_KEY]) {
    accounts = Array.isArray(changes[STORAGE_KEY].newValue) ? changes[STORAGE_KEY].newValue : [];
    render();
  }
});

// Initialize
(async () => {
  await Promise.all([loadAccounts(), refreshIsolatedTabs()]);
  render();
})();
