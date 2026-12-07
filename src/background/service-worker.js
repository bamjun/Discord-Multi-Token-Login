/**
 * Discord Multi-Token Login — Background Service Worker (Manifest V3)
 */

const DISCORD_ORIGIN = 'https://discord.com';
const DISCORD_APP_URL = 'https://discord.com/app';
const DISCORD_LANDING_URL = 'https://discord.com/robots.txt';
const SESSION_TABS_KEY = 'isolatedTabs';
const SESSION_CAPTURED_KEY = 'capturedTabTokens';

const capturedTokensMem = new Map();

function looksLikeDiscordToken(val) {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  return s.length >= 40 && !s.includes(' ') && s.split('.').length >= 3;
}

async function saveCapturedTabToken(tabId, token) {
  const key = String(tabId);
  if (capturedTokensMem.get(key) === token) return;
  capturedTokensMem.set(key, token);
  try {
    const data = await chrome.storage.session.get(SESSION_CAPTURED_KEY);
    const map = data[SESSION_CAPTURED_KEY] || {};
    map[key] = token;
    await chrome.storage.session.set({ [SESSION_CAPTURED_KEY]: map });
  } catch {
    // ignore session storage errors
  }
}

async function getCapturedTabToken(tabId) {
  const key = String(tabId);
  if (capturedTokensMem.has(key)) {
    return capturedTokensMem.get(key);
  }
  try {
    const data = await chrome.storage.session.get(SESSION_CAPTURED_KEY);
    const map = data[SESSION_CAPTURED_KEY] || {};
    if (map[key]) {
      capturedTokensMem.set(key, map[key]);
      return map[key];
    }
  } catch {
    // ignore
  }
  return null;
}

async function clearCapturedTabToken(tabId) {
  const key = String(tabId);
  capturedTokensMem.delete(key);
  try {
    const data = await chrome.storage.session.get(SESSION_CAPTURED_KEY);
    const map = data[SESSION_CAPTURED_KEY] || {};
    if (map[key]) {
      delete map[key];
      await chrome.storage.session.set({ [SESSION_CAPTURED_KEY]: map });
    }
  } catch {
    // ignore
  }
}

// Passively observe Discord API Authorization headers at the browser network layer.
// Works even when Discord clears localStorage.token or obfuscates Webpack modules.
if (chrome.webRequest?.onBeforeSendHeaders) {
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.tabId < 0 || !Array.isArray(details.requestHeaders)) return;
      const auth = details.requestHeaders.find(
        (h) => h && typeof h.name === 'string' && h.name.toLowerCase() === 'authorization'
      );
      if (auth && looksLikeDiscordToken(auth.value)) {
        saveCapturedTabToken(details.tabId, auth.value.trim());
      }
    },
    { urls: ['https://discord.com/api/*'] },
    ['requestHeaders', 'extraHeaders']
  );
}

function enableSidePanelOnActionClick() {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

enableSidePanelOnActionClick();
chrome.runtime.onInstalled.addListener(enableSidePanelOnActionClick);
chrome.runtime.onStartup.addListener(enableSidePanelOnActionClick);

async function getIsolatedTabsMap() {
  const data = await chrome.storage.session.get(SESSION_TABS_KEY);
  return data[SESSION_TABS_KEY] || {};
}

async function setIsolatedTabsMap(map) {
  await chrome.storage.session.set({ [SESSION_TABS_KEY]: map });
}

async function registerIsolatedTab(tabId, accountId, label) {
  const map = await getIsolatedTabsMap();
  map[String(tabId)] = {
    tabId,
    accountId: accountId || null,
    label: label || '',
    openedAt: Date.now(),
  };
  await setIsolatedTabsMap(map);
  try {
    await chrome.action.setBadgeText({ tabId, text: 'ISO' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#5865F2' });
  } catch {
    // Tab may have closed before badge was applied
  }
}

async function unregisterIsolatedTab(tabId) {
  const map = await getIsolatedTabsMap();
  if (map[String(tabId)]) {
    delete map[String(tabId)];
    await setIsolatedTabsMap(map);
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  unregisterIsolatedTab(tabId);
  clearCapturedTabToken(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !changeInfo.url.startsWith(DISCORD_ORIGIN)) {
    unregisterIsolatedTab(tabId);
    clearCapturedTabToken(tabId);
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
});

/**
 * Wait until a tab finishes loading (with timeout safety).
 */
function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
    };

    const onUpdated = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') {
        settled = true;
        cleanup();
        resolve();
      }
    };

    const onRemoved = (removedId) => {
      if (removedId === tabId && !settled) {
        settled = true;
        cleanup();
        const err = new Error('Tab closed before finishing load.');
        err.code = 'errTabClosed';
        reject(err);
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        const err = new Error('Timed out waiting for Discord to load.');
        err.code = 'errTabTimeout';
        reject(err);
      }
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    // Check if it already finished before listener attached
    chrome.tabs.get(tabId).then((tab) => {
      if (!settled && tab.status === 'complete' && tab.url && tab.url.startsWith(DISCORD_ORIGIN)) {
        settled = true;
        cleanup();
        resolve();
      }
    }).catch(() => {});
  });
}

