import {
  APP_VERSION,
  CACHE_STATUS,
  TASK_STATUS,
  TRIGGER_REASONS,
  DEFAULT_RULE_OPTIONS,
  DEFAULT_SETTINGS,
  LIMITS,
  SESSION_KEYS,
  STORAGE_KEYS
} from './constants.js';
import {
  inspectDomainInput,
  isValidRuleHostname,
  isRuleScopeAllowed,
  normalizeDomainInput,
  validateOriginForRule
} from './domain.js';

/**
 * Serializes read-modify-write mutations across extension contexts (Service Worker, Popup, Options)
 * using the native Web Locks API when operating on the real Chrome extension storage,
 * falling back to an in-process promise chain for isolated test mocks.
 */
const WEB_LOCK_NAME = 'site_cleaner_storage_mutex';
let storageLockChain = Promise.resolve();

export function withStorageLock(taskFn, customChrome) {
  const isDefaultBrowserChrome = !customChrome || customChrome === globalThis.chrome;
  if (isDefaultBrowserChrome && typeof globalThis.navigator?.locks?.request === 'function') {
    return globalThis.navigator.locks.request(WEB_LOCK_NAME, { mode: 'exclusive' }, async () => taskFn());
  }
  const next = storageLockChain.then(() => taskFn(), () => taskFn());
  storageLockChain = next.catch(() => {});
  return next;
}

function getLocalArea(customChrome) {
  const api = customChrome || globalThis.chrome;
  if (!api?.storage?.local) {
    throw new Error('chrome.storage.local is unavailable');
  }
  return api.storage.local;
}

function getSessionArea(customChrome) {
  const api = customChrome || globalThis.chrome;
  return api?.storage?.session || null;
}

function generateId(prefix = 'id') {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeSettings(raw) {
  const base = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  if (typeof raw.globalEnabled === 'boolean') base.globalEnabled = raw.globalEnabled;
  if (typeof raw.modeCloseLastTab === 'boolean') base.modeCloseLastTab = raw.modeCloseLastTab;
  if (typeof raw.modeLeaveSite === 'boolean') base.modeLeaveSite = raw.modeLeaveSite;
  if (typeof raw.modeBrowserClose === 'boolean') base.modeBrowserClose = raw.modeBrowserClose;
  if (typeof raw.loggingEnabled === 'boolean') base.loggingEnabled = raw.loggingEnabled;
  if (['auto', 'zh', 'en'].includes(raw.language)) base.language = raw.language;
  if (['system', 'light', 'dark'].includes(raw.theme)) base.theme = raw.theme;
  base.maxLogEntries = LIMITS.MAX_LOG_ENTRIES;
  return base;
}

// Never reuse a pending task after the rule it was created for was changed.
export function getRuleRevision(rule) {
  return JSON.stringify([
    rule.scopeRevision ?? null, rule.domain, Boolean(rule.enabled),
    Boolean(rule.includeSubdomains), Boolean(rule.cleanHistory), Boolean(rule.cleanCache)
  ]);
}

function scopeChanged(before, after) {
  return getRuleRevision(before) !== getRuleRevision(after);
}

async function discardRuleTracking(local, updates, ids) {
  if (ids.size === 0) return;
  const keys = [STORAGE_KEYS.OBSERVED_ORIGINS, STORAGE_KEYS.SESSION_DIRTY, STORAGE_KEYS.PENDING_TASKS];
  const data = await local.get(keys);
  for (const key of keys) {
    const map = { ...data[key] };
    for (const id of ids) delete map[key === STORAGE_KEYS.PENDING_TASKS ? `task_${id}` : id];
    updates[key] = map;
  }
}

export function sanitizeRuleRecord(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.domain !== 'string') {
    return null;
  }
  const normalized = normalizeDomainInput(raw.domain);
  if (!normalized.valid) {
    return null;
  }
  const now = Date.now();
  const includeSubdomains = raw.includeSubdomains === true;
  const validScope = isRuleScopeAllowed(normalized.domain, includeSubdomains);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : generateId('rule'),
    domain: normalized.domain,
    enabled: validScope && (typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_RULE_OPTIONS.enabled),
    scopeRevision: typeof raw.scopeRevision === 'string' ? raw.scopeRevision : null,
    includeSubdomains: typeof raw.includeSubdomains === 'boolean'
      ? raw.includeSubdomains
      : DEFAULT_RULE_OPTIONS.includeSubdomains,
    cleanHistory: typeof raw.cleanHistory === 'boolean'
      ? raw.cleanHistory
      : DEFAULT_RULE_OPTIONS.cleanHistory,
    cleanCache: typeof raw.cleanCache === 'boolean'
      ? raw.cleanCache
      : DEFAULT_RULE_OPTIONS.cleanCache,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    lastCleanedAt: typeof raw.lastCleanedAt === 'number' ? raw.lastCleanedAt : null,
    lastCleanStatus: typeof raw.lastCleanStatus === 'string' ? raw.lastCleanStatus : null
  };
}

