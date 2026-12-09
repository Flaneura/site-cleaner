import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MESSAGES,
  createTranslator,
  formatBatchCleanupOutcome,
  formatSingleCleanupOutcome
} from '../../extension/core/i18n.js';

function extractPlaceholders(str) {
  return [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

test('MESSAGES.zh and MESSAGES.en have 100% identical keys and template placeholders', () => {
  const zhKeys = Object.keys(MESSAGES.zh).sort();
  const enKeys = Object.keys(MESSAGES.en).sort();
  assert.deepEqual(zhKeys, enKeys, 'Translation dictionaries zh and en must have identical keys');

  for (const key of zhKeys) {
    assert.equal(typeof MESSAGES.zh[key], 'string');
    assert.equal(typeof MESSAGES.en[key], 'string');
    assert.ok(MESSAGES.zh[key].length > 0, `zh.${key} must not be empty`);
    assert.ok(MESSAGES.en[key].length > 0, `en.${key} must not be empty`);
    assert.deepEqual(
      extractPlaceholders(MESSAGES.zh[key]),
      extractPlaceholders(MESSAGES.en[key]),
      `Placeholder mismatch in i18n key "${key}"`
    );
  }
});

test('formatSingleCleanupOutcome & formatBatchCleanupOutcome accurately report success, partial, and failed states', () => {
  const t = createTranslator('zh');

  // Single rule outcomes
  const okOut = formatSingleCleanupOutcome({
    ok: true,
    result: { status: 'success', deletedHistoryCount: 7, cacheStatus: 'cleaned' }
  }, t);
  assert.equal(okOut.isError, false);
  assert.ok(okOut.message.includes('7'));

  const partialOut = formatSingleCleanupOutcome({
    ok: true,
    result: { status: 'partial', deletedHistoryCount: 3, cacheStatus: 'failed', errorCode: 'CACHE_FAILED' }
  }, t);
  assert.equal(partialOut.isError, true);
  assert.ok(partialOut.message.includes(t('err_CACHE_FAILED')));

  const failedResultOut = formatSingleCleanupOutcome({
    ok: true,
    result: { status: 'failed', deletedHistoryCount: 0, cacheStatus: 'failed', errorCode: 'HISTORY_FAILED' }
  }, t);
  assert.equal(failedResultOut.isError, true);
  assert.ok(failedResultOut.message.includes(t('err_HISTORY_FAILED')));

  const errCodeOut = formatSingleCleanupOutcome({
    ok: false,
    errorCode: 'RULE_NOT_FOUND'
  }, t);
  assert.equal(errCodeOut.isError, true);
  assert.ok(errCodeOut.message.includes(t('err_RULE_NOT_FOUND')));

  // Batch outcomes
  const batchSuccess = formatBatchCleanupOutcome({
    ok: true,
    summary: { totalRules: 3, successCount: 3, partialOrFailedCount: 0, totalDeletedHistory: 12 }
  }, t);
  assert.equal(batchSuccess.isError, false);
  assert.ok(batchSuccess.message.includes('12'));

  const batchPartial = formatBatchCleanupOutcome({
    ok: true,
    summary: { totalRules: 4, successCount: 3, partialOrFailedCount: 1, totalDeletedHistory: 9 }
  }, t);
  assert.equal(batchPartial.isError, true);
  assert.ok(batchPartial.message.includes('3/4'));

  const batchAllFailed = formatBatchCleanupOutcome({
    ok: true,
    summary: { totalRules: 2, successCount: 0, partialOrFailedCount: 2, totalDeletedHistory: 0 }
  }, t);
  assert.equal(batchAllFailed.isError, true);
  assert.ok(batchAllFailed.message.includes('2'));
});

test('single and batch outcomes report skipped rules without claiming successful cleanup', () => {
  const t = createTranslator('zh');
  const single = formatSingleCleanupOutcome({
    ok: true, result: { status: 'skipped', cacheStatus: 'skipped_no_origins' }
  }, t);
  assert.ok(single.message.includes(t('cache_skipped_no_origins')));
  assert.match(single.message, /未清理/);
  const batch = formatBatchCleanupOutcome({
    ok: true, summary: { totalRules: 2, successCount: 1, skippedCount: 1, partialOrFailedCount: 0 }
  }, t);
  assert.match(batch.message, /未执行.*1\/2/);
});