/**
 * Open a brand new isolated tab logged in with the given token.
 */
async function openIsolatedTab({ token, accountId, label, active = true, skipRegister = false }) {
  const tab = await chrome.tabs.create({ url: DISCORD_LANDING_URL, active });
  await waitForTabComplete(tab.id);

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    args: [token],
    func: (tok) => {
      // Clear any previous isolated keys in this tab's sessionStorage
      const toRemove = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && (k.startsWith('__dtl_kv_') || k === '__dtl_iso_token__')) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) {
        sessionStorage.removeItem(k);
      }
      sessionStorage.setItem('__dtl_iso_token__', tok);
      sessionStorage.setItem('__dtl_kv_token', JSON.stringify(tok));
      window.location.replace('https://discord.com/app');
    },
  });

  if (!skipRegister) {
    await registerIsolatedTab(tab.id, accountId, label);
  }
  return { ok: true, tabId: tab.id, accountId: accountId || null, label: label || '' };
}

/**
 * Open multiple isolated tabs in controlled batches so Chrome stays responsive
 * and sessionStorage registration never races.
 */
async function openIsolatedTabsBatch({ items }) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, errorCode: 'errEmptySelection', error: 'No accounts selected.' };
  }

  const BATCH_SIZE = 4;
  let opened = 0;
  let failed = 0;

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const chunk = items.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(
      chunk.map((item, idx) =>
        openIsolatedTab({
          token: item.token,
          accountId: item.accountId,
          label: item.label,
          active: i === 0 && idx === 0,
          skipRegister: true,
        })
      )
    );

    const map = await getIsolatedTabsMap();
    let changed = false;
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value?.ok) {
        opened++;
        const { tabId, accountId, label } = res.value;
        map[String(tabId)] = {
          tabId,
          accountId,
          label,
          openedAt: Date.now(),
        };
        changed = true;
        chrome.action.setBadgeText({ tabId, text: 'ISO' }).catch(() => {});
        chrome.action.setBadgeBackgroundColor({ tabId, color: '#5865F2' }).catch(() => {});
      } else {
        failed++;
      }
    }
    if (changed) {
      await setIsolatedTabsMap(map);
    }
  }

  return { ok: opened > 0, opened, failed };
}

/**
 * Switch the currently active tab to the given token.
 * - If the current tab is already an isolated Discord tab, it switches only that tab's isolated token.
 * - If it's a normal Discord tab, it writes to real localStorage via iframe and reloads.
 * - If it's not a Discord tab, it navigates the current tab to Discord and logs in.
 */
