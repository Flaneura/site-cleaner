import {
  CACHE_STATUS,
  LIMITS,
  STORAGE_KEYS,
  TASK_STATUS,
  TRIGGER_REASONS
} from './constants.js';
import { executeRuleCleanup } from './cleaner.js';
import {
  findMatchingRulesForHostname,
  isUrlMatchingRule,
  isRuleScopeAllowed,
  normalizeDomainInput,
  parseHttpUrl,
  validateOriginForRule
} from './domain.js';
import {
  checkAndMarkBrowserSessionBoot,
  getRules,
  getRuleRevision,
  getSettings,
  migrateCleanupLogs,
  mutateTrackingState
} from './storage.js';

function makeTaskId(ruleId) {
  return `task_${ruleId}`;
}

/**
 * Central event-driven coordinator for Site Cleaner.
 * Designed for Manifest V3 Service Workers:
 * - Stateless across 30s idle terminations (persists rule-scoped tab map, session dirty flags, and pending tasks).
 * - Uses `chrome.storage.session` boot marker to distinguish SW wakeups from fresh browser startups.
 * - Coalesces concurrent/duplicate triggers per rule so simultaneous tab closes run once without missing late visits.
 */
export function createCoordinator({ customChrome, cleanerOptions = {} } = {}) {
  const api = customChrome || globalThis.chrome;
  let readyPromise = null;
  const inFlightByRule = new Map(); // key -> { promise, originsSet, hadLateTrigger, scanStarted }

  /**
   * Enqueues a persistent pending task (for crash/shutdown resilience), deduplicates concurrent runs
   * for the same rule, executes cleanup, and clears or retires pending/dirty state on completion.
   */
  async function scheduleRuleCleanup(
    rule,
    {
      trigger,
      extraOrigins = [],
      persistTask = true,
      persistRuleMetadata = true
    } = {}
  ) {
    const revision = getRuleRevision(rule);
    const dedupeKey = JSON.stringify([rule.id, revision]);
    const isAutomatic = [
      TRIGGER_REASONS.TAB_CLOSE, TRIGGER_REASONS.DOMAIN_LEAVE,
      TRIGGER_REASONS.BROWSER_CLOSE, TRIGGER_REASONS.STARTUP_COMPENSATION
    ].includes(trigger);
    async function canContinue() {
      if (!rule.id) return !isAutomatic;
      const current = (await getRules(api)).find((item) => item.id === rule.id);
      if (!current || getRuleRevision(current) !== revision) return false;
      if (!isAutomatic) return true;
      const settings = await getSettings(api);
      if (!current.enabled || !settings.globalEnabled) return false;
      if (trigger === TRIGGER_REASONS.TAB_CLOSE || trigger === TRIGGER_REASONS.DOMAIN_LEAVE) {
        const enabled = trigger === TRIGGER_REASONS.TAB_CLOSE ? settings.modeCloseLastTab : settings.modeLeaveSite;
        return enabled && !(await hasOpenMatchingTab(current));
      }
      if (!settings.modeBrowserClose) return false;
      if (trigger === TRIGGER_REASONS.BROWSER_CLOSE) {
        const windows = await api.windows.getAll().catch(() => null);
        return windows?.length === 0;
      }
      return true;
    }
    const validExtraOrigins = extraOrigins.filter((o) => validateOriginForRule(o, rule));

    // Coalesce duplicate concurrent triggers (e.g. closing a window with multiple tabs of the same site)
    const existingInFlight = inFlightByRule.get(dedupeKey);
    if (existingInFlight) {
      for (const o of validExtraOrigins) {
        existingInFlight.originsSet.add(o);
      }
      if (existingInFlight.scanStarted) {
        existingInFlight.hadLateTrigger = true;
      }
      return existingInFlight.promise;
    }

    const originsSet = new Set(validExtraOrigins);
    const inFlightRecord = {
      promise: null,
      originsSet,
      hadLateTrigger: false,
      scanStarted: false
    };
    const taskId = rule.id ? makeTaskId(rule.id) : null;

    const runPromise = (async () => {
      if (!(await canContinue())) {
        if (taskId) await mutateTrackingState((state) => {
          const task = state.pendingTasks[taskId];
          if (task?.revision === revision && task.trigger === trigger) delete state.pendingTasks[taskId];
        }, api);
        return { status: TASK_STATUS.SKIPPED, cacheStatus: CACHE_STATUS.SKIPPED_DISABLED, deletedHistoryCount: 0, errorCode: 'RULE_CHANGED' };
      }
      if (persistTask && taskId) {
        const queued = await mutateTrackingState(async (state) => {
          if (!(await canContinue())) return false;
          const prevTask = state.pendingTasks[taskId];
          const mergedOrigins = Array.from(new Set([
            ...(prevTask?.revision === revision ? prevTask.origins || [] : []),
            ...originsSet
          ]));
          state.pendingTasks[taskId] = {
            taskId,
            ruleId: rule.id,
            revision,
            origins: mergedOrigins,
            trigger,
            attempts: prevTask?.revision === revision ? prevTask.attempts || 0 : 0,
            createdAt: prevTask?.revision === revision ? prevTask.createdAt || Date.now() : Date.now()
          };
          return true;
        }, api);
        if (!queued) {
          return { status: TASK_STATUS.SKIPPED, cacheStatus: CACHE_STATUS.SKIPPED_DISABLED, deletedHistoryCount: 0, errorCode: 'RULE_CHANGED' };
        }
      }

      inFlightRecord.scanStarted = true;

      const result = await executeRuleCleanup(rule, {
        trigger,
        extraOrigins: Array.from(originsSet),
        getLateArrivalState: () => {
          const snapshot = {
            hadLateTrigger: inFlightRecord.hadLateTrigger,
            allExtraOrigins: Array.from(originsSet)
          };
          inFlightRecord.hadLateTrigger = false;
          return snapshot;
        },
        persistRuleMetadata,
        customChrome: api,
        ...cleanerOptions,
        canContinue
      });

      if (taskId) {
        // Check if any tabs for this rule are STILL open right now (e.g. manual clean while browsing, or restored tab)
        const stillOpen = await hasOpenMatchingTab(rule, null);
        await mutateTrackingState((state) => {
          if (state.pendingTasks[taskId]?.revision !== revision) return;
          if (result.errorCode === 'RULE_CHANGED' || result.status === TASK_STATUS.SUCCESS || result.status === TASK_STATUS.SKIPPED
              || (result.status === TASK_STATUS.PARTIAL && result.cacheStatus === CACHE_STATUS.SKIPPED_NO_ORIGINS)) {
            delete state.pendingTasks[taskId];
            if (!stillOpen && state.sessionDirty[rule.id]?.revision === revision) {
              delete state.sessionDirty[rule.id];
            }
          } else {
            // Bounded retry on transient API errors to prevent infinite retry loops across SW wakeups
            const prevTask = state.pendingTasks[taskId];
            if (prevTask) {
              const nextAttempts = (prevTask.attempts || 0) + 1;
              if (nextAttempts >= LIMITS.MAX_TASK_ATTEMPTS) {
                delete state.pendingTasks[taskId];
                if (!stillOpen && state.sessionDirty[rule.id]?.revision === revision) {
                  delete state.sessionDirty[rule.id];
                }
              } else {
                state.pendingTasks[taskId] = {
                  ...prevTask,
                  attempts: nextAttempts,
                  lastAttemptAt: Date.now()
                };
              }
            }
          }
        }, api);
      }

      return result;
    })();

    inFlightRecord.promise = runPromise;
    inFlightByRule.set(dedupeKey, inFlightRecord);
    try {
      return await runPromise;
    } finally {
      inFlightByRule.delete(dedupeKey);
    }
  }

  async function hasOpenMatchingTab(rule, excludeTabId = null) {
    const tabs = await api.tabs.query({});
    for (const tab of tabs) {
      if (excludeTabId !== null && tab.id === excludeTabId) {
        continue;
      }
      const rawUrl = tab.url || tab.pendingUrl || '';
      if (rawUrl && isUrlMatchingRule(rawUrl, rule)) {
        return true;
      }
    }
    return false;
  }

  function recordTabIntoState(state, tab, rules, settings) {
    if (!tab || typeof tab.id !== 'number') return;
    const rawUrl = tab.url || tab.pendingUrl || '';
    const parsed = parseHttpUrl(rawUrl);
    const key = String(tab.id);

    if (!parsed || !settings.globalEnabled) {
      delete state.tabState[key];
      return;
    }

    // Strict privacy minimization (PRIVACY.md):
    // 1. Only track tabs matching a configured rule (never persist unconfigured browsing activity).
    // 2. Store ONLY hostname & scheme://host[:port] origin (never store full URL, path, query, or hash).
    const allConfiguredRules = findMatchingRulesForHostname(parsed.hostname, rules, { onlyEnabled: true });
    if (allConfiguredRules.length === 0) {
      delete state.tabState[key];
      return;
    }

    state.tabState[key] = {
      tabId: tab.id,
      windowId: tab.windowId ?? null,
      origin: parsed.origin,
      hostname: parsed.hostname,
      ruleRevisions: Object.fromEntries(allConfiguredRules.filter((rule) => rule.enabled)
        .map((rule) => [rule.id, getRuleRevision(rule)])),
      updatedAt: Date.now()
    };

    for (const rule of allConfiguredRules) {
      if (!rule.enabled) continue;
      if (rule.cleanCache && validateOriginForRule(parsed.origin, rule)) {
        const list = Array.isArray(state.observedOrigins[rule.id]) ? state.observedOrigins[rule.id] : [];
        if (!list.includes(parsed.origin)) {
          state.observedOrigins[rule.id] = [...list, parsed.origin].slice(-LIMITS.MAX_ORIGINS_PER_RULE);
        }
      }
      if (settings.modeBrowserClose) state.sessionDirty[rule.id] = {
        ruleId: rule.id,
        revision: getRuleRevision(rule),
        markedAt: Date.now()
      };
    }
  }

  /**
   * Initializes tracking state and performs startup recovery if this is a fresh browser boot
   * (or resumes interrupted mid-flight tasks if SW woke up within the same browser session).
   */
  async function initializeInternal() {
    await migrateCleanupLogs(api);
    const [{ isFreshBrowserBoot }, settings, rules, openTabs] = await Promise.all([
      checkAndMarkBrowserSessionBoot(api),
      getSettings(api),
      getRules(api),
      api.tabs.query({}).catch(() => [])
    ]);

    const rulesById = new Map(rules.map((r) => [r.id, r]));

    if (isFreshBrowserBoot) {
      // Fresh browser startup (after normal exit, Cmd+Q, or crash/kill -9)
      const compensationTargets = await mutateTrackingState((state) => {
        const extraOriginsByRuleId = new Map();
        const ruleIdsToCompensate = new Map();
        for (const [taskId, task] of Object.entries(state.pendingTasks || {})) {
          const rule = rulesById.get(task?.ruleId);
          if (!rule?.enabled || task.revision !== getRuleRevision(rule) || (task.attempts || 0) >= LIMITS.MAX_TASK_ATTEMPTS) {
            delete state.pendingTasks[taskId];
            continue;
          }
          ruleIdsToCompensate.set(rule.id, task.trigger === TRIGGER_REASONS.BROWSER_CLOSE
            ? TRIGGER_REASONS.STARTUP_COMPENSATION : task.trigger);
          extraOriginsByRuleId.set(rule.id, [...(task.origins || [])]);
        }
        if (settings.modeBrowserClose) {
          for (const [id, dirty] of Object.entries(state.sessionDirty || {})) {
            const rule = rulesById.get(id);
            if (rule?.enabled && dirty?.revision === getRuleRevision(rule)) {
              if (!ruleIdsToCompensate.has(id)) ruleIdsToCompensate.set(id, TRIGGER_REASONS.STARTUP_COMPENSATION);
            }
          }
        }

        // Rebuild current session tabState & sessionDirty cleanly from open/restored tabs
        state.tabState = {};
        state.sessionDirty = {};
        for (const tab of openTabs) {
          recordTabIntoState(state, tab, rules, settings);
        }

        const targets = [];
        const now = Date.now();
        for (const [ruleId, originalTrigger] of ruleIdsToCompensate) {
          const rule = rulesById.get(ruleId);
          const taskId = makeTaskId(ruleId);
          if (rule && rule.enabled) {
            const revision = getRuleRevision(rule);
            const extraOrigins = extraOriginsByRuleId.get(ruleId) || [];
            const trigger = originalTrigger || TRIGGER_REASONS.STARTUP_COMPENSATION;
            targets.push({ rule, extraOrigins, trigger });
            // Atomically persist compensation tasks inside this same lock transaction
            // so nothing is lost if the browser closes again mid-startup
            if (settings.globalEnabled) {
              const prevTask = state.pendingTasks[taskId];
              state.pendingTasks[taskId] = {
                taskId,
                ruleId: rule.id,
                revision,
                origins: Array.from(new Set([...(prevTask?.origins || []), ...extraOrigins])),
                trigger,
                attempts: prevTask?.attempts || 0,
                createdAt: prevTask?.createdAt || now
              };
            }
          } else {
            delete state.pendingTasks[taskId];
          }
        }
        return targets;
      }, api);

      // Respect Global Pause strictly: NO automatic cleanup when globalEnabled is false
      if (settings.globalEnabled && compensationTargets.length > 0) {
        for (const target of compensationTargets) {
          await scheduleRuleCleanup(target.rule, {
            trigger: target.trigger,
            extraOrigins: target.extraOrigins,
            persistTask: true
          });
        }
      }
    } else {
      // Service Worker woke up after idle termination within the SAME running browser session.
      // IMPORTANT: Do NOT delete missing tabState entries here so an incoming `tabs.onRemoved` event
      // that caused this wakeup can still read the closed tab's last hostname/origin!
      const interruptedTasks = await mutateTrackingState((state) => {
        for (const tab of openTabs) {
          recordTabIntoState(state, tab, rules, settings);
        }
        const activePending = [];
        for (const [taskId, task] of Object.entries(state.pendingTasks || {})) {
          const rule = rulesById.get(task?.ruleId);
          if (!rule?.enabled || task.revision !== getRuleRevision(rule) || (task.attempts || 0) >= LIMITS.MAX_TASK_ATTEMPTS) {
            delete state.pendingTasks[taskId];
          } else {
            activePending.push(task);
          }
        }
        return activePending;
      }, api);

      if (settings.globalEnabled && interruptedTasks.length > 0) {
        for (const task of interruptedTasks) {
          const rule = rulesById.get(task.ruleId);
          if (rule && rule.enabled) {
            await scheduleRuleCleanup(rule, {
              trigger: task.trigger || TRIGGER_REASONS.STARTUP_COMPENSATION,
              extraOrigins: task.origins || [],
              persistTask: true
            });
          }
        }
      }
    }
  }

  function ensureReady() {
    if (!readyPromise) {
      readyPromise = initializeInternal().catch((err) => {
        readyPromise = null;
        throw err;
      });
    }
    return readyPromise;
  }

  async function handleTabCreated(tab) {
    await ensureReady();
    if (!tab || typeof tab.id !== 'number') return;
    await mutateTrackingState(async (state) => {
      const [rules, settings] = await Promise.all([getRules(api), getSettings(api)]);
      recordTabIntoState(state, tab, rules, settings);
    }, api);
  }

  async function handleTabUpdated(tabId, changeInfo, tab) {
    await ensureReady();
    // Only react when URL changes or page finishes/starts loading
    if (!changeInfo?.url && changeInfo?.status !== 'loading' && changeInfo?.status !== 'complete') {
      return;
    }

    const candidateUrl = changeInfo?.url || tab?.url || tab?.pendingUrl || '';
    // Do not wipe existing tab tracking during an initial 'loading' event before any URL is available
    if (!candidateUrl && changeInfo?.status === 'loading') {
      return;
    }

    const [settings, rules] = await Promise.all([
      getSettings(api),
      getRules(api)
    ]);

    const prevRecord = await mutateTrackingState((state) => {
      const prev = state.tabState[String(tabId)] || null;
      const mergedTab = {
        id: tabId,
        windowId: tab?.windowId ?? prev?.windowId ?? null,
        url: candidateUrl
      };
      recordTabIntoState(state, mergedTab, rules, settings);
      return prev;
    }, api);

    // Mode B: Clean when leaving a configured site in this tab (if no other open tab still visits it)
    if (!settings.globalEnabled || !settings.modeLeaveSite || !prevRecord?.hostname) {
      return;
    }

    // Only trigger domain leave when committed URL actually moved away from previous hostname
    const nextParsed = parseHttpUrl(candidateUrl);
    if (nextParsed && nextParsed.hostname === prevRecord.hostname) {
      return;
    }

    const prevRules = findMatchingRulesForHostname(prevRecord.hostname, rules, { onlyEnabled: true });
    for (const rule of prevRules) {
      if (prevRecord.ruleRevisions?.[rule.id] !== getRuleRevision(rule)) continue;
      // If user navigated from example.com to sub.example.com and rule has includeSubdomains=true, still on same rule!
      if (nextParsed && isUrlMatchingRule(nextParsed.url, rule)) {
        continue;
      }
      const otherTabOpen = await hasOpenMatchingTab(rule, tabId);
      if (!otherTabOpen) {
        await scheduleRuleCleanup(rule, {
          trigger: TRIGGER_REASONS.DOMAIN_LEAVE,
          extraOrigins: prevRecord.origin ? [prevRecord.origin] : [],
          persistTask: true
        });
      }
    }
  }

  async function handleTabReplaced(addedTabId, removedTabId) {
    await ensureReady();
    let newTab = null;
    try {
      newTab = await api.tabs.get(addedTabId);
    } catch {
      newTab = null;
    }
    await mutateTrackingState(async (state) => {
      const [rules, settings] = await Promise.all([getRules(api), getSettings(api)]);
      delete state.tabState[String(removedTabId)];
      if (newTab) {
        recordTabIntoState(state, newTab, rules, settings);
      }
    }, api);
  }

  async function handleTabRemoved(tabId) {
    await ensureReady();
    const closedRecord = await mutateTrackingState((state) => {
      const key = String(tabId);
      const prev = state.tabState[key] || null;
      delete state.tabState[key];
      return prev;
    }, api);

    if (!closedRecord?.hostname) {
      return;
    }

    const [settings, rules] = await Promise.all([
      getSettings(api),
      getRules(api)
    ]);

    if (!settings.globalEnabled) {
      return;
    }

    const matchingRules = findMatchingRulesForHostname(closedRecord.hostname, rules, { onlyEnabled: true });
    if (matchingRules.length === 0) {
      return;
    }

    for (const rule of matchingRules) {
      if (closedRecord.ruleRevisions?.[rule.id] !== getRuleRevision(rule)) continue;
      const otherTabOpen = await hasOpenMatchingTab(rule, tabId);
      if (otherTabOpen) {
        continue;
      }

      if (settings.modeCloseLastTab) {
        await scheduleRuleCleanup(rule, {
          trigger: TRIGGER_REASONS.TAB_CLOSE,
          extraOrigins: closedRecord.origin ? [closedRecord.origin] : [],
          persistTask: true
        });
      }
    }
  }

  async function handleWindowRemoved(_windowId) {
    await ensureReady();
    const [settings, rules, remainingWindows] = await Promise.all([
      getSettings(api),
      getRules(api),
      api.windows.getAll().catch(() => null)
    ]);

    if (!settings.globalEnabled || !settings.modeBrowserClose) {
      return;
    }

    // When the last Chrome window closes, immediately flush all session-dirty enabled rules
    if (remainingWindows?.length === 0) {
      const rulesById = new Map(rules.map((r) => [r.id, r]));
      const dirtyRules = await mutateTrackingState((state) => Object.entries(state.sessionDirty || {}), api);

      for (const [ruleId, dirty] of dirtyRules) {
        const rule = rulesById.get(ruleId);
        if (rule?.enabled && dirty?.revision === getRuleRevision(rule)) {
          await scheduleRuleCleanup(rule, {
            trigger: TRIGGER_REASONS.BROWSER_CLOSE,
            persistTask: true
          });
        }
      }
    }
  }

  async function syncOpenTabs() {
    const openTabs = await api.tabs.query({}).catch(() => []);
    await mutateTrackingState(async (state) => {
      const [rules, settings] = await Promise.all([getRules(api), getSettings(api)]);
      const active = new Set(rules.filter((rule) => rule.enabled).map((rule) => rule.id));
      for (const [key, record] of Object.entries(state.tabState)) {
        if (!settings.globalEnabled || !Object.keys(record.ruleRevisions || {}).some((id) => active.has(id))) delete state.tabState[key];
      }
      for (const tab of openTabs) {
        recordTabIntoState(state, tab, rules, settings);
      }
    }, api);
  }

  async function handleRuntimeStartup() {
    // Wait for any in-flight initial boot check to settle before re-evaluating session state
    if (readyPromise) {
      await readyPromise.catch(() => {});
    }
    readyPromise = null;
    await ensureReady();
  }

  async function handleMessage(message) {
    await ensureReady();
    const type = message?.type;

    if (type === 'SC_PING') {
      const settings = await getSettings(api);
      return { ok: true, settings };
    }

    if (type === 'SC_CLEAN_RULE') {
      const rules = await getRules(api);
      const rule = rules.find((r) => r.id === message.ruleId);
      if (!rule) {
        return { ok: false, errorCode: 'RULE_NOT_FOUND' };
      }
      if (message.expectedRevision !== undefined && message.expectedRevision !== getRuleRevision(rule)) return { ok: false, errorCode: 'RULE_CHANGED' };
      const extraOrigins = message.extraOrigin ? [message.extraOrigin] : [];
      const result = await scheduleRuleCleanup(rule, {
        trigger: message.trigger === TRIGGER_REASONS.MANUAL_CURRENT
          ? TRIGGER_REASONS.MANUAL_CURRENT : TRIGGER_REASONS.MANUAL_RULE,
        extraOrigins,
        persistTask: true,
        persistRuleMetadata: true
      });
      return { ok: true, result };
    }

    if (type === 'SC_CLEAN_ADHOC_SITE') {
      if (typeof message.domain !== 'string' || !['includeSubdomains', 'cleanHistory', 'cleanCache'].every((key) => typeof message[key] === 'boolean')) {
        return { ok: false, errorCode: 'CLEANUP_FAILED' };
      }
      const norm = normalizeDomainInput(message.domain);
      if (!norm.valid) {
        return { ok: false, errorCode: norm.errorCode };
      }
      if (!isRuleScopeAllowed(norm.domain, Boolean(message.includeSubdomains))) {
        return { ok: false, errorCode: 'PUBLIC_SUFFIX_SUBDOMAINS' };
      }
      const cleanHistory = Boolean(message.cleanHistory);
      const cleanCache = Boolean(message.cleanCache);
      if (!cleanHistory && !cleanCache) {
        return { ok: false, errorCode: 'NO_CLEAN_TARGET_SELECTED' };
      }
      const adhocRule = {
        id: null,
        domain: norm.domain,
        enabled: true,
        includeSubdomains: Boolean(message.includeSubdomains),
        cleanHistory,
        cleanCache
      };
      const extraOrigins = message.origin ? [message.origin] : [];
      const result = await scheduleRuleCleanup(adhocRule, {
        trigger: TRIGGER_REASONS.MANUAL_CURRENT,
        extraOrigins,
        persistTask: false,
        persistRuleMetadata: false
      });
      return { ok: true, result };
    }

    if (type === 'SC_CLEAN_ALL_RULES') {
      const rules = await getRules(api);
      const enabledRules = rules.filter((r) => r.enabled);
      if (enabledRules.length === 0) {
        return { ok: false, errorCode: 'NO_ENABLED_RULES' };
      }

      let totalDeletedHistory = 0;
      let successCount = 0;
      let partialOrFailedCount = 0;
      let skippedCount = 0;

      for (const rule of enabledRules) {
        const res = await scheduleRuleCleanup(rule, {
          trigger: TRIGGER_REASONS.MANUAL_ALL_RULES,
          persistTask: true,
          persistRuleMetadata: true
        });
        totalDeletedHistory += res.deletedHistoryCount || 0;
        if (res.status === TASK_STATUS.SUCCESS) {
          successCount += 1;
        } else if (res.status === TASK_STATUS.SKIPPED) {
          skippedCount += 1;
        } else {
          partialOrFailedCount += 1;
        }
      }

      return {
        ok: true,
        summary: {
          totalRules: enabledRules.length,
          successCount,
          partialOrFailedCount,
          skippedCount,
          totalDeletedHistory
        }
      };
    }

    if (type === 'SC_SYNC_TABS') {
      await syncOpenTabs();
      return { ok: true };
    }

    return { ok: false, error: 'Unsupported message type' };
  }

  function registerListeners() {
    api.runtime.onStartup.addListener(() =>
      handleRuntimeStartup().catch((err) => console.error('[SiteCleaner] onStartup error:', err))
    );
    api.tabs.onCreated.addListener((tab) =>
      handleTabCreated(tab).catch((err) => console.error('[SiteCleaner] onCreated error:', err))
    );
    api.tabs.onUpdated.addListener((tabId, changeInfo, tab) =>
      handleTabUpdated(tabId, changeInfo, tab).catch((err) => console.error('[SiteCleaner] onUpdated error:', err))
    );
    api.tabs.onReplaced.addListener((addedTabId, removedTabId) =>
      handleTabReplaced(addedTabId, removedTabId).catch((err) => console.error('[SiteCleaner] onReplaced error:', err))
    );
    api.tabs.onRemoved.addListener((tabId, removeInfo) =>
      handleTabRemoved(tabId, removeInfo).catch((err) => console.error('[SiteCleaner] onRemoved error:', err))
    );
    api.windows.onRemoved.addListener((windowId) =>
      handleWindowRemoved(windowId).catch((err) => console.error('[SiteCleaner] windows.onRemoved error:', err))
    );
    api.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName === 'local' && (changes?.[STORAGE_KEYS.RULES] ||
          changes?.[STORAGE_KEYS.SETTINGS]?.oldValue?.globalEnabled !== changes?.[STORAGE_KEYS.SETTINGS]?.newValue?.globalEnabled ||
          changes?.[STORAGE_KEYS.SETTINGS]?.oldValue?.modeBrowserClose !== changes?.[STORAGE_KEYS.SETTINGS]?.newValue?.modeBrowserClose)) {
        ensureReady()
          .then(() => syncOpenTabs())
          .catch((err) => console.error('[SiteCleaner] rules sync error:', err));
      }
    });
    api.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (sender?.id !== api.runtime.id || !sender.url ||
          !['popup/popup.html', 'options/options.html'].some((path) => sender.url === api.runtime.getURL(path))) {
        sendResponse({ ok: false, errorCode: 'CLEANUP_FAILED' });
        return false;
      }
      handleMessage(message)
        .then((res) => sendResponse(res))
        .catch(() => sendResponse({ ok: false, errorCode: 'CLEANUP_FAILED' }));
      return true;
    });
  }

  return {
    ensureReady,
    scheduleRuleCleanup,
    handleTabCreated,
    handleTabUpdated,
    handleTabReplaced,
    handleTabRemoved,
    handleWindowRemoved,
    handleRuntimeStartup,
    handleMessage,
    registerListeners
  };
}