export async function getSettings(customChrome) {
  const local = getLocalArea(customChrome);
  const data = await local.get(STORAGE_KEYS.SETTINGS);
  return sanitizeSettings(data[STORAGE_KEYS.SETTINGS]);
}

export async function updateSettings(patch, customChrome) {
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get(STORAGE_KEYS.SETTINGS);
    const current = sanitizeSettings(data[STORAGE_KEYS.SETTINGS]);
    const updated = sanitizeSettings({ ...current, ...patch });
    const updates = { [STORAGE_KEYS.SETTINGS]: updated,
      ...(!updated.loggingEnabled && { [STORAGE_KEYS.LAST_SUMMARY]: null }) };
    if (!updated.globalEnabled) {
      updates[STORAGE_KEYS.TAB_STATE] = {};
      updates[STORAGE_KEYS.SESSION_DIRTY] = {};
    } else if (!updated.modeBrowserClose) {
      updates[STORAGE_KEYS.SESSION_DIRTY] = {};
    }
    await local.set(updates);
    return updated;
  }, customChrome);
}

export async function getRules(customChrome) {
  const local = getLocalArea(customChrome);
  const data = await local.get(STORAGE_KEYS.RULES);
  const rawList = Array.isArray(data[STORAGE_KEYS.RULES]) ? data[STORAGE_KEYS.RULES] : [];
  const cleaned = [];
  const seenDomains = new Set();
  for (const item of rawList) {
    const valid = sanitizeRuleRecord(item);
    if (valid && !seenDomains.has(valid.domain)) {
      seenDomains.add(valid.domain);
      cleaned.push(valid);
    }
  }
  return cleaned;
}

