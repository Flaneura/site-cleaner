import test from 'node:test';
import assert from 'node:assert/strict';

import { CACHE_STATUS, TASK_STATUS, TRIGGER_REASONS } from '../../extension/core/constants.js';
import {
  cleanHttpCacheForRule,
  executeRuleCleanup,
  scanMatchingHistoryForRule
} from '../../extension/core/cleaner.js';
import { addRule, recordObservedOriginsForRules } from '../../extension/core/storage.js';
import { createMockChrome } from '../helpers/mock-chrome.mjs';

test('pagination deletes >batchSize matching history items across multi-day timestamps while preserving similar domains', async () => {
  const now = Date.now();
  const historySeed = [];

  // 45 matching URLs spread across 30 days (way past default 24h window!)
  for (let i = 0; i < 45; i += 1) {
    historySeed.push({
      url: `https://example.com/article/${i}?secret=abc`,
      title: `Example Article ${i}`,
      lastVisitTime: now - i * 24 * 3600 * 1000
    });
  }
  // 15 subdomain URLs (should NOT be deleted when includeSubdomains is false!)
  for (let i = 0; i < 15; i += 1) {
    historySeed.push({
      url: `https://sub.example.com/item/${i}`,
      title: `Sub Item ${i}`,
      lastVisitTime: now - i * 3600 * 1000
    });
  }
  // 25 noise/trap URLs that contain "example.com" in query/host so history.search({text:'example.com'}) returns them!
  for (let i = 0; i < 25; i += 1) {
    historySeed.push({
      url: `https://badexample.com/page/${i}`,
      title: `Bad Example ${i}`,
      lastVisitTime: now - i * 1800 * 1000
    });
    historySeed.push({
      url: `https://www.google.com/search?q=example.com+${i}`,
      title: `Search example.com ${i}`,
      lastVisitTime: now - i * 1500 * 1000
    });
  }

  const mockChrome = createMockChrome({ history: historySeed });
  const { rule } = await addRule({
    domain: 'example.com',
    includeSubdomains: false,
    cleanHistory: true,
    cleanCache: true
  }, mockChrome);

  // Force tiny batchSize=10 to thoroughly exercise multi-page cursor pagination!
  const result = await executeRuleCleanup(rule, {
    trigger: TRIGGER_REASONS.MANUAL_RULE,
    customChrome: mockChrome,
    batchSize: 10
  });

  assert.equal(result.status, TASK_STATUS.SUCCESS);
  assert.equal(result.deletedHistoryCount, 45);
  assert.equal(result.cacheStatus, CACHE_STATUS.CLEANED);

  const remaining = mockChrome.__test.getHistory();
  // All 45 exact example.com URLs must be gone
  assert.equal(remaining.filter((h) => new URL(h.url).hostname === 'example.com').length, 0);
  // All 15 sub.example.com + 25 badexample.com + 25 google search URLs must remain untouched!
  assert.equal(remaining.length, 15 + 25 + 25);

  // Verify browsingData.remove was called ONLY with exact origin and ONLY { cache: true }
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 1);
  assert.deepEqual(mockChrome.__test.calls.browsingDataRemove[0], {
    options: { origins: ['https://example.com'] },
    dataToRemove: { cache: true }
  });

  // Forbidden APIs NEVER called
  assert.equal(mockChrome.__test.calls.historyDeleteAll.length, 0);
  assert.equal(mockChrome.__test.calls.historyDeleteRange.length, 0);
  assert.equal(mockChrome.__test.calls.browsingDataRemoveCache.length, 0);
  assert.equal(mockChrome.__test.calls.browsingDataRemoveHistory.length, 0);
});

test('subdomain mode distinguishes http vs https, subdomains, and custom ports while rejecting unrelated origins', async () => {
  const mockChrome = createMockChrome({
    history: [
      { url: 'http://example.com:8080/dev', lastVisitTime: Date.now() - 5000 },
      { url: 'https://app.example.com:8443/login', lastVisitTime: Date.now() - 3000 },
      { url: 'https://cdn.other-domain.net/bundle.js', lastVisitTime: Date.now() - 2000 }
    ]
  });

  const { rule } = await addRule({
    domain: 'example.com',
    includeSubdomains: true,
    cleanHistory: true,
    cleanCache: true
  }, mockChrome);

  await recordObservedOriginsForRules([rule], 'https://api.example.com', mockChrome);
  // Attempt to sneak in a non-matching origin -> must be ignored
  await recordObservedOriginsForRules([rule], 'https://evil-example.com', mockChrome);

  const result = await executeRuleCleanup(rule, {
    trigger: TRIGGER_REASONS.TAB_CLOSE,
    customChrome: mockChrome
  });

  assert.equal(result.status, TASK_STATUS.SUCCESS);
  assert.equal(result.deletedHistoryCount, 2);
  assert.equal(result.cacheStatus, CACHE_STATUS.CLEANED);

  const removeCall = mockChrome.__test.calls.browsingDataRemove[0];
  assert.deepEqual(
    new Set(removeCall.options.origins),
    new Set([
      'https://api.example.com',
      'http://example.com:8080',
      'https://app.example.com:8443'
    ])
  );
  assert.deepEqual(removeCall.dataToRemove, { cache: true });
});

