import test from 'node:test';
import assert from 'node:assert/strict';

import { TRIGGER_REASONS } from '../../extension/core/constants.js';
import { createCoordinator } from '../../extension/core/coordinator.js';
import { addRule, getLastSummary, getLogs, recordCleanupResult, updateRule, updateSettings } from '../../extension/core/storage.js';
import { createMockChrome } from '../helpers/mock-chrome.mjs';

test('Mode A: cleans only when last matching tab across multiple windows closes, and survives SW idle restart', async () => {
  const mockChrome = createMockChrome({
    windows: [{ id: 1 }, { id: 2 }],
    history: [
      { url: 'https://example.com/page1', lastVisitTime: Date.now() - 5000 },
      { url: 'https://example.com/page2', lastVisitTime: Date.now() - 3000 },
      { url: 'https://keep.org/home', lastVisitTime: Date.now() - 2000 }
    ]
  });

  await addRule({ domain: 'example.com' }, mockChrome);

  // SW Instance #1 boots and tracks two tabs across Window 1 and Window 2
  const sw1 = createCoordinator({ customChrome: mockChrome });
  sw1.registerListeners();
  await sw1.ensureReady();

  await mockChrome.__test.emitTabUpdated(
    101,
    { url: 'https://example.com/page1', status: 'complete' },
    { id: 101, windowId: 1, url: 'https://example.com/page1' }
  );
  await mockChrome.__test.emitTabUpdated(
    202,
    { url: 'https://example.com/page2', status: 'complete' },
    { id: 202, windowId: 2, url: 'https://example.com/page2' }
  );

  // Close Tab 101 in Window 1 -> Tab 202 in Window 2 is still open -> MUST NOT clean yet!
  await mockChrome.__test.emitTabRemoved(101, { windowId: 1, isWindowClosing: false });
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 0);
  assert.equal(mockChrome.__test.getHistory().length, 3);

  // Simulate Service Worker 30-second idle termination (SW1 killed, session storage kept!)
  mockChrome.__test.resetListeners();
  const sw2 = createCoordinator({ customChrome: mockChrome });
  sw2.registerListeners();
  // Simulate Tab 202 removed from browser right as SW2 wakes up!
  await mockChrome.__test.emitTabRemoved(202, { windowId: 2, isWindowClosing: false });

  // Now last tab closed -> example.com cleaned, keep.org untouched!
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 1);
  assert.deepEqual(mockChrome.__test.calls.browsingDataRemove[0], {
    options: { origins: ['https://example.com'] },
    dataToRemove: { cache: true }
  });
  const remainingHistory = mockChrome.__test.getHistory();
  assert.equal(remainingHistory.length, 1);
  assert.equal(remainingHistory[0].url, 'https://keep.org/home');
});

test('Mode B: cleans when navigating away to another domain with no other matching tab open', async () => {
  const mockChrome = createMockChrome({
    history: [
      { url: 'https://app.alpha.com/dashboard', lastVisitTime: Date.now() - 4000 },
      { url: 'https://beta.com/welcome', lastVisitTime: Date.now() - 1000 }
    ]
  });

  await addRule({ domain: 'alpha.com', includeSubdomains: true }, mockChrome);
  await updateSettings({ modeLeaveSite: true }, mockChrome);

  const sw = createCoordinator({ customChrome: mockChrome });
  sw.registerListeners();
  await sw.ensureReady();

  // Visit app.alpha.com
  await mockChrome.__test.emitTabUpdated(
    1,
    { url: 'https://app.alpha.com/dashboard', status: 'complete' },
    { id: 1, windowId: 1, url: 'https://app.alpha.com/dashboard' }
  );

  // Navigate within same subdomain-enabled rule (docs.alpha.com) -> MUST NOT trigger Mode B
  await mockChrome.__test.emitTabUpdated(
    1,
    { url: 'https://docs.alpha.com/guide', status: 'complete' },
    { id: 1, windowId: 1, url: 'https://docs.alpha.com/guide' }
  );
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 0);

  // Navigate away to beta.com -> triggers Mode B!
  await mockChrome.__test.emitTabUpdated(
    1,
    { url: 'https://beta.com/welcome', status: 'complete' },
    { id: 1, windowId: 1, url: 'https://beta.com/welcome' }
  );

  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 1);
  assert.deepEqual(
    new Set(mockChrome.__test.calls.browsingDataRemove[0].options.origins),
    new Set(['https://app.alpha.com', 'https://docs.alpha.com'])
  );
  const logs = await getLogs(mockChrome);
  assert.equal(logs[0].trigger, TRIGGER_REASONS.DOMAIN_LEAVE);
});