export async function addRule(input, customChrome) {
  const inspected = inspectDomainInput(input?.domain ?? '');
  if (!inspected.valid) {
    return { ok: false, errorCode: inspected.errorCode };
  }

  if (!isRuleScopeAllowed(inspected.domain, input?.includeSubdomains === true)) {
    return { ok: false, errorCode: 'PUBLIC_SUFFIX_SUBDOMAINS' };
  }

  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const rules = await getRules(customChrome);
    const existing = rules.find((r) => r.domain === inspected.domain);
    if (existing) {
      return { ok: false, errorCode: 'DUPLICATE_DOMAIN', rule: existing };
    }

    const now = Date.now();
    const newRule = sanitizeRuleRecord({
      id: generateId('rule'),
      domain: inspected.domain,
      enabled: typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_RULE_OPTIONS.enabled,
      includeSubdomains: typeof input?.includeSubdomains === 'boolean'
        ? input.includeSubdomains
        : DEFAULT_RULE_OPTIONS.includeSubdomains,
      cleanHistory: typeof input?.cleanHistory === 'boolean'
        ? input.cleanHistory
        : DEFAULT_RULE_OPTIONS.cleanHistory,
      cleanCache: typeof input?.cleanCache === 'boolean'
        ? input.cleanCache
        : DEFAULT_RULE_OPTIONS.cleanCache,
      createdAt: now,
      updatedAt: now
    });

    if (!newRule.cleanHistory && !newRule.cleanCache) {
      return { ok: false, errorCode: 'NO_CLEAN_TARGET_SELECTED' };
    }

    if (rules.length >= 5000) return { ok: false, errorCode: 'IMPORT_TOO_LARGE' };
    rules.push(newRule);
    const updates = { [STORAGE_KEYS.RULES]: rules };

    // Record initial origins when user typed an explicit URL or host:port
    const seedOrigins = [];
    if (inspected.extractedOrigin && validateOriginForRule(inspected.extractedOrigin, newRule)) {
      seedOrigins.push(inspected.extractedOrigin);
    } else if (!inspected.hasExplicitScheme && inspected.explicitPort) {
      for (const proto of ['http:', 'https:']) {
        try {
          const candidate = new URL(`${proto}//${inspected.domain}:${inspected.explicitPort}`).origin;
          if (validateOriginForRule(candidate, newRule) && !seedOrigins.includes(candidate)) {
            seedOrigins.push(candidate);
          }
        } catch {
          // Ignore invalid port combinations
        }
      }
    }

    if (newRule.enabled && newRule.cleanCache && seedOrigins.length > 0) {
      const obsData = await local.get(STORAGE_KEYS.OBSERVED_ORIGINS);
      const obsMap = (obsData[STORAGE_KEYS.OBSERVED_ORIGINS] && typeof obsData[STORAGE_KEYS.OBSERVED_ORIGINS] === 'object')
        ? { ...obsData[STORAGE_KEYS.OBSERVED_ORIGINS] }
        : {};
      obsMap[newRule.id] = seedOrigins;
      updates[STORAGE_KEYS.OBSERVED_ORIGINS] = obsMap;
    }

    await local.set(updates);
    return {
      ok: true,
      rule: newRule,
      hadExplicitPort: Boolean(inspected.explicitPort)
    };
  }, customChrome);
}

export async function updateRule(ruleId, patch, customChrome) {
  if (typeof ruleId !== 'string' || !ruleId) {
    return { ok: false, errorCode: 'RULE_NOT_FOUND' };
  }

  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const rules = await getRules(customChrome);
    const idx = rules.findIndex((r) => r.id === ruleId);
    if (idx === -1) {
      return { ok: false, errorCode: 'RULE_NOT_FOUND' };
    }

    const current = rules[idx];
    let nextDomain = current.domain;
    if (patch?.domain !== undefined) {
      const norm = normalizeDomainInput(patch.domain);
      if (!norm.valid) {
        return { ok: false, errorCode: norm.errorCode };
      }
      const conflict = rules.find((r) => r.id !== ruleId && r.domain === norm.domain);
      if (conflict) {
        return { ok: false, errorCode: 'DUPLICATE_DOMAIN', rule: conflict };
      }
      nextDomain = norm.domain;
    }

    const nextCleanHistory = typeof patch?.cleanHistory === 'boolean' ? patch.cleanHistory : current.cleanHistory;
    const nextCleanCache = typeof patch?.cleanCache === 'boolean' ? patch.cleanCache : current.cleanCache;
    if (!nextCleanHistory && !nextCleanCache) {
      return { ok: false, errorCode: 'NO_CLEAN_TARGET_SELECTED' };
    }

    const updatedRule = {
      ...current,
      domain: nextDomain,
      enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : current.enabled,
      includeSubdomains: typeof patch?.includeSubdomains === 'boolean'
        ? patch.includeSubdomains
        : current.includeSubdomains,
      cleanHistory: nextCleanHistory,
      cleanCache: nextCleanCache,
      lastCleanedAt: patch?.lastCleanedAt !== undefined ? patch.lastCleanedAt : current.lastCleanedAt,
      lastCleanStatus: patch?.lastCleanStatus !== undefined ? patch.lastCleanStatus : current.lastCleanStatus,
      updatedAt: Date.now()
    };

    if (!isRuleScopeAllowed(updatedRule.domain, updatedRule.includeSubdomains)) {
      return { ok: false, errorCode: 'PUBLIC_SUFFIX_SUBDOMAINS' };
    }
    const changed = scopeChanged(current, updatedRule);
    if (changed) {
      updatedRule.scopeRevision = generateId('scope');
      updatedRule.lastCleanedAt = null;
      updatedRule.lastCleanStatus = null;
    }

    rules[idx] = updatedRule;
    const updates = { [STORAGE_KEYS.RULES]: rules };
    if (changed) await discardRuleTracking(local, updates, new Set([ruleId]));

    await local.set(updates);
    return { ok: true, rule: updatedRule };
  }, customChrome);
}

