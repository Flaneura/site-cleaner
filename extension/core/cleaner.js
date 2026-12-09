import {
  CACHE_STATUS,
  LIMITS,
  TASK_STATUS
} from './constants.js';
import {
  isHostnameMatchingRule,
  isValidRuleHostname,
  isRuleScopeAllowed,
  normalizeDomainInput,
  parseHttpUrl,
  validateOriginForRule
} from './domain.js';
import {
  getObservedOriginsForRule,
  getRuleRevision,
  markRuleCleaned,
  pruneObservedOriginsForRule,
  recordCleanupResult
} from './storage.js';

const DELETE_CONCURRENCY = 20;

/**
 * Validates that a rule object is safe to execute against.
 * Fail-closed: any ambiguity immediately aborts before touching browser APIs.
 */
export function assertSafeRule(rule) {
  if (!rule || typeof rule !== 'object' || typeof rule.domain !== 'string') {
    return { ok: false, reason: 'Invalid rule object' };
  }
  const norm = normalizeDomainInput(rule.domain);
  if (!norm.valid || norm.domain !== rule.domain || !isValidRuleHostname(rule.domain)) {
    return { ok: false, reason: 'Malformed or non-canonical rule domain' };
  }
  if (!isRuleScopeAllowed(rule.domain, rule.includeSubdomains)) {
    return { ok: false, reason: 'Public suffix cannot include subdomains' };
  }
  return { ok: true };
}

/**
 * Scans Chrome history across all time (`startTime: 0`) using cursor pagination (`endTime`),
 * overcoming the default 24-hour window and 100-item `maxResults` limit of `chrome.history.search`.
 *
 * Returns strictly matching URLs (exact strings from HistoryItem) and their canonical HTTP(S) origins.
 */
export async function scanMatchingHistoryForRule(
  rule,
  {
    customChrome,
    batchSize = LIMITS.HISTORY_SEARCH_BATCH_SIZE,
    maxPages = LIMITS.MAX_HISTORY_PAGES
  } = {}
) {
  const api = customChrome || globalThis.chrome;
  const safety = assertSafeRule(rule);
  if (!safety.ok) {
    throw new Error(`Fail-closed history scan aborted: ${safety.reason}`);
  }

  const inspectedUrls = new Set();
  const matchedUrls = new Set();
  const discoveredOrigins = new Set();

  let cursorEndTime = Date.now() + 60_000;
  let scanComplete = false;
  let skippedTimestamp = false;

  for (let page = 0; page < maxPages; page += 1) {
    const items = await api.history.search({
      text: rule.domain,
      startTime: 0,
      endTime: cursorEndTime,
      maxResults: batchSize
    });

    if (!Array.isArray(items)) throw new Error('Invalid history response');
    if (items.length === 0) {
      scanComplete = !skippedTimestamp;
      break;
    }

    let minVisitTime = Infinity;
    let newUnseenInBatch = 0;

    for (const item of items) {
      if (typeof item?.lastVisitTime === 'number' && item.lastVisitTime < minVisitTime) {
        minVisitTime = item.lastVisitTime;
      }

      const rawUrl = item?.url;
      if (typeof rawUrl !== 'string' || !rawUrl) {
        continue;
      }

      if (!inspectedUrls.has(rawUrl)) {
        inspectedUrls.add(rawUrl);
        newUnseenInBatch += 1;

        const parsed = parseHttpUrl(rawUrl);
        if (parsed && isHostnameMatchingRule(parsed.hostname, rule)) {
          matchedUrls.add(rawUrl);
          if (validateOriginForRule(parsed.origin, rule)) {
            discoveredOrigins.add(parsed.origin);
          }
        }
      }
    }

    if (items.length < batchSize || minVisitTime === Infinity) {
      scanComplete = items.length < batchSize && !skippedTimestamp;
      break;
    }

    if (newUnseenInBatch === 0) {
      // Every item in this full page had the exact same timestamp and was already inspected
      skippedTimestamp = true;
      const nextEnd = minVisitTime - 0.001;
      if (nextEnd < 0) break;
      cursorEndTime = nextEnd;
    } else {
      cursorEndTime = minVisitTime;
    }
  }

  return {
    matchedUrls: Array.from(matchedUrls),
    discoveredOrigins: Array.from(discoveredOrigins),
    scanComplete
  };
}

