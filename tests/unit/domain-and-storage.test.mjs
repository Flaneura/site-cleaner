import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findMatchingRulesForHostname,
  isHostnameMatchingRule,
  isIPv6Address,
  isUrlMatchingRule,
  normalizeDomainInput,
  parseHttpUrl,
  validateOriginForRule
} from '../../extension/core/domain.js';
import {
  addRule,
  clearLogs,
  deleteRule,
  exportConfiguration,
  getLogs,
  getObservedOriginsForRule,
  getRules,
  importConfiguration,
  recordCleanupResult,
  updateRule,
  updateSettings
} from '../../extension/core/storage.js';
import { createMockChrome } from '../helpers/mock-chrome.mjs';

test('normalizeDomainInput normalizes domains, URLs, ports, paths, and IDNs safely', () => {
  assert.deepEqual(normalizeDomainInput('Example.COM'), {
    valid: true,
    domain: 'example.com',
    extractedOrigin: undefined
  });

  assert.deepEqual(normalizeDomainInput('  https://Sub.Example.com:8443/account?id=1#top '), {
    valid: true,
    domain: 'sub.example.com',
    extractedOrigin: 'https://sub.example.com:8443'
  });

  assert.deepEqual(normalizeDomainInput('http://localhost:3000/app'), {
    valid: true,
    domain: 'localhost',
    extractedOrigin: 'http://localhost:3000'
  });

  assert.deepEqual(normalizeDomainInput('127.0.0.1:8080/test'), {
    valid: true,
    domain: '127.0.0.1',
    extractedOrigin: undefined
  });

  // IDN Punycode conversion
  const idn = normalizeDomainInput('https://中文.com/path');
  assert.equal(idn.valid, true);
  assert.equal(idn.domain, 'xn--fiq228c.com');

  // Rejects wildcards, internal schemes, single words, malformed hosts
  assert.equal(normalizeDomainInput('').valid, false);
  assert.equal(normalizeDomainInput('*.example.com').errorCode, 'WILDCARD_NOT_ALLOWED');
  assert.equal(normalizeDomainInput('chrome://extensions').errorCode, 'UNSUPPORTED_PROTOCOL');
  assert.equal(normalizeDomainInput('file:///Users/test/index.html').errorCode, 'UNSUPPORTED_PROTOCOL');
  assert.equal(normalizeDomainInput('javascript:alert(1)').errorCode, 'UNSUPPORTED_PROTOCOL');
  assert.equal(normalizeDomainInput('justoneword').errorCode, 'INVALID_DOMAIN');
  assert.equal(normalizeDomainInput('999.999.999.999').errorCode, 'INVALID_DOMAIN');
  assert.equal(normalizeDomainInput('https://user:pass@example.com').errorCode, 'INVALID_DOMAIN');
});

test('isHostnameMatchingRule & isUrlMatchingRule enforce strict boundary matching (no substring false positives)', () => {
  const exactRule = { domain: 'example.com', includeSubdomains: false, enabled: true };
  const subRule = { domain: 'example.com', includeSubdomains: true, enabled: true };

  // Exact rule
  assert.equal(isHostnameMatchingRule('example.com', exactRule), true);
  assert.equal(isHostnameMatchingRule('EXAMPLE.COM.', exactRule), true);
  assert.equal(isHostnameMatchingRule('www.example.com', exactRule), false);
  assert.equal(isHostnameMatchingRule('sub.example.com', exactRule), false);

  // Subdomain rule
  assert.equal(isHostnameMatchingRule('example.com', subRule), true);
  assert.equal(isHostnameMatchingRule('www.example.com', subRule), true);
  assert.equal(isHostnameMatchingRule('a.b.c.example.com', subRule), true);

  // Similar domain traps MUST NOT match in either mode
  for (const rule of [exactRule, subRule]) {
    assert.equal(isHostnameMatchingRule('badexample.com', rule), false);
    assert.equal(isHostnameMatchingRule('my-example.com', rule), false);
    assert.equal(isHostnameMatchingRule('example.com.evil.org', rule), false);
    assert.equal(isHostnameMatchingRule('example.co', rule), false);
    assert.equal(isUrlMatchingRule('https://google.com/search?q=https://example.com', rule), false);
    assert.equal(isUrlMatchingRule('chrome://settings/cookies?search=example.com', rule), false);
  }

  // IPv4 rule must never match suffix-like octets even if includeSubdomains is true
  const ipRule = { domain: '127.0.0.1', includeSubdomains: true, enabled: true };
  assert.equal(isHostnameMatchingRule('127.0.0.1', ipRule), true);
  assert.equal(isUrlMatchingRule('http://127.0.0.1:18080/login', ipRule), true);
});

