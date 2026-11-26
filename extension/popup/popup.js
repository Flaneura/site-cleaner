import { TRIGGER_REASONS } from '../core/constants.js';
import { findMatchingRulesForHostname, parseHttpUrl } from '../core/domain.js';
import {
  applyTheme,
  applyTranslationsToDom,
  createTranslator,
  formatTimestamp,
  resolveLanguage
} from '../core/i18n.js';
import {
  addRule,
  getLastSummary,
  getRules,
  getSettings,
  updateRule,
  updateSettings
} from '../core/storage.js';

const state = {
  settings: null,
  rules: [],
  lastSummary: null,
  currentTabInfo: null, // { hostname, origin, url } | null
  exactRule: null,
  coveringRule: null,
  t: createTranslator('auto'),
  lang: 'zh'
};

const els = {
  globalToggle: document.getElementById('globalToggle'),
  globalStatusHint: document.getElementById('globalStatusHint'),
  currentDomain: document.getElementById('currentDomain'),
  ruleBadge: document.getElementById('ruleBadge'),
  btnRuleAction: document.getElementById('btnRuleAction'),
  btnCleanCurrent: document.getElementById('btnCleanCurrent'),
  confirmBox: document.getElementById('confirmBox'),
  chkOneTimeHistory: document.getElementById('chkOneTimeHistory'),
  chkOneTimeCache: document.getElementById('chkOneTimeCache'),
  chkOneTimeSubdomains: document.getElementById('chkOneTimeSubdomains'),
  btnCancelOneTime: document.getElementById('btnCancelOneTime'),
  btnConfirmOneTime: document.getElementById('btnConfirmOneTime'),
  feedbackBanner: document.getElementById('feedbackBanner'),
  managedCount: document.getElementById('managedCount'),
  lastCleanSummary: document.getElementById('lastCleanSummary'),
  btnOpenSettings: document.getElementById('btnOpenSettings')
};

function showFeedback(message, isError = false) {
  els.feedbackBanner.textContent = message;
  els.feedbackBanner.classList.toggle('is-error', isError);
  els.feedbackBanner.hidden = false;
}

async function queryActiveTabInfo() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    const rawUrl = tab?.url || tab?.pendingUrl || '';
    return parseHttpUrl(rawUrl);
  } catch {
    return null;
  }
}

async function refreshState() {
  const [settings, rules, lastSummary, currentTabInfo] = await Promise.all([
    getSettings(),
    getRules(),
    getLastSummary(),
    queryActiveTabInfo()
  ]);

  state.settings = settings;
  state.rules = rules;
  state.lastSummary = lastSummary;
  state.currentTabInfo = currentTabInfo;
  state.lang = resolveLanguage(settings.language);
  state.t = createTranslator(settings.language);

  applyTheme(settings.theme);
  applyTranslationsToDom(document, state.t);

  if (currentTabInfo) {
    state.exactRule = rules.find((r) => r.domain === currentTabInfo.hostname) || null;
    const allMatches = findMatchingRulesForHostname(currentTabInfo.hostname, rules, { onlyEnabled: false });
    state.coveringRule = allMatches.find((r) => r.enabled) || state.exactRule || allMatches[0] || null;
  } else {
    state.exactRule = null;
    state.coveringRule = null;
  }

  render();
}

function render() {
  const { t, settings, rules, lastSummary, currentTabInfo, exactRule, coveringRule } = state;

  els.globalToggle.checked = settings.globalEnabled;
  els.globalStatusHint.textContent = settings.globalEnabled
    ? t('globalActiveHint')
    : t('globalPausedHint');

  els.managedCount.textContent = String(rules.length);

  if (lastSummary) {
    const statusText = t(`status_${lastSummary.status}`);
    const timeText = formatTimestamp(lastSummary.timestamp, state.lang);
    els.lastCleanSummary.textContent = `${lastSummary.domain} · ${statusText} (${timeText})`;
    els.lastCleanSummary.title = els.lastCleanSummary.textContent;
  } else {
    els.lastCleanSummary.textContent = t('lastCleanNone');
    els.lastCleanSummary.title = '';
  }

  if (!currentTabInfo) {
    els.currentDomain.textContent = '—';
    els.ruleBadge.textContent = t('unsupportedSite');
    els.ruleBadge.className = 'status-badge badge-neutral';
    els.btnRuleAction.disabled = true;
    els.btnRuleAction.textContent = t('btnAddCurrentSite');
    els.btnCleanCurrent.disabled = true;
    els.confirmBox.hidden = true;
    return;
  }

  els.currentDomain.textContent = currentTabInfo.hostname;
  els.btnRuleAction.disabled = false;
  els.btnCleanCurrent.disabled = false;

  if (exactRule) {
    if (exactRule.enabled) {
      els.ruleBadge.textContent = t('ruleStatusConfiguredEnabled');
      els.ruleBadge.className = 'status-badge badge-active';
      els.btnRuleAction.textContent = t('btnDisableCurrentRule');
    } else {
      els.ruleBadge.textContent = t('ruleStatusConfiguredDisabled');
      els.ruleBadge.className = 'status-badge badge-paused';
      els.btnRuleAction.textContent = t('btnEnableCurrentRule');
    }
  } else if (coveringRule && coveringRule.enabled) {
    els.ruleBadge.textContent = `${t('ruleStatusConfiguredSubdomain')} (${coveringRule.domain})`;
    els.ruleBadge.className = 'status-badge badge-active';
    els.btnRuleAction.textContent = t('btnAddCurrentSite');
  } else {
    els.ruleBadge.textContent = t('ruleStatusNotConfigured');
    els.ruleBadge.className = 'status-badge badge-neutral';
    els.btnRuleAction.textContent = t('btnAddCurrentSite');
  }
}