async function deleteUrlsInBatches(urls, api, canContinue) {
  let deletedCount = 0;
  const errors = [];

  for (let i = 0; i < urls.length; i += DELETE_CONCURRENCY) {
    if (canContinue && !(await canContinue())) return { deletedCount, errors, cancelled: true };
    const slice = urls.slice(i, i + DELETE_CONCURRENCY);
    const settled = await Promise.allSettled(
      slice.map((url) => api.history.deleteUrl({ url }))
    );
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        deletedCount += 1;
      } else {
        errors.push(item.reason?.message || String(item.reason));
      }
    }
  }

  return { deletedCount, errors };
}

/**
 * Deletes all browsing history entries strictly matching `rule`.
 * Never calls `deleteAll()`, `deleteRange()`, or `browsingData.removeHistory()`.
 */
export async function cleanHistoryForRule(
  rule,
  {
    prefetchedUrls = null,
    canContinue,
    customChrome,
    batchSize = LIMITS.HISTORY_SEARCH_BATCH_SIZE,
    maxPages = LIMITS.MAX_HISTORY_PAGES
  } = {}
) {
  const api = customChrome || globalThis.chrome;
  const safety = assertSafeRule(rule);
  if (!safety.ok) {
    return {
      ok: false,
      deletedCount: 0,
      discoveredOrigins: [],
      errorMessage: `Fail-closed: ${safety.reason}`
    };
  }

  let totalDeleted = 0;
  let discoveredOrigins = [];
  try {
    let urlsToDelete = prefetchedUrls;

    if (!Array.isArray(urlsToDelete)) {
      const scan = await scanMatchingHistoryForRule(rule, { customChrome: api, batchSize, maxPages });
      urlsToDelete = scan.matchedUrls;
      discoveredOrigins = scan.discoveredOrigins;
    }

    // Re-validate pre-fetched candidates at the deletion boundary as well.
    urlsToDelete = urlsToDelete.filter((url) => {
      const parsed = parseHttpUrl(url);
      return parsed && isHostnameMatchingRule(parsed.hostname, rule);
    });
    const firstPass = await deleteUrlsInBatches(urlsToDelete, api, canContinue);
    totalDeleted = firstPass.deletedCount;
    const allErrors = [...firstPass.errors];
    let cancelled = Boolean(firstPass.cancelled);

    // Verification pass in case >batchSize entries shared an identical millisecond timestamp
    let verifiedComplete = false;
    if (!cancelled && firstPass.errors.length === 0) {
      const verifyScan = await scanMatchingHistoryForRule(rule, {
        customChrome: api,
        batchSize,
        maxPages: Math.max(2, Math.floor(maxPages / 4))
      });
      for (const origin of verifyScan.discoveredOrigins) {
        if (!discoveredOrigins.includes(origin)) {
          discoveredOrigins.push(origin);
        }
      }
      if (verifyScan.matchedUrls.length > 0) {
        const secondPass = await deleteUrlsInBatches(verifyScan.matchedUrls, api, canContinue);
        cancelled = Boolean(secondPass.cancelled);
        totalDeleted += secondPass.deletedCount;
        allErrors.push(...secondPass.errors);
      }
      if (!cancelled && allErrors.length === 0) {
        const finalScan = verifyScan.matchedUrls.length === 0 ? verifyScan : await scanMatchingHistoryForRule(rule, {
          customChrome: api, batchSize, maxPages: Math.max(2, Math.floor(maxPages / 4))
        });
        verifiedComplete = finalScan.scanComplete && finalScan.matchedUrls.length === 0;
        for (const origin of finalScan.discoveredOrigins) if (!discoveredOrigins.includes(origin)) discoveredOrigins.push(origin);
      }
    }

    return {
      ok: !cancelled && allErrors.length === 0 && verifiedComplete,
      cancelled,
      deletedCount: totalDeleted,
      discoveredOrigins,
      errorMessage: allErrors.length > 0 ? allErrors[0] : (!verifiedComplete && !cancelled ? 'History verification incomplete' : null)
    };
  } catch (err) {
    return {
      ok: false,
      deletedCount: totalDeleted,
      discoveredOrigins,
      errorMessage: err?.message || String(err)
    };
  }
}