export async function deleteRule(ruleId, customChrome) {
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get([
      STORAGE_KEYS.RULES,
      STORAGE_KEYS.OBSERVED_ORIGINS,
      STORAGE_KEYS.SESSION_DIRTY,
      STORAGE_KEYS.PENDING_TASKS
    ]);
    const rules = Array.isArray(data[STORAGE_KEYS.RULES]) ? data[STORAGE_KEYS.RULES] : [];
    const filtered = rules.filter((r) => r && r.id !== ruleId);
    if (filtered.length === rules.length) {
      return { ok: false, errorCode: 'RULE_NOT_FOUND' };
    }

    const obsMap = { ...(data[STORAGE_KEYS.OBSERVED_ORIGINS] || {}) };
    delete obsMap[ruleId];

    const dirtyMap = { ...(data[STORAGE_KEYS.SESSION_DIRTY] || {}) };
    delete dirtyMap[ruleId];

    const pendingMap = { ...(data[STORAGE_KEYS.PENDING_TASKS] || {}) };
    for (const [taskId, task] of Object.entries(pendingMap)) {
      if (task?.ruleId === ruleId) {
        delete pendingMap[taskId];
      }
    }

    await local.set({
      [STORAGE_KEYS.RULES]: filtered,
      [STORAGE_KEYS.OBSERVED_ORIGINS]: obsMap,
      [STORAGE_KEYS.SESSION_DIRTY]: dirtyMap,
      [STORAGE_KEYS.PENDING_TASKS]: pendingMap
    });
    return { ok: true };
  }, customChrome);
}

export async function markRuleCleaned(ruleId, status, timestamp = Date.now(), customChrome, expectedRevision) {
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const rules = await getRules(customChrome);
    const idx = rules.findIndex((r) => r.id === ruleId);
    if (idx === -1 || (expectedRevision && getRuleRevision(rules[idx]) !== expectedRevision)) return null;
    rules[idx] = {
      ...rules[idx],
      lastCleanedAt: timestamp,
      lastCleanStatus: status
    };
    await local.set({ [STORAGE_KEYS.RULES]: rules });
    return rules[idx];
  }, customChrome);
}

export async function getObservedOriginsForRule(rule, customChrome) {
  if (!rule?.id) return [];
  const local = getLocalArea(customChrome);
  const data = await local.get(STORAGE_KEYS.OBSERVED_ORIGINS);
  const obsMap = data[STORAGE_KEYS.OBSERVED_ORIGINS] || {};
  const list = Array.isArray(obsMap[rule.id]) ? obsMap[rule.id] : [];
  return list.filter((origin) => validateOriginForRule(origin, rule));
}