test('Mode C: compensates on next browser startup after force-quit / crash (kill -9) and handles tab restore', async () => {
  const mockChrome = createMockChrome({
    history: [
      { url: 'http://crash-test.org:8080/secret', lastVisitTime: Date.now() - 10000 },
      { url: 'https://untouched.org/', lastVisitTime: Date.now() - 5000 }
    ]
  });

  await addRule({ domain: 'crash-test.org' }, mockChrome);
  // Turn OFF Mode A so only Mode C is responsible for cleanup!
  await updateSettings({ modeCloseLastTab: false, modeBrowserClose: true }, mockChrome);

  const swBeforeCrash = createCoordinator({ customChrome: mockChrome });
  swBeforeCrash.registerListeners();
  await swBeforeCrash.ensureReady();

  // User opens http://crash-test.org:8080/secret
  await mockChrome.__test.emitTabUpdated(
    77,
    { url: 'http://crash-test.org:8080/secret', status: 'complete' },
    { id: 77, windowId: 1, url: 'http://crash-test.org:8080/secret' }
  );

  // Simulate sudden force-quit / crash (kill -9): NO onRemoved / windows.onRemoved fires,
  // and `chrome.storage.session` is wiped when browser process dies!
  mockChrome.__test.resetListeners();
  mockChrome.__test.clearSessionMemory();
  // Simulate Chrome restarting with restored tab 88 on crash-test.org
  mockChrome.__test.setTabs([
    { id: 88, windowId: 1, url: 'http://crash-test.org:8080/restored' }
  ]);

  const swAfterRestart = createCoordinator({ customChrome: mockChrome });
  swAfterRestart.registerListeners();
  await swAfterRestart.ensureReady();

  // Startup compensation MUST have cleaned crash-test.org history and HTTP cache!
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 1);
  assert.deepEqual(mockChrome.__test.calls.browsingDataRemove[0], {
    options: { origins: ['http://crash-test.org:8080'] },
    dataToRemove: { cache: true }
  });
  assert.deepEqual(
    mockChrome.__test.getHistory().map((h) => h.url),
    ['https://untouched.org/']
  );
  const logs = await getLogs(mockChrome);
  assert.equal(logs[0].trigger, TRIGGER_REASONS.STARTUP_COMPENSATION);

  // AND the restored tab 88 must still be tracked in the new session (Mode A enabled later cleans it on close!)
  await updateSettings({ modeCloseLastTab: true }, mockChrome);
  mockChrome.__test.setTabs([]);
  await swAfterRestart.handleTabRemoved(88, { windowId: 1, isWindowClosing: false });
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 2);
});

test('Global Pause prevents all automatic cleanups (Mode A, Mode B, Mode C startup), while manual clean still works', async () => {
  const mockChrome = createMockChrome({
    history: [{ url: 'https://paused-site.com/a', lastVisitTime: Date.now() - 2000 }]
  });

  const { rule } = await addRule({ domain: 'paused-site.com' }, mockChrome);
  await updateSettings({
    globalEnabled: false,
    modeCloseLastTab: true,
    modeLeaveSite: true,
    modeBrowserClose: true
  }, mockChrome);

  const sw = createCoordinator({ customChrome: mockChrome });
  sw.registerListeners();
  await sw.ensureReady();

  await mockChrome.__test.emitTabUpdated(
    10,
    { url: 'https://paused-site.com/a', status: 'complete' },
    { id: 10, windowId: 1, url: 'https://paused-site.com/a' }
  );
  await mockChrome.__test.emitTabRemoved(10, { windowId: 1, isWindowClosing: true });
  await mockChrome.__test.emitWindowRemoved(1);

  // Simulate restart while still globally paused
  mockChrome.__test.clearSessionMemory();
  const swRestart = createCoordinator({ customChrome: mockChrome });
  await swRestart.ensureReady();

  // Zero automatic cleanups occurred!
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 0);
  assert.equal(mockChrome.__test.getHistory().length, 1);

  // Explicit manual cleanup via message still works when user clicks "Clean"
  const manualRes = await swRestart.handleMessage({
    type: 'SC_CLEAN_RULE',
    ruleId: rule.id,
    extraOrigin: 'https://paused-site.com',
    trigger: TRIGGER_REASONS.MANUAL_RULE
  });
  assert.equal(manualRes.ok, true);
  assert.equal(mockChrome.__test.getHistory().length, 0);
});