/**
 * Cleans HTTP Cache ONLY (`{ cache: true }`) for strictly validated, non-empty target origins.
 * Fail-closed guarantees:
 * 1. Never executes if `origins` is empty.
 * 2. Every origin is validated against `rule` (`http:` / `https:` + strict hostname match).
 * 3. DataTypeSet is frozen to `{ cache: true }` (never touches cookies, localStorage, indexedDB, cacheStorage, etc.).
 * 4. Never falls back to global cache removal if the API call fails.
 */
export async function cleanHttpCacheForRule(
  rule,
  candidateOrigins = [],
  { customChrome, canContinue } = {}
) {
  const api = customChrome || globalThis.chrome;
  const safety = assertSafeRule(rule);
  if (!safety.ok) {
    return {
      ok: false,
      cacheStatus: CACHE_STATUS.FAILED,
      cleanedOrigins: [],
      errorMessage: `Fail-closed: ${safety.reason}`
    };
  }

  if (!rule.cleanCache) {
    return {
      ok: true,
      cacheStatus: CACHE_STATUS.SKIPPED_DISABLED,
      cleanedOrigins: [],
      errorMessage: null
    };
  }

  const uniqueValidOrigins = [];
  const seen = new Set();
  for (const origin of candidateOrigins) {
    if (typeof origin === 'string' && !seen.has(origin) && validateOriginForRule(origin, rule)) {
      seen.add(origin);
      uniqueValidOrigins.push(origin);
    }
  }

  if (uniqueValidOrigins.length === 0) {
    return {
      ok: true,
      cacheStatus: CACHE_STATUS.SKIPPED_NO_ORIGINS,
      cleanedOrigins: [],
      errorMessage: null
    };
  }

  const removalOptions = Object.freeze({
    origins: Object.freeze([...uniqueValidOrigins])
  });
  const dataToRemove = Object.freeze({
    cache: true
  });

  // Explicit runtime fail-closed guard
  if (!Array.isArray(removalOptions.origins) || removalOptions.origins.length === 0) {
    return {
      ok: false,
      cacheStatus: CACHE_STATUS.FAILED,
      cleanedOrigins: [],
      errorMessage: 'Fail-closed: target origins cannot be empty'
    };
  }
  if (Object.keys(dataToRemove).length !== 1 || dataToRemove.cache !== true) {
    return {
      ok: false,
      cacheStatus: CACHE_STATUS.FAILED,
      cleanedOrigins: [],
      errorMessage: 'Fail-closed: forbidden DataTypeSet'
    };
  }

  try {
    if (canContinue && !(await canContinue())) {
      return { ok: false, cancelled: true, cacheStatus: CACHE_STATUS.SKIPPED_DISABLED, cleanedOrigins: [], errorMessage: null };
    }
    await api.browsingData.remove(removalOptions, dataToRemove);
    return {
      ok: true,
      cacheStatus: CACHE_STATUS.CLEANED,
      cleanedOrigins: uniqueValidOrigins,
      errorMessage: null
    };
  } catch (err) {
    // NEVER degrade to global cache cleanup on error
    return {
      ok: false,
      cacheStatus: CACHE_STATUS.FAILED,
      cleanedOrigins: [],
      errorMessage: err?.message || String(err)
    };
  }
}

/**
 * Collects currently open tab origins matching `rule` across all browser windows.
 */
async function getOpenMatchingOrigins(rule, api) {
  try {
    const tabs = await api.tabs.query({});
    const origins = [];
    for (const tab of tabs) {
      const parsed = parseHttpUrl(tab?.url || tab?.pendingUrl || '');
      if (parsed && validateOriginForRule(parsed.origin, rule)) {
        origins.push(parsed.origin);
      }
    }
    return origins;
  } catch {
    return [];
  }
}

/**
 * Executes a complete cleanup pipeline (History + HTTP Cache) for a single rule
 * (either a stored rule or a validated one-time ad-hoc rule), updates metadata, and writes sanitized log.
 */
