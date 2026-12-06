/**
 * Discord Multi-Token Login — Per-Tab Storage Isolator
 *
 * Runs at document_start in the MAIN world on https://discord.com/*.
 * If this tab was opened in isolated mode (signaled synchronously via
 * per-tab sessionStorage), it proxies window.localStorage and blocks
 * cross-tab storage events for auth-related keys so multiple Discord
 * accounts can stay logged in simultaneously across different tabs.
 */
(() => {
  'use strict';

  const ISO_TOKEN_KEY = '__dtl_iso_token__';
  const ISO_PREFIX = '__dtl_kv_';
  const REMOVED_SENTINEL = '__DTL_REMOVED__';

  const ISOLATED_KEYS = new Set([
    'token',
    'tokens',
    'user_id_cache',
    'email_cache',
    'MultiAccountStore',
    'fingerprint',
    'deviceProperties',
    'SelectedChannelStore',
    'SelectedGuildStore',
    'DraftStore',
  ]);

  let realSession;
  let realLocal;
  try {
    realSession = window.sessionStorage;
    realLocal = window.localStorage;
  } catch {
    return;
  }

  const origGetItem = Storage.prototype.getItem;
  const origSetItem = Storage.prototype.setItem;
  const origRemoveItem = Storage.prototype.removeItem;

  const isoToken = origGetItem.call(realSession, ISO_TOKEN_KEY);
  if (!isoToken) {
    // Normal (non-isolated) Discord tab: passively capture active token once from
    // Discord's own API Authorization header so "Extract token" works even when
    // Discord clears localStorage.token and mangles Webpack exports.
    const CAPTURE_SYM = Symbol.for('__dtl_captured_token__');
    const looksLikeToken = (val) => {
      if (typeof val !== 'string') return false;
      const s = val.trim();
      return s.length >= 40 && !s.includes(' ') && s.split('.').length >= 3;
    };

    try {
      const bootToken = origGetItem.call(realLocal, 'token');
      if (bootToken) {
        let cleaned = bootToken.trim();
        try {
          const parsed = JSON.parse(cleaned);
          if (typeof parsed === 'string') cleaned = parsed.trim();
        } catch {
          cleaned = cleaned.replace(/^["']|["']$/g, '').trim();
        }
        if (looksLikeToken(cleaned)) {
          window[CAPTURE_SYM] = cleaned;
        }
      }
    } catch {
      // ignore
    }

    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      if (typeof name === 'string' && name.toLowerCase() === 'authorization' && looksLikeToken(value)) {
        window[CAPTURE_SYM] = value.trim();
        XMLHttpRequest.prototype.setRequestHeader = origSetHeader;
      }
      return origSetHeader.call(this, name, value);
    };

    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (input, init) {
        try {
          const headers = (init && init.headers) || (input instanceof Request ? input.headers : null);
          let auth = null;
          if (headers instanceof Headers) {
            auth = headers.get('authorization') || headers.get('Authorization');
          } else if (Array.isArray(headers)) {
            const pair = headers.find(([k]) => typeof k === 'string' && k.toLowerCase() === 'authorization');
            auth = pair ? pair[1] : null;
          } else if (headers && typeof headers === 'object') {
            auth = headers.Authorization || headers.authorization;
          }
          if (looksLikeToken(auth)) {
            window[CAPTURE_SYM] = auth.trim();
            window.fetch = origFetch;
          }
        } catch {
          // ignore
        }
        return origFetch.apply(this, arguments);
      };
    }

    return;
  }

  // Initialize isolated token entry if not already present for this tab
  const tokenStoreKey = ISO_PREFIX + 'token';
  const existingTokenVal = origGetItem.call(realSession, tokenStoreKey);
  if (existingTokenVal === null) {
    origSetItem.call(realSession, tokenStoreKey, JSON.stringify(isoToken));
  }

  function isoGet(key) {
    const val = origGetItem.call(realSession, ISO_PREFIX + key);
    if (val === REMOVED_SENTINEL) return null;
    if (val !== null) return val;
    if (key === 'token') {
      const currentIso = origGetItem.call(realSession, ISO_TOKEN_KEY);
      return currentIso ? JSON.stringify(currentIso) : null;
    }
    return null;
  }

  function isoSet(key, value) {
    const strVal = String(value);
    origSetItem.call(realSession, ISO_PREFIX + key, strVal);
    if (key === 'token') {
      try {
        const parsed = JSON.parse(strVal);
        if (typeof parsed === 'string' && parsed.length > 0) {
          origSetItem.call(realSession, ISO_TOKEN_KEY, parsed);
        }
      } catch {
        if (strVal.length > 0) {
          origSetItem.call(realSession, ISO_TOKEN_KEY, strVal);
        }
      }
    }
  }

  function isoRemove(key) {
    origSetItem.call(realSession, ISO_PREFIX + key, REMOVED_SENTINEL);
    if (key === 'token') {
      origRemoveItem.call(realSession, ISO_TOKEN_KEY);
    }
  }

  // Patch Storage.prototype in case code invokes it directly on realLocal
  Storage.prototype.getItem = function (key) {
    if (this === realLocal && ISOLATED_KEYS.has(String(key))) {
      return isoGet(String(key));
    }
    return origGetItem.call(this, key);
  };

  Storage.prototype.setItem = function (key, value) {
    if (this === realLocal && ISOLATED_KEYS.has(String(key))) {
      isoSet(String(key), value);
      return;
    }
    return origSetItem.call(this, key, value);
  };

  Storage.prototype.removeItem = function (key) {
    if (this === realLocal && ISOLATED_KEYS.has(String(key))) {
      isoRemove(String(key));
      return;
    }
    return origRemoveItem.call(this, key);
  };

  // Build a Proxy around realLocal so property access (localStorage.token)
  // and method calls (localStorage.getItem('token')) are both intercepted.
  const storageProxy = new Proxy(realLocal, {
    get(target, prop) {
      if (prop === 'getItem') {
        return (key) => {
          const k = String(key);
          return ISOLATED_KEYS.has(k) ? isoGet(k) : origGetItem.call(target, k);
        };
      }
      if (prop === 'setItem') {
        return (key, value) => {
          const k = String(key);
          if (ISOLATED_KEYS.has(k)) {
            isoSet(k, value);
          } else {
            origSetItem.call(target, k, String(value));
          }
        };
      }
      if (prop === 'removeItem') {
        return (key) => {
          const k = String(key);
          if (ISOLATED_KEYS.has(k)) {
            isoRemove(k);
          } else {
            origRemoveItem.call(target, k);
          }
        };
      }
      if (prop === 'clear') {
        return () => {
          for (const k of ISOLATED_KEYS) {
            isoRemove(k);
          }
        };
      }
      if (typeof prop === 'string' && ISOLATED_KEYS.has(prop)) {
        const val = isoGet(prop);
        return val === null ? undefined : val;
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, prop, value) {
      if (typeof prop === 'string' && ISOLATED_KEYS.has(prop)) {
        isoSet(prop, value);
        return true;
      }
      target[prop] = value;
      return true;
    },
    deleteProperty(target, prop) {
      if (typeof prop === 'string' && ISOLATED_KEYS.has(prop)) {
        isoRemove(prop);
        return true;
      }
      return delete target[prop];
    },
    has(target, prop) {
      if (typeof prop === 'string' && ISOLATED_KEYS.has(prop)) {
        return isoGet(prop) !== null;
      }
      return prop in target;
    },
  });

  // Replace window.localStorage with our Proxy (keep configurable: true so Discord's
  // own boot code doesn't throw if it deletes or redefines window.localStorage)
  try {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      enumerable: true,
      get: () => storageProxy,
    });
  } catch {
    // Fallback: Storage.prototype patches above still handle getItem/setItem/removeItem
  }

  // Block cross-tab 'storage' events for isolated keys using a capture listener
  // registered at document_start (avoids monkey-patching EventTarget.prototype.addEventListener,
  // which causes Chrome to attribute Discord's own 'unload' policy violations to this extension).
  window.addEventListener(
    'storage',
    (event) => {
      if (!event || event.key === null || ISOLATED_KEYS.has(event.key)) {
        event.stopImmediatePropagation();
      }
    },
    true
  );

  Object.defineProperty(window, '__DTL_ISOLATED__', {
    value: true,
    writable: false,
    configurable: false,
  });
})();