test('Concurrency & deduplication: closing 5 tabs simultaneously executes only 1 cleanup and logs once', async () => {
  const mockChrome = createMockChrome({
    history: [
      { url: 'https://burst.com/1', lastVisitTime: Date.now() - 3000 },
      { url: 'https://burst.com/2', lastVisitTime: Date.now() - 2000 }
    ]
  });

  await addRule({ domain: 'burst.com' }, mockChrome);
  const sw = createCoordinator({ customChrome: mockChrome });
  sw.registerListeners();
  await sw.ensureReady();

  for (let id = 1; id <= 5; id += 1) {
    await mockChrome.__test.emitTabUpdated(
      id,
      { url: `https://burst.com/${id}`, status: 'complete' },
      { id, windowId: 1, url: `https://burst.com/${id}` }
    );
  }

  // Browser closes window containing all 5 tabs at once: tabs.query({}) is already empty when handlers fire concurrently
  mockChrome.__test.setTabs([]);
  await Promise.all([
    sw.handleTabRemoved(1, { windowId: 1, isWindowClosing: true }),
    sw.handleTabRemoved(2, { windowId: 1, isWindowClosing: true }),
    sw.handleTabRemoved(3, { windowId: 1, isWindowClosing: true }),
    sw.handleTabRemoved(4, { windowId: 1, isWindowClosing: true }),
    sw.handleTabRemoved(5, { windowId: 1, isWindowClosing: true })
  ]);

  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, 1);
  const logs = await getLogs(mockChrome);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].deletedHistoryCount, 2);
});

test('Privacy minimization: sc_tab_state never stores full URLs and ignores unconfigured websites', async () => {
  const mockChrome = createMockChrome();
  await addRule({ domain: 'configured.org' }, mockChrome);
  await updateSettings({ modeLeaveSite: true }, mockChrome);

  const sw = createCoordinator({ customChrome: mockChrome });
  sw.registerListeners();
  await sw.ensureReady();

  // Visit an unconfigured site with sensitive query params
  await mockChrome.__test.emitTabUpdated(
    1,
    { url: 'https://private-bank.example/account?oauth_code=secret123#vault', status: 'complete' },
    { id: 1, windowId: 1, url: 'https://private-bank.example/account?oauth_code=secret123#vault' }
  );

  let rawLocal = mockChrome.__test.getLocalRaw();
  assert.deepEqual(rawLocal.sc_tab_state, {}, 'Unconfigured site must never be stored in sc_tab_state');

  // Visit configured site with sensitive path/query
  await mockChrome.__test.emitTabUpdated(
    2,
    { url: 'https://configured.org/reset-password?token=xyz987#step2', status: 'complete' },
    { id: 2, windowId: 1, url: 'https://configured.org/reset-password?token=xyz987#step2' }
  );

  rawLocal = mockChrome.__test.getLocalRaw();
  const storedTab = rawLocal.sc_tab_state['2'];
  assert.equal(storedTab.hostname, 'configured.org');
  assert.equal(storedTab.origin, 'https://configured.org');
  assert.equal(storedTab.url, undefined, 'Full URL must NEVER be persisted in sc_tab_state');
  assert.equal(JSON.stringify(rawLocal).includes('xyz987'), false, 'Query token must NEVER appear anywhere in storage');
});