async function switchCurrentTab({ token, accountId, label }) {
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab || !activeTab.id) {
    const err = new Error('Could not find an active tab.');
    err.code = 'errNoActiveTab';
    throw err;
  }

  const isoMap = await getIsolatedTabsMap();
  const wasIsolated = Boolean(isoMap[String(activeTab.id)]);
  await clearCapturedTabToken(activeTab.id);

  // Navigate to a lightweight same-origin page first so running Discord JS is
  // completely unloaded and cannot overwrite localStorage.token on pagehide/unload.
  await chrome.tabs.update(activeTab.id, { url: DISCORD_LANDING_URL });
  await waitForTabComplete(activeTab.id);

  const results = await chrome.scripting.executeScript({
    target: { tabId: activeTab.id },
    world: 'MAIN',
    args: [token, wasIsolated],
    func: (tok, isIso) => {
      const hasIsoSession = isIso || Boolean(sessionStorage.getItem('__dtl_iso_token__'));
      if (hasIsoSession) {
        const toRemove = [];
        for (let i = 0; i < sessionStorage.length; i++) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith('__dtl_kv_')) {
            toRemove.push(k);
          }
        }
        for (const k of toRemove) {
          sessionStorage.removeItem(k);
        }
        sessionStorage.setItem('__dtl_iso_token__', tok);
        sessionStorage.setItem('__dtl_kv_token', JSON.stringify(tok));
        window.location.replace('https://discord.com/app');
        return { mode: 'isolated' };
      }

      // Normal tab: write cleanly to real localStorage and clear stale account cache
      localStorage.setItem('token', JSON.stringify(tok));
      localStorage.removeItem('tokens');
      localStorage.removeItem('user_id_cache');
      localStorage.removeItem('MultiAccountStore');
      window.location.replace('https://discord.com/app');
      return { mode: 'normal' };
    },
  });

  const mode = results?.[0]?.result?.mode || 'normal';
  if (mode === 'isolated') {
    await registerIsolatedTab(activeTab.id, accountId, label);
  }
  return { ok: true, tabId: activeTab.id, mode };
}

/**
 * Extract the token from the currently active Discord tab.
 */
async function extractCurrentToken() {
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab || !activeTab.id || !activeTab.url || !activeTab.url.startsWith(DISCORD_ORIGIN)) {
    const err = new Error('Active tab is not discord.com.');
    err.code = 'errNotDiscordTab';
    throw err;
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: activeTab.id },
    world: 'MAIN',
    func: () => {
      const clean = (val) => {
        if (!val || typeof val !== 'string') return null;
        let s = val.trim();
        try {
          const parsed = JSON.parse(s);
          if (typeof parsed === 'string') s = parsed.trim();
        } catch {
          s = s.replace(/^["']|["']$/g, '').trim();
        }
        return s.split('.').length >= 3 ? s : null;
      };

      // 1. Isolated tab sessionStorage
      const isoToken = clean(sessionStorage.getItem('__dtl_iso_token__'));
      if (isoToken) {
        return { token: isoToken, isIsolated: true };
      }

      // 2. Passively captured token from document_start / Authorization header
      const captured = clean(window[Symbol.for('__dtl_captured_token__')]);
      if (captured) {
        return { token: captured, isIsolated: false };
      }

      // 3. Discord in-memory Webpack TokenManager (numeric chunk ID — Symbol() throws in Webpack 5)
      if (Array.isArray(window.webpackChunkdiscord_app)) {
        try {
          let memToken = null;
          const chunkId = Math.floor(Math.random() * 1e9);
          window.webpackChunkdiscord_app.push([
            [chunkId],
            {},
            (req) => {
              if (!req || !req.c) return;
              const checkObj = (obj) => {
                if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return null;
                if (typeof obj.getToken === 'function') {
                  try {
                    return clean(obj.getToken());
                  } catch {
                    return null;
                  }
                }
                return null;
              };
              for (const mod of Object.values(req.c)) {
                const exp = mod && mod.exports;
                if (!exp || (typeof exp !== 'object' && typeof exp !== 'function')) continue;
                const direct = checkObj(exp);
                if (direct) {
                  memToken = direct;
                  return;
                }
                let keys = [];
                try {
                  keys = Object.getOwnPropertyNames(exp);
                } catch {
                  continue;
                }
                for (const key of keys) {
                  if (key === 'prototype' || key === 'constructor' || key === '__esModule') continue;
                  let val;
                  try {
                    val = exp[key];
                  } catch {
                    continue;
                  }
                  const found = checkObj(val);
                  if (found) {
                    memToken = found;
                    return;
                  }
                }
              }
            },
          ]);
          window.webpackChunkdiscord_app.pop();
          if (memToken) {
            return { token: memToken, isIsolated: false };
          }
        } catch {
          // fall through to localStorage fallback
        }
      }

      // 3 & 4. iframe localStorage fallback ('token' and 'tokens' map)
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      (document.body || document.documentElement).appendChild(iframe);
      let rawToken = null;
      let rawTokens = null;
      let rawUserId = null;
      try {
        const ls = iframe.contentWindow.localStorage;
        rawToken = ls.getItem('token');
        rawTokens = ls.getItem('tokens');
        rawUserId = ls.getItem('user_id_cache');
      } finally {
        iframe.remove();
      }

      const direct = clean(rawToken);
      if (direct) {
        return { token: direct, isIsolated: false };
      }

      if (rawTokens) {
        try {
          const map = JSON.parse(rawTokens);
          if (map && typeof map === 'object') {
            let uid = null;
            if (rawUserId) {
              try {
                uid = JSON.parse(rawUserId);
              } catch {
                uid = rawUserId.replace(/^["']|["']$/g, '');
              }
            }
            if (uid && map[uid]) {
              const matched = clean(map[uid]);
              if (matched) return { token: matched, isIsolated: false };
            }
            for (const val of Object.values(map)) {
              const fallback = clean(val);
              if (fallback) return { token: fallback, isIsolated: false };
            }
          }
        } catch {
          // ignore malformed tokens JSON
        }
      }

      return { token: null, isIsolated: false };
    },
  });

  const extracted = results?.[0]?.result;
  if (extracted && extracted.token) {
    return { ok: true, token: extracted.token, isIsolated: extracted.isIsolated };
  }

  // 5. Fallback: network-level Authorization header observed via chrome.webRequest
  const webReqToken = await getCapturedTabToken(activeTab.id);
  if (webReqToken) {
    const isoMap = await getIsolatedTabsMap();
    return { ok: true, token: webReqToken, isIsolated: Boolean(isoMap[String(activeTab.id)]) };
  }

  const err = new Error('No logged-in token found in active Discord tab.');
  err.code = 'errNoTokenFound';
  throw err;
}

/**
 * Fetch Discord user profile using the token.
 */
async function fetchProfile(token) {
  const cleaned = (token || '').trim().replace(/^"|"$/g, '');
  if (!cleaned) {
    return { ok: false, status: 0, errorCode: 'errEmptyToken', error: 'Token is empty.' };
  }

  const resp = await fetch('https://discord.com/api/v9/users/@me', {
    method: 'GET',
    headers: {
      Authorization: cleaned,
    },
  });

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      errorCode: resp.status === 401 ? 'errInvalidToken' : 'errApiStatus',
      error: resp.status === 401 ? 'Invalid or expired token.' : `API error (${resp.status})`,
    };
  }

  const user = await resp.json();
  let avatarUrl;
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    avatarUrl = `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=64`;
  } else {
    let idx = 0;
    try {
      idx = user.discriminator && user.discriminator !== '0'
        ? Number(user.discriminator) % 5
        : Number((BigInt(user.id) >> 22n) % 6n);
    } catch {
      idx = 0;
    }
    avatarUrl = `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  }

  const handle = user.discriminator && user.discriminator !== '0'
    ? `${user.username}#${user.discriminator}`
    : `@${user.username}`;

  return {
    ok: true,
    status: resp.status,
    profile: {
      id: user.id,
      username: user.username,
      globalName: user.global_name || user.username,
      handle,
      avatarUrl,
    },
  };
}