async function runManualCleanup(payload) {
  els.btnCleanCurrent.disabled = true;
  els.btnConfirmOneTime.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage(payload);
    if (!response?.ok) {
      const msg = response?.errorCode
        ? state.t(`err_${response.errorCode}`)
        : (response?.error || 'Unknown error');
      showFeedback(state.t('toastCleanFailed', { detail: msg }), true);
    } else {
      const res = response.result;
      if (res.status === 'success' || res.status === 'skipped') {
        showFeedback(state.t('toastCleanSuccess', { count: res.deletedHistoryCount ?? 0 }), false);
      } else if (res.status === 'partial') {
        showFeedback(state.t('toastCleanPartial', { detail: res.errorMessage || res.cacheStatus }), true);
      } else {
        showFeedback(state.t('toastCleanFailed', { detail: res.errorMessage || 'Error' }), true);
      }
      els.confirmBox.hidden = true;
    }
  } catch (err) {
    showFeedback(state.t('toastCleanFailed', { detail: err?.message || String(err) }), true);
  } finally {
    await refreshState();
  }
}

els.globalToggle.addEventListener('change', async () => {
  await updateSettings({ globalEnabled: els.globalToggle.checked });
  await refreshState();
});

els.btnRuleAction.addEventListener('click', async () => {
  if (!state.currentTabInfo) return;
  els.confirmBox.hidden = true;

  if (state.exactRule) {
    const res = await updateRule(state.exactRule.id, { enabled: !state.exactRule.enabled });
    if (res.ok) {
      await chrome.runtime.sendMessage({ type: 'SC_SYNC_TABS' }).catch(() => {});
      showFeedback(state.t('toastRuleUpdated'));
    }
  } else {
    const res = await addRule({
      domain: state.currentTabInfo.url || state.currentTabInfo.hostname
    });
    if (res.ok) {
      await chrome.runtime.sendMessage({ type: 'SC_SYNC_TABS' }).catch(() => {});
      showFeedback(state.t('toastRuleAdded'));
    } else {
      showFeedback(state.t(`err_${res.errorCode}`), true);
    }
  }
  await refreshState();
});

els.btnCleanCurrent.addEventListener('click', async () => {
  if (!state.currentTabInfo) return;
  // If a rule already covers this site (enabled exact rule or enabled parent subdomain rule), clean directly
  const activeRule = (state.exactRule?.enabled && state.exactRule)
    || (state.coveringRule?.enabled && state.coveringRule)
    || null;

  if (activeRule) {
    await runManualCleanup({
      type: 'SC_CLEAN_RULE',
      ruleId: activeRule.id,
      extraOrigin: state.currentTabInfo.origin,
      trigger: TRIGGER_REASONS.MANUAL_CURRENT
    });
    return;
  }

  // Unconfigured or disabled site: ask user to confirm cleanup scope first
  els.confirmBox.hidden = false;
});

els.btnCancelOneTime.addEventListener('click', () => {
  els.confirmBox.hidden = true;
});

els.btnConfirmOneTime.addEventListener('click', async () => {
  if (!state.currentTabInfo) return;
  const cleanHistory = els.chkOneTimeHistory.checked;
  const cleanCache = els.chkOneTimeCache.checked;
  const includeSubdomains = els.chkOneTimeSubdomains.checked;

  if (!cleanHistory && !cleanCache) {
    showFeedback(state.t('err_NO_CLEAN_TARGET_SELECTED'), true);
    return;
  }

  await runManualCleanup({
    type: 'SC_CLEAN_ADHOC_SITE',
    domain: state.currentTabInfo.hostname,
    origin: state.currentTabInfo.origin,
    cleanHistory,
    cleanCache,
    includeSubdomains,
    trigger: TRIGGER_REASONS.MANUAL_CURRENT
  });
});

els.btnOpenSettings.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

refreshState();