export async function recordObservedOriginsForRules(matchingRules, originStr, customChrome) {
  if (!Array.isArray(matchingRules) || matchingRules.length === 0 || !originStr) {
    return;
  }
  await withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get(STORAGE_KEYS.OBSERVED_ORIGINS);
    const obsMap = (data[STORAGE_KEYS.OBSERVED_ORIGINS] && typeof data[STORAGE_KEYS.OBSERVED_ORIGINS] === 'object')
      ? { ...data[STORAGE_KEYS.OBSERVED_ORIGINS] }
      : {};
    let changed = false;

    for (const rule of matchingRules) {
      if (!rule?.id || !validateOriginForRule(originStr, rule)) continue;
      const existing = Array.isArray(obsMap[rule.id]) ? obsMap[rule.id] : [];
      if (!existing.includes(originStr)) {
        const updated = [...existing, originStr].slice(-LIMITS.MAX_ORIGINS_PER_RULE);
        obsMap[rule.id] = updated;
        changed = true;
      }
    }

    if (changed) {
      await local.set({ [STORAGE_KEYS.OBSERVED_ORIGINS]: obsMap });
    }
  }, customChrome);
}

export async function pruneObservedOriginsForRule(ruleId, originsToRemove, originsToKeep = [], customChrome) {
  if (!ruleId || !Array.isArray(originsToRemove) || originsToRemove.length === 0) {
    return;
  }
  const removeSet = new Set(originsToRemove);
  const keepSet = new Set(originsToKeep);
  await withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get(STORAGE_KEYS.OBSERVED_ORIGINS);
    const obsMap = { ...(data[STORAGE_KEYS.OBSERVED_ORIGINS] || {}) };
    if (!Array.isArray(obsMap[ruleId])) return;
    obsMap[ruleId] = obsMap[ruleId].filter((origin) => keepSet.has(origin) || !removeSet.has(origin));
    if (obsMap[ruleId].length === 0) {
      delete obsMap[ruleId];
    }
    await local.set({ [STORAGE_KEYS.OBSERVED_ORIGINS]: obsMap });
  }, customChrome);
}

/**
 * Sanitize and append cleanup log entry.
 * Privacy guarantee: strips everything except allowed metadata fields.
 * Never stores full URL, query string, or page title.
 */
const CLEANUP_ERROR_CODES = new Set([
  'RULE_CHANGED', 'UNSAFE_RULE', 'HISTORY_FAILED', 'CACHE_FAILED', 'HISTORY_AND_CACHE_FAILED', 'CLEANUP_FAILED'
]);

export function sanitizeLogEntry(raw) {
  const normalized = normalizeDomainInput(raw?.domain ?? '');
  return {
    id: typeof raw?.id === 'string' && /^log_[a-z0-9_-]+$/i.test(raw.id) ? raw.id : generateId('log'),
    timestamp: Number.isFinite(raw?.timestamp) ? raw.timestamp : Date.now(),
    domain: normalized.valid ? normalized.domain : 'unknown',
    trigger: Object.values(TRIGGER_REASONS).includes(raw?.trigger) ? raw.trigger : 'unknown',
    deletedHistoryCount: Number.isFinite(raw?.deletedHistoryCount) && raw.deletedHistoryCount >= 0
      ? Math.floor(raw.deletedHistoryCount)
      : 0,
    cacheStatus: Object.values(CACHE_STATUS).includes(raw?.cacheStatus) ? raw.cacheStatus : CACHE_STATUS.FAILED,
    status: Object.values(TASK_STATUS).includes(raw?.status) ? raw.status : TASK_STATUS.FAILED,
    errorCode: CLEANUP_ERROR_CODES.has(raw?.errorCode) ? raw.errorCode
      : (raw?.errorMessage ? 'CLEANUP_FAILED' : null)
  };
}