test('fail-closed: never calls browsingData.remove when origins list is empty, and never degrades to global clean on API failure', async () => {
  const mockChrome = createMockChrome({ history: [] });
  const { rule } = await addRule({
    domain: 'never-visited.org',
    cleanHistory: true,
    cleanCache: true
  }, mockChrome);

  // Case 1: Empty origins -> skips browsingData.remove cleanly
  const emptyRes = await executeRuleCleanup(rule, {
    trigger: TRIGGER_REASONS.MANUAL_RULE,
    customChrome: mockChrome
  });
  assert.equal(emptyRes.status, TASK_STATUS.PARTIAL);
  assert.equal(emptyRes.cacheStatus, CACHE_STATUS.SKIPPED_NO_ORIGINS);
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 0);

  // Case 2: API throws -> reports partial/failed, NEVER calls global removeCache()
  await recordObservedOriginsForRules([rule], 'https://never-visited.org', mockChrome);
  mockChrome.__test.setFailures({ historyDelete: false, browsingDataRemove: true });

  const failRes = await executeRuleCleanup(rule, {
    trigger: TRIGGER_REASONS.MANUAL_RULE,
    customChrome: mockChrome
  });
  assert.equal(failRes.status, TASK_STATUS.PARTIAL);
  assert.equal(failRes.cacheStatus, CACHE_STATUS.FAILED);
  assert.equal(failRes.errorCode, 'CACHE_FAILED');
  assert.equal(failRes.errorMessage, undefined);
  assert.equal(mockChrome.__test.calls.browsingDataRemoveCache.length, 0);

  // Case 3: Malformed rule object -> fail-closed before touching any API
  const badRes = await cleanHttpCacheForRule(
    { domain: '*.bad..domain', cleanCache: true },
    ['https://example.com'],
    { customChrome: mockChrome }
  );
  assert.equal(badRes.ok, false);
  assert.equal(badRes.cacheStatus, CACHE_STATUS.FAILED);

  await assert.rejects(
    () => scanMatchingHistoryForRule({ domain: '' }, { customChrome: mockChrome }),
    /Fail-closed/
  );
});

test('cache-only rule (cleanHistory: false) caps origin-discovery history scan instead of scanning all pages', async () => {
  const now = Date.now();
  const largeHistory = Array.from({ length: 60 }, (_, idx) => ({
    url: `https://heavy-site.org/p/${idx}`,
    lastVisitTime: now - idx * 1000
  }));

  const mockChrome = createMockChrome({ history: largeHistory });
  const { rule } = await addRule({
    domain: 'heavy-site.org',
    cleanHistory: false,
    cleanCache: true
  }, mockChrome);

  const res = await executeRuleCleanup(rule, {
    trigger: TRIGGER_REASONS.TAB_CLOSE,
    customChrome: mockChrome,
    batchSize: 10,
    maxPages: 50
  });

  assert.equal(res.status, TASK_STATUS.SUCCESS);
  assert.equal(res.deletedHistoryCount, 0);
  assert.equal(res.cacheStatus, CACHE_STATUS.CLEANED);
  // Capped to LIMITS.ORIGIN_DISCOVERY_MAX_PAGES (2 pages), NOT 6 pages!
  assert.equal(mockChrome.__test.calls.historySearch.length, 2);
  assert.equal(mockChrome.__test.getHistory().length, 60);
});

test('cache-only cleanup without a known origin is skipped, not recorded as completed', async () => {
  const api = createMockChrome();
  const { rule } = await addRule({ domain: 'unused.example', cleanHistory: false, cleanCache: true }, api);
  const result = await executeRuleCleanup(rule, { customChrome: api });
  assert.equal(result.status, TASK_STATUS.SKIPPED);
  assert.equal(result.cacheStatus, CACHE_STATUS.SKIPPED_NO_ORIGINS);
  assert.equal(api.__test.calls.browsingDataRemove.length, 0);
  assert.equal(api.__test.getLocalRaw().sc_rules[0].lastCleanedAt, null);
});