export async function executeRuleCleanup(
  rule,
  {
    trigger,
    extraOrigins = [],
    getLateArrivalState = null,
    canContinue,
    persistRuleMetadata = true,
    customChrome,
    batchSize = LIMITS.HISTORY_SEARCH_BATCH_SIZE,
    maxPages = LIMITS.MAX_HISTORY_PAGES
  } = {}
) {
  const api = customChrome || globalThis.chrome;
  const safety = assertSafeRule(rule);
  if (!safety.ok) {
    const failedLog = await recordCleanupResult({
      domain: rule?.domain || 'unknown',
      trigger: trigger || 'unknown',
      deletedHistoryCount: 0,
      cacheStatus: CACHE_STATUS.FAILED,
      status: TASK_STATUS.FAILED,
      errorCode: 'UNSAFE_RULE'
    }, api);
    return failedLog;
  }

  if (!rule.cleanHistory && !rule.cleanCache) {
    const skippedLog = await recordCleanupResult({
      domain: rule.domain,
      trigger: trigger || 'unknown',
      deletedHistoryCount: 0,
      cacheStatus: CACHE_STATUS.SKIPPED_DISABLED,
      status: TASK_STATUS.SKIPPED,
      errorMessage: null
    }, api);
    return skippedLog;
  }

  async function cancelled(deletedHistoryCount = 0, cacheStatus = CACHE_STATUS.SKIPPED_DISABLED) {
    return recordCleanupResult({ domain: rule.domain, trigger, status: deletedHistoryCount > 0 || cacheStatus === CACHE_STATUS.CLEANED
      ? TASK_STATUS.PARTIAL : TASK_STATUS.SKIPPED, cacheStatus, deletedHistoryCount, errorCode: 'RULE_CHANGED' }, api);
  }
  if (canContinue && !(await canContinue())) return cancelled();

  let scanResult = { matchedUrls: [], discoveredOrigins: [] };
  let historyScanError = null;

  // When History cleanup is disabled (Cache-only rule), cap origin-discovery history scan
  // to avoid scanning hundreds of thousands of retained history entries on every tab close.
  const scanBatchSize = rule.cleanHistory
    ? batchSize
    : Math.min(batchSize, LIMITS.ORIGIN_DISCOVERY_BATCH_SIZE);
  const scanMaxPages = rule.cleanHistory
    ? maxPages
    : Math.min(maxPages, LIMITS.ORIGIN_DISCOVERY_MAX_PAGES);

  try {
    scanResult = await scanMatchingHistoryForRule(rule, {
      customChrome: api,
      batchSize: scanBatchSize,
      maxPages: scanMaxPages
    });
  } catch (err) {
    historyScanError = err?.message || String(err);
  }

  const [storedOrigins, openTabOrigins] = await Promise.all([
    rule.id ? getObservedOriginsForRule(rule, api) : Promise.resolve([]),
    getOpenMatchingOrigins(rule, api)
  ]);

  const candidateOrigins = [
    ...storedOrigins,
    ...openTabOrigins,
    ...extraOrigins,
    ...scanResult.discoveredOrigins
  ];

  // Step 1: History cleanup
  let historyOk = true;
  let deletedHistoryCount = 0;

  if (rule.cleanHistory) {
    if (historyScanError) {
      historyOk = false;
    } else {
      const histRes = await cleanHistoryForRule(rule, {
        prefetchedUrls: scanResult.matchedUrls,
        canContinue,
        customChrome: api,
        batchSize,
        maxPages
      });
      if (histRes.cancelled) return cancelled(histRes.deletedCount);
      historyOk = histRes.ok;
      deletedHistoryCount = histRes.deletedCount;
      for (const origin of histRes.discoveredOrigins) {
        if (!candidateOrigins.includes(origin)) {
          candidateOrigins.push(origin);
        }
      }
    }
  }

  // Step 2: HTTP Cache cleanup
  let cacheRes = await cleanHttpCacheForRule(rule, candidateOrigins, { customChrome: api, canContinue });
  if (cacheRes.cancelled) return cancelled(deletedHistoryCount);

  // Step 2b: If a concurrent trigger arrived mid-flight while Steps 1-2 were executing,
  // sweep any newly committed history entries or late origins within this same run & single log entry.
  if (typeof getLateArrivalState === 'function') {
    const lateState = getLateArrivalState();
    if (lateState?.hadLateTrigger) {
      const lateOrigins = Array.isArray(lateState.allExtraOrigins) ? lateState.allExtraOrigins : [];
      if (rule.cleanHistory && historyOk) {
        const lateHistRes = await cleanHistoryForRule(rule, {
          canContinue,
          customChrome: api,
          batchSize: Math.min(batchSize, LIMITS.ORIGIN_DISCOVERY_BATCH_SIZE),
          maxPages: 2
        });
        deletedHistoryCount += lateHistRes.deletedCount;
        if (lateHistRes.cancelled) return cancelled(deletedHistoryCount, cacheRes.cacheStatus);
        if (!lateHistRes.ok) {
          historyOk = false;
        }
        for (const origin of lateHistRes.discoveredOrigins) {
          if (!lateOrigins.includes(origin)) lateOrigins.push(origin);
        }
      }

      if (rule.cleanCache) {
        const alreadyCleaned = new Set(cacheRes.cleanedOrigins);
        const uncleanedLateOrigins = lateOrigins.filter((o) => !alreadyCleaned.has(o));
        if (uncleanedLateOrigins.length > 0) {
          const lateCacheRes = await cleanHttpCacheForRule(rule, uncleanedLateOrigins, { customChrome: api, canContinue });
          if (lateCacheRes.cancelled) return cancelled(deletedHistoryCount, cacheRes.cacheStatus);
          if (lateCacheRes.ok && lateCacheRes.cleanedOrigins.length > 0) {
            cacheRes = {
              ok: cacheRes.ok,
              cacheStatus: cacheRes.ok ? CACHE_STATUS.CLEANED : CACHE_STATUS.FAILED,
              cleanedOrigins: [...cacheRes.cleanedOrigins, ...lateCacheRes.cleanedOrigins],
              errorMessage: cacheRes.errorMessage
            };
          } else if (!lateCacheRes.ok) {
            cacheRes = {
              ok: false,
              cacheStatus: CACHE_STATUS.FAILED,
              cleanedOrigins: cacheRes.cleanedOrigins,
              errorMessage: cacheRes.errorMessage || lateCacheRes.errorMessage
            };
          }
        }
      }
    }
  }

  if (canContinue && !(await canContinue())) return cancelled(deletedHistoryCount, cacheRes.cacheStatus);
  if (cacheRes.ok && cacheRes.cleanedOrigins.length > 0 && rule.id && persistRuleMetadata) {
    // Keep origins that are still open in active tabs; prune closed cleaned origins
    await pruneObservedOriginsForRule(rule.id, cacheRes.cleanedOrigins, openTabOrigins, api);
  }

  // Compute overall status accurately
  const enabledStepsCount = (rule.cleanHistory ? 1 : 0) + (rule.cleanCache ? 1 : 0);
  const succeededStepsCount = (rule.cleanHistory && historyOk ? 1 : 0)
    + (rule.cleanCache && cacheRes.ok && cacheRes.cacheStatus === CACHE_STATUS.CLEANED ? 1 : 0);
  const hasFailure = (rule.cleanHistory && !historyOk) || (rule.cleanCache && !cacheRes.ok);

  let overallStatus;
  if (succeededStepsCount === enabledStepsCount) {
    overallStatus = TASK_STATUS.SUCCESS;
  } else if (succeededStepsCount > 0 || deletedHistoryCount > 0) {
    overallStatus = TASK_STATUS.PARTIAL;
  } else {
    overallStatus = hasFailure ? TASK_STATUS.FAILED : TASK_STATUS.SKIPPED;
  }

  const errorCode = !historyOk && !cacheRes.ok ? 'HISTORY_AND_CACHE_FAILED'
    : !historyOk ? 'HISTORY_FAILED' : !cacheRes.ok ? 'CACHE_FAILED' : null;
  const finishedAt = Date.now();

  if (rule.id && persistRuleMetadata && overallStatus !== TASK_STATUS.SKIPPED) {
    await markRuleCleaned(rule.id, overallStatus, finishedAt, api, getRuleRevision(rule));
  }

  const logEntry = await recordCleanupResult({
    timestamp: finishedAt,
    domain: rule.domain,
    trigger: trigger || 'unknown',
    deletedHistoryCount,
    cacheStatus: cacheRes.cacheStatus,
    status: overallStatus,
    errorCode
  }, api);

  return {
    ...logEntry,
    cleanedOriginsCount: cacheRes.cleanedOrigins.length
  };
}