// Remove legacy error text from disk when upgrading existing profiles.
export async function migrateCleanupLogs(customChrome) {
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.LOGS, STORAGE_KEYS.LAST_SUMMARY]);
    const log = data[STORAGE_KEYS.LOGS];
    const last = data[STORAGE_KEYS.LAST_SUMMARY];
    const enabled = sanitizeSettings(data[STORAGE_KEYS.SETTINGS]).loggingEnabled;
    const updates = {};
    if (Array.isArray(log) && log.some((entry) => !entry || !Object.hasOwn(entry, 'errorCode'))) {
      updates[STORAGE_KEYS.LOGS] = log.slice(0, LIMITS.MAX_LOG_ENTRIES).map(sanitizeLogEntry);
    }
    if (last && (!enabled || !Object.hasOwn(last, 'errorCode'))) {
      updates[STORAGE_KEYS.LAST_SUMMARY] = enabled ? sanitizeLogEntry(last) : null;
    }
    if (Object.keys(updates).length) await local.set(updates);
  }, customChrome);
}

export async function recordCleanupResult(rawEntry, customChrome) {
  const safeEntry = sanitizeLogEntry(rawEntry);
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.LOGS]);
    const settings = sanitizeSettings(data[STORAGE_KEYS.SETTINGS]);
    if (settings.loggingEnabled) {
      const logs = data[STORAGE_KEYS.LOGS];
      const retained = Array.isArray(logs) ? logs.slice(0, LIMITS.MAX_LOG_ENTRIES - 1).map(sanitizeLogEntry) : [];
      await local.set({
        [STORAGE_KEYS.LOGS]: [safeEntry, ...retained],
        [STORAGE_KEYS.LAST_SUMMARY]: safeEntry
      });
    }
    return safeEntry;
  }, customChrome);
}

export async function getLogs(customChrome) {
  const data = await getLocalArea(customChrome).get(STORAGE_KEYS.LOGS);
  const logs = data[STORAGE_KEYS.LOGS];
  return Array.isArray(logs) ? logs.slice(0, LIMITS.MAX_LOG_ENTRIES).map(sanitizeLogEntry) : [];
}

export async function clearLogs(customChrome) {
  return withStorageLock(async () => {
    await getLocalArea(customChrome).set({ [STORAGE_KEYS.LOGS]: [], [STORAGE_KEYS.LAST_SUMMARY]: null });
  }, customChrome);
}

export async function getLastSummary(customChrome) {
  const data = await getLocalArea(customChrome).get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.LAST_SUMMARY]);
  const last = data[STORAGE_KEYS.LAST_SUMMARY];
  return last && sanitizeSettings(data[STORAGE_KEYS.SETTINGS]).loggingEnabled ? sanitizeLogEntry(last) : null;
}

export async function getTabStateMap(customChrome) {
  const local = getLocalArea(customChrome);
  const data = await local.get(STORAGE_KEYS.TAB_STATE);
  return (data[STORAGE_KEYS.TAB_STATE] && typeof data[STORAGE_KEYS.TAB_STATE] === 'object')
    ? { ...data[STORAGE_KEYS.TAB_STATE] }
    : {};
}

export async function setTabStateMap(nextMap, customChrome) {
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    await local.set({ [STORAGE_KEYS.TAB_STATE]: nextMap || {} });
  }, customChrome);
}

export async function mutateTrackingState(mutatorFn, customChrome) {
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const data = await local.get([
      STORAGE_KEYS.TAB_STATE,
      STORAGE_KEYS.SESSION_DIRTY,
      STORAGE_KEYS.PENDING_TASKS,
      STORAGE_KEYS.OBSERVED_ORIGINS
    ]);
    const state = {
      tabState: { ...(data[STORAGE_KEYS.TAB_STATE] || {}) },
      sessionDirty: { ...(data[STORAGE_KEYS.SESSION_DIRTY] || {}) },
      pendingTasks: { ...(data[STORAGE_KEYS.PENDING_TASKS] || {}) },
      observedOrigins: { ...(data[STORAGE_KEYS.OBSERVED_ORIGINS] || {}) }
    };
    const result = await mutatorFn(state);
    await local.set({
      [STORAGE_KEYS.TAB_STATE]: state.tabState,
      [STORAGE_KEYS.SESSION_DIRTY]: state.sessionDirty,
      [STORAGE_KEYS.PENDING_TASKS]: state.pendingTasks,
      [STORAGE_KEYS.OBSERVED_ORIGINS]: state.observedOrigins
    });
    return result;
  }, customChrome);
}