test('validateOriginForRule enforces exact http/https origin syntax and rule hostname match', () => {
  const rule = { domain: 'example.com', includeSubdomains: true };
  assert.equal(validateOriginForRule('https://example.com', rule), true);
  assert.equal(validateOriginForRule('http://example.com:8080', rule), true);
  assert.equal(validateOriginForRule('https://api.example.com:8443', rule), true);

  // Rejects trailing slash, path, query, non-matching host, or non-http scheme
  assert.equal(validateOriginForRule('https://example.com/', rule), false);
  assert.equal(validateOriginForRule('https://example.com/path', rule), false);
  assert.equal(validateOriginForRule('https://badexample.com', rule), false);
  assert.equal(validateOriginForRule('chrome-extension://abcdef', rule), false);
  assert.equal(validateOriginForRule('', rule), false);
});

test('storage CRUD, duplicate prevention, log sanitization, and config import/export', async () => {
  const mockChrome = createMockChrome();

  // Add rule from full URL -> extracts domain & records initial origin
  const res1 = await addRule({ domain: 'https://Example.com:8443/dashboard' }, mockChrome);
  assert.equal(res1.ok, true);
  assert.equal(res1.rule.domain, 'example.com');
  assert.equal(res1.rule.enabled, true);
  assert.equal(res1.rule.includeSubdomains, false);
  assert.equal(res1.rule.cleanHistory, true);
  assert.equal(res1.rule.cleanCache, true);

  const origins = await getObservedOriginsForRule(res1.rule, mockChrome);
  assert.deepEqual(origins, ['https://example.com:8443']);

  // Duplicate domain rejected
  const dup = await addRule({ domain: 'example.com' }, mockChrome);
  assert.equal(dup.ok, false);
  assert.equal(dup.errorCode, 'DUPLICATE_DOMAIN');

  // Reject disabling both history and cache
  const badUpdate = await updateRule(res1.rule.id, { cleanHistory: false, cleanCache: false }, mockChrome);
  assert.equal(badUpdate.ok, false);
  assert.equal(badUpdate.errorCode, 'NO_CLEAN_TARGET_SELECTED');

  // Valid update
  const updated = await updateRule(res1.rule.id, { includeSubdomains: true, enabled: false }, mockChrome);
  assert.equal(updated.ok, true);
  assert.equal(updated.rule.includeSubdomains, true);
  assert.equal(updated.rule.enabled, false);

  const matchesEnabled = findMatchingRulesForHostname('sub.example.com', await getRules(mockChrome), { onlyEnabled: true });
  assert.equal(matchesEnabled.length, 0);
  const matchesAll = findMatchingRulesForHostname('sub.example.com', await getRules(mockChrome), { onlyEnabled: false });
  assert.equal(matchesAll.length, 1);

  // Sanitized logs: strips full URLs/queries/titles and enforces max 100 entries
  for (let i = 0; i < 105; i += 1) {
    await recordCleanupResult({
      domain: 'https://example.com/secret/path?token=12345',
      url: 'https://example.com/secret/path?token=12345',
      title: 'Private Page Title',
      trigger: 'manual_rule',
      deletedHistoryCount: i,
      cacheStatus: 'cleaned',
      status: 'success'
    }, mockChrome);
  }

  const logs = await getLogs(mockChrome);
  assert.equal(logs.length, 100);
  assert.equal(logs[0].domain, 'example.com');
  assert.equal(logs[0].url, undefined);
  assert.equal(logs[0].title, undefined);

  // Disable logging -> new cleanup does not add to logs
  await updateSettings({ loggingEnabled: false }, mockChrome);
  await clearLogs(mockChrome);
  await recordCleanupResult({
    domain: 'example.com',
    trigger: 'manual_rule',
    deletedHistoryCount: 3,
    cacheStatus: 'cleaned',
    status: 'success'
  }, mockChrome);
  assert.equal((await getLogs(mockChrome)).length, 0);

  // Export & Import
  const exported = await exportConfiguration(mockChrome);
  assert.equal(exported.rules.length, 1);
  assert.equal(exported.rules[0].domain, 'example.com');
  assert.equal(Object.prototype.hasOwnProperty.call(exported, 'logs'), false);

  const importRes = await importConfiguration({
    schemaVersion: 1,
    rules: [
      { domain: 'alpha.org', enabled: true, includeSubdomains: true, cleanHistory: true, cleanCache: false },
      { domain: 'example.com', enabled: true, includeSubdomains: false, cleanHistory: true, cleanCache: true }
    ]
  }, { mode: 'merge' }, mockChrome);
  assert.equal(importRes.ok, true);
  assert.equal(importRes.addedCount, 1);
  assert.equal(importRes.updatedCount, 1);
  assert.equal(importRes.totalRules, 2);

  // Delete rule cleans up cleanly
  const delRes = await deleteRule(res1.rule.id, mockChrome);
  assert.equal(delRes.ok, true);
  assert.equal((await getRules(mockChrome)).length, 1);

  assert.equal(parseHttpUrl('chrome://version'), null);
});