/**
 * Return active isolated tabs after pruning any tabs that no longer exist.
 */
async function getActiveIsolatedTabs() {
  const map = await getIsolatedTabsMap();
  const existingTabs = await chrome.tabs.query({ url: `${DISCORD_ORIGIN}/*` });
  const existingIds = new Set(existingTabs.map((t) => String(t.id)));

  let changed = false;
  for (const key of Object.keys(map)) {
    if (!existingIds.has(key)) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) {
    await setIsolatedTabsMap(map);
  }
  return { ok: true, tabs: Object.values(map) };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'SWITCH_CURRENT_TAB':
        return await switchCurrentTab(message.payload);
      case 'OPEN_ISOLATED_TAB':
        return await openIsolatedTab(message.payload);
      case 'OPEN_ISOLATED_TABS_BATCH':
        return await openIsolatedTabsBatch(message.payload);
      case 'EXTRACT_CURRENT_TOKEN':
        return await extractCurrentToken();
      case 'FETCH_PROFILE':
        return await fetchProfile(message.payload?.token);
      case 'GET_ISOLATED_TABS':
        return await getActiveIsolatedTabs();
      case 'FOCUS_TAB': {
        const tab = await chrome.tabs.update(message.payload.tabId, { active: true });
        if (tab?.windowId) {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
        return { ok: true };
      }
      default:
        return { ok: false, errorCode: 'errUnknownRequest', error: 'Unknown request.' };
    }
  })()
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({
        ok: false,
        errorCode: err?.code || null,
        error: err?.message || String(err),
      })
    );

  return true; // Keep message channel open for async response
});