export async function checkAndMarkBrowserSessionBoot(customChrome) {
  return withStorageLock(async () => {
    const session = getSessionArea(customChrome);
    if (!session) {
      return { isFreshBrowserBoot: false };
    }
    const existing = await session.get(SESSION_KEYS.BOOT_STATE);
    if (existing?.[SESSION_KEYS.BOOT_STATE]?.initialized) {
      return { isFreshBrowserBoot: false, bootState: existing[SESSION_KEYS.BOOT_STATE] };
    }
    const bootState = {
      initialized: true,
      bootId: generateId('boot'),
      startedAt: Date.now()
    };
    await session.set({ [SESSION_KEYS.BOOT_STATE]: bootState });
    return { isFreshBrowserBoot: true, bootState };
  }, customChrome);
}

/**
 * Exports strictly configuration rules and non-sensitive settings.
 * Never exports history, observed origins, tab URLs, logs, or credentials.
 */
export async function exportConfiguration(customChrome) {
  const [settings, rules] = await Promise.all([
    getSettings(customChrome),
    getRules(customChrome)
  ]);

  return {
    app: 'Site Cleaner',
    schemaVersion: 1,
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: {
      globalEnabled: settings.globalEnabled,
      modeCloseLastTab: settings.modeCloseLastTab,
      modeLeaveSite: settings.modeLeaveSite,
      modeBrowserClose: settings.modeBrowserClose,
      loggingEnabled: settings.loggingEnabled,
      language: settings.language,
      theme: settings.theme
    },
    rules: rules.map((r) => ({
      domain: r.domain,
      enabled: r.enabled,
      includeSubdomains: r.includeSubdomains,
      cleanHistory: r.cleanHistory,
      cleanCache: r.cleanCache
    }))
  };
}

/**
 * Validates and imports a configuration object.
 * Supports 'merge' (keep existing, add/update imported) or 'replace' mode.
 */