test('pendingUrl tracking & bounded retry cap prevent lost tab closes and infinite failure loops', async () => {
  const mockChrome = createMockChrome({
    history: [{ url: 'https://retry-cap.org/page', lastVisitTime: Date.now() - 1000 }]
  });
  await addRule({ domain: 'retry-cap.org' }, mockChrome);

  const sw = createCoordinator({ customChrome: mockChrome });
  sw.registerListeners();
  await sw.ensureReady();

  // Simulate tab created with pendingUrl, followed by transient empty loading event before close
  mockChrome.__test.setTabs([{ id: 55, windowId: 1, url: '', pendingUrl: 'https://retry-cap.org/page' }]);
  await sw.handleTabCreated({ id: 55, windowId: 1, url: '', pendingUrl: 'https://retry-cap.org/page' });
  await sw.handleTabUpdated(55, { status: 'loading' }, { id: 55, windowId: 1, url: '', pendingUrl: '' });

  // Inject persistent browsingData failure -> task should fail and stay queued up to MAX_TASK_ATTEMPTS (3), then retire!
  mockChrome.__test.setFailures({ historyDelete: false, browsingDataRemove: true });
  mockChrome.__test.setTabs([]);
  await sw.handleTabRemoved(55, { windowId: 1, isWindowClosing: false }); // Attempt 1

  assert.equal(Object.keys(mockChrome.__test.getLocalRaw().sc_pending_tasks).length, 1);
  assert.equal(mockChrome.__test.getLocalRaw().sc_pending_tasks[Object.keys(mockChrome.__test.getLocalRaw().sc_pending_tasks)[0]].attempts, 1);

  // Wake up #2 -> Attempt 2
  const swWake2 = createCoordinator({ customChrome: mockChrome });
  await swWake2.ensureReady();
  assert.equal(Object.keys(mockChrome.__test.getLocalRaw().sc_pending_tasks).length, 1);

  // Wake up #3 -> Attempt 3 reaches MAX_TASK_ATTEMPTS (3) -> retired from pendingTasks!
  const swWake3 = createCoordinator({ customChrome: mockChrome });
  await swWake3.ensureReady();
  assert.deepEqual(mockChrome.__test.getLocalRaw().sc_pending_tasks, {});

  // Wake up #4 -> Zero further retries!
  const callsBeforeWake4 = mockChrome.__test.calls.browsingDataRemove.length;
  const swWake4 = createCoordinator({ customChrome: mockChrome });
  await swWake4.ensureReady();
  assert.equal(mockChrome.__test.calls.browsingDataRemove.length, callsBeforeWake4);
});

test('Mode C waits for the final window instead of a site tab in another closing window', async () => {
  const url = 'https://close.example/page';
  const api = createMockChrome({
    tabs: [{ id: 10, windowId: 1, url }, { id: 20, windowId: 2, url: 'https://keep.example/' }],
    windows: [{ id: 1 }, { id: 2 }],
    history: [{ url, lastVisitTime: Date.now() - 1000 }]
  });
  await addRule({ domain: 'close.example' }, api);
  await updateSettings({ modeCloseLastTab: false, modeBrowserClose: true }, api);
  const sw = createCoordinator({ customChrome: api });
  sw.registerListeners();
  await sw.ensureReady();
  await api.__test.emitTabRemoved(10, { windowId: 1, isWindowClosing: true });
  await api.__test.emitWindowRemoved(1);
  assert.equal(api.__test.getHistory().length, 1);
  await api.__test.emitTabRemoved(20, { windowId: 2, isWindowClosing: true });
  await api.__test.emitWindowRemoved(2);
  assert.equal(api.__test.getHistory().length, 0);
  assert.equal((await getLogs(api))[0].trigger, TRIGGER_REASONS.BROWSER_CLOSE);
});

test('editing a cleanup scope rotates its revision and discards its old tracking', async () => {
  const url = 'https://old.example/';
  const api = createMockChrome({ tabs: [{ id: 11, windowId: 1, url }] });
  const { rule } = await addRule({ domain: 'old.example' }, api);
  await createCoordinator({ customChrome: api }).ensureReady();
  assert.ok(api.__test.getLocalRaw().sc_session_dirty[rule.id]);
  const changed = await updateRule(rule.id, { domain: 'new.example' }, api);
  assert.ok(changed.rule.scopeRevision);
  assert.equal(api.__test.getLocalRaw().sc_session_dirty[rule.id], undefined);
  assert.equal(api.__test.getLocalRaw().sc_observed_origins[rule.id], undefined);
});

test('logging persists only approved error codes and does not keep a new summary while off', async () => {
  const api = createMockChrome();
  const safe = await recordCleanupResult({
    domain: 'log.example', errorCode: 'CACHE_FAILED', errorMessage: 'unstructured browser error'
  }, api);
  assert.equal(safe.errorCode, 'CACHE_FAILED');
  assert.equal(safe.errorMessage, undefined);
  assert.equal((await getLastSummary(api)).errorCode, 'CACHE_FAILED');
  await updateSettings({ loggingEnabled: false }, api);
  await recordCleanupResult({ domain: 'log.example', errorCode: 'HISTORY_FAILED' }, api);
  assert.equal(await getLastSummary(api), null);
  assert.equal(api.__test.getLocalRaw().sc_last_summary, null);
  assert.equal((await getLogs(api)).length, 1);
});