test('IPv6 loopback & literals normalize canonically, never match subdomains, and seed host:port origins', async () => {
  assert.equal(isIPv6Address('[::1]'), true);
  assert.equal(isIPv6Address('[2001:db8::1]'), true);
  assert.equal(isIPv6Address('[2001:0db8:0:0::1]'), false); // non-canonical
  assert.equal(isIPv6Address('[not-ipv6]'), false);

  assert.deepEqual(normalizeDomainInput('http://[::1]:3000/dev?x=1'), {
    valid: true,
    domain: '[::1]',
    extractedOrigin: 'http://[::1]:3000'
  });
  assert.deepEqual(normalizeDomainInput('::1'), {
    valid: true,
    domain: '[::1]',
    extractedOrigin: undefined
  });
  assert.deepEqual(normalizeDomainInput('[2001:0DB8:0:0::1]:8443'), {
    valid: true,
    domain: '[2001:db8::1]',
    extractedOrigin: undefined
  });
  assert.equal(normalizeDomainInput('[::1::2]').valid, false);

  const ipv6Rule = { domain: '[::1]', includeSubdomains: true, enabled: true };
  assert.equal(isHostnameMatchingRule('[::1]', ipv6Rule), true);
  assert.equal(isUrlMatchingRule('http://[::1]:5173/index.html', ipv6Rule), true);
  assert.equal(validateOriginForRule('http://[::1]:5173', ipv6Rule), true);
  assert.equal(isHostnameMatchingRule('foo.[::1]', ipv6Rule), false);

  // Port-bearing input without scheme seeds both http and https origins and flags hadExplicitPort
  const mockChrome = createMockChrome();
  const portRes = await addRule({ domain: 'localhost:3000' }, mockChrome);
  assert.equal(portRes.ok, true);
  assert.equal(portRes.hadExplicitPort, true);
  assert.equal(portRes.rule.domain, 'localhost');
  assert.deepEqual(
    await getObservedOriginsForRule(portRes.rule, mockChrome),
    ['http://localhost:3000', 'https://localhost:3000']
  );
});

test('public suffix safety covers public and private entries and permits concrete hosts', async () => {
  const api = createMockChrome();
  for (const domain of ['co.uk', 'github.io', 'example.ck']) {
    assert.equal((await addRule({ domain, includeSubdomains: true }, api)).errorCode, 'PUBLIC_SUFFIX_SUBDOMAINS');
    assert.equal((await importConfiguration({ rules: [{ domain, includeSubdomains: true }] }, {}, api)).ok, false);
  }
  const exact = await addRule({ domain: 'github.io' }, api);
  assert.equal(exact.ok, true);
  assert.equal((await updateRule(exact.rule.id, { includeSubdomains: true }, api)).ok, false);
  assert.equal((await addRule({ domain: 'project.github.io', includeSubdomains: true }, api)).ok, true);
  assert.equal((await addRule({ domain: 'www.ck', includeSubdomains: true }, api)).ok, true);
});