export async function importConfiguration(payload, { mode = 'merge' } = {}, customChrome) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, errorCode: 'INVALID_IMPORT_FORMAT' };
  }
  if (payload.schemaVersion !== 1 || !Array.isArray(payload.rules) || !['merge', 'replace'].includes(mode)) {
    return { ok: false, errorCode: 'INVALID_IMPORT_FORMAT' };
  }
  if (payload.rules.length > 5000) {
    return { ok: false, errorCode: 'IMPORT_TOO_LARGE' };
  }

  const validatedImportedRules = [];
  const seenInImport = new Set();

  for (const item of payload.rules) {
    if (!item || typeof item !== 'object' || typeof item.domain !== 'string') {
      return { ok: false, errorCode: 'INVALID_RULE_IN_IMPORT' };
    }
    if (!['enabled', 'includeSubdomains', 'cleanHistory', 'cleanCache'].every((key) => typeof item[key] === 'boolean')) {
      return { ok: false, errorCode: 'INVALID_RULE_IN_IMPORT' };
    }
    const norm = normalizeDomainInput(item.domain);
    if (!norm.valid || !isValidRuleHostname(norm.domain)) {
      return { ok: false, errorCode: 'INVALID_RULE_IN_IMPORT', invalidDomain: String(item.domain).slice(0, 80) };
    }
    if (!isRuleScopeAllowed(norm.domain, item.includeSubdomains === true)) {
      return { ok: false, errorCode: 'PUBLIC_SUFFIX_SUBDOMAINS', invalidDomain: norm.domain };
    }
    if (seenInImport.has(norm.domain)) {
      continue;
    }
    const cleanHistory = typeof item.cleanHistory === 'boolean' ? item.cleanHistory : true;
    const cleanCache = typeof item.cleanCache === 'boolean' ? item.cleanCache : true;
    if (!cleanHistory && !cleanCache) {
      return { ok: false, errorCode: 'NO_CLEAN_TARGET_SELECTED', invalidDomain: norm.domain };
    }
    seenInImport.add(norm.domain);
    validatedImportedRules.push({
      domain: norm.domain,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      includeSubdomains: typeof item.includeSubdomains === 'boolean' ? item.includeSubdomains : false,
      cleanHistory,
      cleanCache
    });
  }

  if (payload.settings !== undefined && (!payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings) ||
      ['globalEnabled', 'modeCloseLastTab', 'modeLeaveSite', 'modeBrowserClose', 'loggingEnabled'].some((key) =>
        Object.hasOwn(payload.settings, key) && typeof payload.settings[key] !== 'boolean'))) {
    return { ok: false, errorCode: 'INVALID_IMPORT_FORMAT' };
  }
  return withStorageLock(async () => {
    const local = getLocalArea(customChrome);
    const existingRules = await getRules(customChrome);
    const currentSettings = await getSettings(customChrome);
    const now = Date.now();

    let nextRules = [];
    let addedCount = 0;
    let updatedCount = 0;
    const changedIds = new Set();

    if (mode === 'replace') {
      for (const rule of existingRules) changedIds.add(rule.id);
      nextRules = validatedImportedRules.map((r) => sanitizeRuleRecord({
        ...r,
        id: generateId('rule'),
        createdAt: now,
        updatedAt: now
      }));
      addedCount = nextRules.length;
    } else {
      const byDomain = new Map(existingRules.map((r) => [r.domain, r]));
      for (const imp of validatedImportedRules) {
        const prev = byDomain.get(imp.domain);
        if (prev) {
          const updated = {
            ...prev,
            enabled: imp.enabled,
            includeSubdomains: imp.includeSubdomains,
            cleanHistory: imp.cleanHistory,
            cleanCache: imp.cleanCache,
            updatedAt: now
          };
          if (scopeChanged(prev, updated)) {
            changedIds.add(prev.id);
            updated.scopeRevision = generateId('scope');
            updated.lastCleanedAt = null;
            updated.lastCleanStatus = null;
          }
          byDomain.set(imp.domain, updated);
          updatedCount += 1;
        } else {
          byDomain.set(imp.domain, sanitizeRuleRecord({
            ...imp,
            id: generateId('rule'),
            createdAt: now,
            updatedAt: now
          }));
          addedCount += 1;
        }
      }
      nextRules = Array.from(byDomain.values());
    }

    if (nextRules.length > 5000) return { ok: false, errorCode: 'IMPORT_TOO_LARGE' };
    const updates = {
      [STORAGE_KEYS.RULES]: nextRules
    };

    await discardRuleTracking(local, updates, changedIds);
    if (payload.settings && typeof payload.settings === 'object') {
      updates[STORAGE_KEYS.SETTINGS] = sanitizeSettings({
        ...currentSettings,
        ...payload.settings
      });
      if (!updates[STORAGE_KEYS.SETTINGS].loggingEnabled) updates[STORAGE_KEYS.LAST_SUMMARY] = null;
      if (!updates[STORAGE_KEYS.SETTINGS].globalEnabled) updates[STORAGE_KEYS.TAB_STATE] = {};
      if (!updates[STORAGE_KEYS.SETTINGS].globalEnabled || !updates[STORAGE_KEYS.SETTINGS].modeBrowserClose) updates[STORAGE_KEYS.SESSION_DIRTY] = {};
    }

    await local.set(updates);
    return {
      ok: true,
      addedCount,
      updatedCount,
      totalRules: nextRules.length
    };
  }, customChrome);
}
