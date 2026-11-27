/**
 * Lightweight in-memory Chrome Extension API mock for deterministic unit & state-machine tests.
 * Tracks every API invocation so tests can assert forbidden methods are NEVER called.
 */

export function createMockChrome(initialState = {}) {
  const localData = structuredClone(initialState.local || {});
  const sessionData = structuredClone(initialState.session || {});
  let historyItems = structuredClone(initialState.history || []);
  let openTabs = structuredClone(initialState.tabs || []);
  let openWindows = structuredClone(initialState.windows || [{ id: 1 }]);

  const calls = {
    historySearch: [],
    historyDeleteUrl: [],
    historyDeleteAll: [],
    historyDeleteRange: [],
    browsingDataRemove: [],
    browsingDataRemoveCache: [],
    browsingDataRemoveHistory: []
  };

  const listeners = {
    tabsOnUpdated: [],
    tabsOnRemoved: [],
    tabsOnCreated: [],
    tabsOnReplaced: [],
    windowsOnRemoved: [],
    runtimeOnInstalled: [],
    runtimeOnStartup: [],
    runtimeOnMessage: [],
    storageOnChanged: []
  };

  let failHistoryDelete = initialState.failHistoryDelete || false;
  let failBrowsingDataRemove = initialState.failBrowsingDataRemove || false;

  function emitStorageChanges(changes, areaName) {
    if (Object.keys(changes).length === 0) return;
    const clonedChanges = structuredClone(changes);
    queueMicrotask(() => {
      for (const fn of listeners.storageOnChanged) {
        fn(clonedChanges, areaName);
      }
    });
  }

  function makeStorageArea(backing, areaName) {
    return {
      async get(keys) {
        if (keys === undefined || keys === null) {
          return structuredClone(backing);
        }
        const keyList = Array.isArray(keys)
          ? keys
          : (typeof keys === 'string' ? [keys] : Object.keys(keys));
        const out = {};
        if (typeof keys === 'object' && !Array.isArray(keys)) {
          Object.assign(out, structuredClone(keys));
        }
        for (const k of keyList) {
          if (Object.prototype.hasOwnProperty.call(backing, k)) {
            out[k] = structuredClone(backing[k]);
          }
        }
        return out;
      },
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items)) {
          const oldValue = Object.prototype.hasOwnProperty.call(backing, k)
            ? structuredClone(backing[k])
            : undefined;
          const newValue = structuredClone(v);
          backing[k] = newValue;
          changes[k] = { oldValue, newValue };
        }
        emitStorageChanges(changes, areaName);
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of list) {
          if (Object.prototype.hasOwnProperty.call(backing, k)) {
            changes[k] = { oldValue: structuredClone(backing[k]), newValue: undefined };
            delete backing[k];
          }
        }
        emitStorageChanges(changes, areaName);
      },
      async clear() {
        const changes = {};
        for (const k of Object.keys(backing)) {
          changes[k] = { oldValue: structuredClone(backing[k]), newValue: undefined };
          delete backing[k];
        }
        emitStorageChanges(changes, areaName);
      }
    };
  }

  function makeEvent(bucket) {
    return {
      addListener(fn) {
        bucket.push(fn);
      },
      removeListener(fn) {
        const idx = bucket.indexOf(fn);
        if (idx >= 0) bucket.splice(idx, 1);
      }
    };
  }

  const mockChrome = {
    storage: {
      local: makeStorageArea(localData, 'local'),
      session: makeStorageArea(sessionData, 'session'),
      onChanged: makeEvent(listeners.storageOnChanged)
    },
    history: {
      async search(query) {
        calls.historySearch.push(structuredClone(query));
        const text = String(query?.text ?? '').toLowerCase();
        const startTime = query?.startTime !== undefined ? query.startTime : Date.now() - 86400000;
        const endTime = query?.endTime !== undefined ? query.endTime : Infinity;
        const maxResults = query?.maxResults !== undefined ? query.maxResults : 100;

        const matched = historyItems
          .filter((item) => {
            const visitTime = item.lastVisitTime ?? 0;
            if (visitTime < startTime || visitTime > endTime) return false;
            if (!text) return true;
            const hay = `${item.url || ''} ${item.title || ''}`.toLowerCase();
            return hay.includes(text);
          })
          .sort((a, b) => (b.lastVisitTime ?? 0) - (a.lastVisitTime ?? 0));

        return structuredClone(matched.slice(0, maxResults));
      },
      async deleteUrl(details) {
        calls.historyDeleteUrl.push(structuredClone(details));
        if (failHistoryDelete) {
          throw new Error('Simulated history.deleteUrl error');
        }
        historyItems = historyItems.filter((item) => item.url !== details?.url);
      },
      async deleteAll() {
        calls.historyDeleteAll.push({});
        throw new Error('FORBIDDEN API: chrome.history.deleteAll');
      },
      async deleteRange(range) {
        calls.historyDeleteRange.push(structuredClone(range));
        throw new Error('FORBIDDEN API: chrome.history.deleteRange');
      }
    },
    browsingData: {
      async remove(options, dataToRemove) {
        calls.browsingDataRemove.push({
          options: structuredClone(options),
          dataToRemove: structuredClone(dataToRemove)
        });
        if (failBrowsingDataRemove) {
          throw new Error('Simulated browsingData.remove error');
        }
      },
      async removeCache() {
        calls.browsingDataRemoveCache.push({});
        throw new Error('FORBIDDEN API: chrome.browsingData.removeCache');
      },
      async removeHistory() {
        calls.browsingDataRemoveHistory.push({});
        throw new Error('FORBIDDEN API: chrome.browsingData.removeHistory');
      }
    },
    tabs: {
      async query(queryInfo = {}) {
        return structuredClone(openTabs.filter((tab) => {
          if (queryInfo.active !== undefined && Boolean(tab.active) !== queryInfo.active) return false;
          if (queryInfo.windowId !== undefined && tab.windowId !== queryInfo.windowId) return false;
          return true;
        }));
      },
      async get(tabId) {
        const found = openTabs.find((t) => t.id === tabId);
        if (!found) throw new Error(`No tab with id: ${tabId}`);
        return structuredClone(found);
      },
      onUpdated: makeEvent(listeners.tabsOnUpdated),
      onRemoved: makeEvent(listeners.tabsOnRemoved),
      onCreated: makeEvent(listeners.tabsOnCreated),
      onReplaced: makeEvent(listeners.tabsOnReplaced)
    },
    windows: {
      async getAll() {
        return structuredClone(openWindows);
      },
      onRemoved: makeEvent(listeners.windowsOnRemoved)
    },
    runtime: {
      onInstalled: makeEvent(listeners.runtimeOnInstalled),
      onStartup: makeEvent(listeners.runtimeOnStartup),
      onMessage: makeEvent(listeners.runtimeOnMessage),
      openOptionsPage() {}
    },
    i18n: {
      getUILanguage() {
        return 'zh-CN';
      }
    },
    // Test inspection & mutation helpers
    __test: {
      calls,
      listeners,
      getHistory: () => structuredClone(historyItems),
      setHistory: (items) => { historyItems = structuredClone(items); },
      getTabs: () => structuredClone(openTabs),
      setTabs: (tabs) => { openTabs = structuredClone(tabs); },
      setWindows: (wins) => { openWindows = structuredClone(wins); },
      getLocalRaw: () => structuredClone(localData),
      clearSessionMemory: () => {
        for (const k of Object.keys(sessionData)) delete sessionData[k];
      },
      resetListeners: () => {
        for (const arr of Object.values(listeners)) {
          arr.length = 0;
        }
      },
      setFailures: ({ historyDelete = false, browsingDataRemove = false }) => {
        failHistoryDelete = historyDelete;
        failBrowsingDataRemove = browsingDataRemove;
      },
      async emitTabUpdated(tabId, changeInfo, tab) {
        const idx = openTabs.findIndex((t) => t.id === tabId);
        if (idx >= 0) openTabs[idx] = structuredClone(tab);
        else openTabs.push(structuredClone(tab));
        for (const fn of listeners.tabsOnUpdated) {
          await fn(tabId, changeInfo, tab);
        }
      },
      async emitTabRemoved(tabId, removeInfo = { windowId: 1, isWindowClosing: false }) {
        openTabs = openTabs.filter((t) => t.id !== tabId);
        for (const fn of listeners.tabsOnRemoved) {
          await fn(tabId, removeInfo);
        }
      },
      async emitWindowRemoved(windowId) {
        openWindows = openWindows.filter((w) => w.id !== windowId);
        for (const fn of listeners.windowsOnRemoved) {
          await fn(windowId);
        }
      },
      async emitStartup() {
        for (const fn of listeners.runtimeOnStartup) {
          await fn();
        }
      }
    }
  };

  return mockChrome;
}
