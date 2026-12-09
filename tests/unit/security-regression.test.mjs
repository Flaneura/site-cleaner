import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoordinator } from '../../extension/core/coordinator.js';
import { executeRuleCleanup, scanMatchingHistoryForRule } from '../../extension/core/cleaner.js';
import { addRule, updateSettings, importConfiguration, getRules, getRuleRevision, updateRule } from '../../extension/core/storage.js';
import { TRIGGER_REASONS, TASK_STATUS } from '../../extension/core/constants.js';
import { createMockChrome } from '../helpers/mock-chrome.mjs';

test('automatic close task stops if mode is turned off or site reopens during history scan', async () => {
  for (const change of ['mode', 'reopen']) {
    const url = 'https://safe.example/page';
    const api = createMockChrome({ history: [{url, lastVisitTime: Date.now() - 1000}] });
    const { rule } = await addRule({domain: 'safe.example'}, api);
    const sw = createCoordinator({customChrome: api});
    await sw.ensureReady();
    const original = api.history.search;
    api.history.search = async (query) => {
      if (change === 'mode') await updateSettings({modeCloseLastTab: false}, api);
      else api.__test.setTabs([{id: 9, url}]);
      return original(query);
    };
    await sw.scheduleRuleCleanup(rule, {trigger: TRIGGER_REASONS.TAB_CLOSE});
    assert.equal(api.__test.calls.historyDeleteUrl.length, 0);
    assert.equal(api.__test.calls.browsingDataRemove.length, 0);
  }
});

test('bounded scan and incomplete verification cannot report successful cleanup', async () => {
  const history = Array.from({length: 30}, (_, n) => ({url: 'https://many.example/' + n, lastVisitTime: Date.now() - n * 1000}));
  const api = createMockChrome({history});
  const {rule} = await addRule({domain:'many.example', cleanCache:false}, api);
  const scan = await scanMatchingHistoryForRule(rule, {customChrome:api, batchSize:2, maxPages:1});
  assert.equal(scan.scanComplete, false);
  const result = await executeRuleCleanup(rule, {customChrome:api, batchSize:2, maxPages:1});
  assert.notEqual(result.status, TASK_STATUS.SUCCESS);
  assert.ok(result.deletedHistoryCount > 0);
  assert.ok(api.__test.getHistory().length > 0);
});

test('strict imports reject absent version and implicit deletion fields', async () => {
  const api = createMockChrome();
  assert.equal((await importConfiguration({rules:[{domain:'safe.example'}]}, {}, api)).ok, false);
  assert.equal((await importConfiguration({schemaVersion:1,rules:[{domain:'safe.example'}]}, {}, api)).ok, false);
  assert.equal((await getRules(api)).length, 0);
});

test('background rejects untrusted senders and stale manual rule revisions', async () => {
  const api = createMockChrome();
  api.runtime.id = 'test-extension';
  api.runtime.getURL = (path) => 'chrome-extension://test-extension/' + path;
  const {rule} = await addRule({domain:'safe.example'}, api);
  const sw = createCoordinator({customChrome:api});
  sw.registerListeners();
  let response;
  const result = api.__test.listeners.runtimeOnMessage[0]({type:'SC_CLEAN_RULE',ruleId:rule.id}, {id:'other',url:'https://safe.example/'}, (value) => {response=value;});
  assert.equal(result, false);
  assert.equal(response.ok, false);
  await sw.ensureReady();
  await updateRule(rule.id, {includeSubdomains:true}, api);
  const stale = await sw.handleMessage({type:'SC_CLEAN_RULE',ruleId:rule.id,expectedRevision:getRuleRevision(rule)});
  assert.equal(stale.ok, false);
  assert.equal(api.__test.calls.historyDeleteUrl.length, 0);
});

test('global pause prevents persistence of newly visited configured origins', async () => {
  const api = createMockChrome();
  await addRule({domain:'safe.example'}, api);
  await updateSettings({globalEnabled:false}, api);
  const sw = createCoordinator({customChrome:api});
  await sw.ensureReady();
  await sw.handleTabCreated({id:1,url:'https://safe.example/path'});
  const raw = api.__test.getLocalRaw();
  assert.deepEqual(raw.sc_tab_state,{});
  assert.deepEqual(raw.sc_session_dirty,{});
  assert.deepEqual(raw.sc_observed_origins,{});
});
