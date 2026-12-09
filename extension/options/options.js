import { APP_VERSION, STORAGE_KEYS, TRIGGER_REASONS } from '../core/constants.js';
import { findMatchingRulesForHostname } from '../core/domain.js';
import {
  applyTheme,
  applyTranslationsToDom,
  createTranslator,
  formatBatchCleanupOutcome,
  formatSingleCleanupOutcome,
  formatTimestamp,
  resolveLanguage
} from '../core/i18n.js';
import {
  addRule,
  clearLogs,
  deleteRule,
  exportConfiguration,
  getLogs,
  getRules,
  getRuleRevision,
  getSettings,
  importConfiguration,
  updateRule,
  updateSettings
} from '../core/storage.js';

const UI_RELEVANT_STORAGE_KEYS = new Set([
  STORAGE_KEYS.SETTINGS,
  STORAGE_KEYS.RULES,
  STORAGE_KEYS.LOGS
]);

const state = {
  settings: null,
  rules: [],
  logs: [],
  t: createTranslator('auto'),
  lang: 'zh',
  pendingImportMode: 'merge'
};

let toastTimer = null;
let reloadTimer = null;
let lastModalTriggerEl = null;

const els = {
  appVersionPill: document.getElementById('appVersionPill'),
  statusToast: document.getElementById('statusToast'),
  optGlobalEnabled: document.getElementById('optGlobalEnabled'),
  btnCleanAllRules: document.getElementById('btnCleanAllRules'),
  addRuleForm: document.getElementById('addRuleForm'),
  inputNewDomain: document.getElementById('inputNewDomain'),
  chkNewSubdomains: document.getElementById('chkNewSubdomains'),
  chkNewHistory: document.getElementById('chkNewHistory'),
  chkNewCache: document.getElementById('chkNewCache'),
  rulesTbody: document.getElementById('rulesTbody'),
  emptyRulesState: document.getElementById('emptyRulesState'),
  optModeA: document.getElementById('optModeA'),
  optModeB: document.getElementById('optModeB'),
  optModeC: document.getElementById('optModeC'),
  selLanguage: document.getElementById('selLanguage'),
  selTheme: document.getElementById('selTheme'),
  optLoggingEnabled: document.getElementById('optLoggingEnabled'),
  btnClearLogs: document.getElementById('btnClearLogs'),
  logsTbody: document.getElementById('logsTbody'),
  emptyLogsState: document.getElementById('emptyLogsState'),
  btnExportJson: document.getElementById('btnExportJson'),
  btnImportMerge: document.getElementById('btnImportMerge'),
  btnImportReplace: document.getElementById('btnImportReplace'),
  fileImportInput: document.getElementById('fileImportInput'),
  editModalBackdrop: document.getElementById('editModalBackdrop'),
  editRuleForm: document.getElementById('editRuleForm'),
  editRuleId: document.getElementById('editRuleId'),
  editDomainInput: document.getElementById('editDomainInput'),
  editEnabledChk: document.getElementById('editEnabledChk'),
  editSubdomainsChk: document.getElementById('editSubdomainsChk'),
  editHistoryChk: document.getElementById('editHistoryChk'),
  editCacheChk: document.getElementById('editCacheChk'),
  btnCancelEdit: document.getElementById('btnCancelEdit')
};

if (els.appVersionPill) {
  const ver = globalThis.chrome?.runtime?.getManifest?.().version || APP_VERSION;
  els.appVersionPill.textContent = `v${ver}`;
}

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  els.statusToast.textContent = message;
  els.statusToast.classList.toggle('is-error', isError);
  els.statusToast.hidden = false;
  toastTimer = setTimeout(() => {
    els.statusToast.hidden = true;
  }, isError ? 8000 : 4500);
}

async function syncTabsInBackground() {
  try {
    await chrome.runtime.sendMessage({ type: 'SC_SYNC_TABS' });
  } catch {
    // Ignore if background is mid-restart
  }
}

async function loadAll() {
  const prevFocusKey = document.activeElement?.dataset?.focusKey || null;

  const [settings, rules, logs] = await Promise.all([
    getSettings(),
    getRules(),
    getLogs()
  ]);

  state.settings = settings;
  state.rules = rules;
  state.logs = logs;
  state.lang = resolveLanguage(settings.language);
  state.t = createTranslator(settings.language);

  applyTheme(settings.theme);
  applyTranslationsToDom(document, state.t, state.lang);

  renderControls();
  renderRulesTable();
  renderLogsTable();

  if (prevFocusKey) {
    const restored = document.querySelector(`[data-focus-key="${CSS.escape(prevFocusKey)}"]`);
    restored?.focus?.();
  }
}

function renderControls() {
  const { settings } = state;
  els.optGlobalEnabled.checked = settings.globalEnabled;
  els.optModeA.checked = settings.modeCloseLastTab;
  els.optModeB.checked = settings.modeLeaveSite;
  els.optModeC.checked = settings.modeBrowserClose;
  els.selLanguage.value = settings.language;
  els.selTheme.value = settings.theme;
  els.optLoggingEnabled.checked = settings.loggingEnabled;
}

function createCheckboxCell(checked, ariaLabel, focusKey, onChange) {
  const td = document.createElement('td');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  if (ariaLabel) {
    input.setAttribute('aria-label', ariaLabel);
  }
  if (focusKey) {
    input.dataset.focusKey = focusKey;
  }
  input.addEventListener('change', () => onChange(input.checked, input));
  td.appendChild(input);
  return td;
}

function renderRulesTable() {
  const { rules, t, lang } = state;
  els.rulesTbody.replaceChildren();

  if (rules.length === 0) {
    els.emptyRulesState.hidden = false;
    return;
  }
  els.emptyRulesState.hidden = true;

  for (const rule of rules) {
    const tr = document.createElement('tr');

    const tdDomain = document.createElement('td');
    tdDomain.className = 'domain-cell';
    tdDomain.textContent = rule.domain;
    tr.appendChild(tdDomain);

    tr.appendChild(createCheckboxCell(
      rule.enabled,
      t('ariaToggleRuleEnabled', { domain: rule.domain }),
      `${rule.id}:enabled`,
      async (checked) => {
        const res = await updateRule(rule.id, { enabled: checked });
        if (!res.ok) {
          showToast(t(`err_${res.errorCode}`), true);
        }
        await syncTabsInBackground();
        await loadAll();
      }
    ));

    tr.appendChild(createCheckboxCell(
      rule.includeSubdomains,
      t('ariaToggleRuleSubdomains', { domain: rule.domain }),
      `${rule.id}:subdomains`,
      async (checked) => {
        const res = await updateRule(rule.id, { includeSubdomains: checked });
        if (!res.ok) {
          showToast(t(`err_${res.errorCode}`), true);
        }
        await syncTabsInBackground();
        await loadAll();
      }
    ));

    tr.appendChild(createCheckboxCell(
      rule.cleanHistory,
      t('ariaToggleRuleHistory', { domain: rule.domain }),
      `${rule.id}:history`,
      async (checked) => {
        const res = await updateRule(rule.id, { cleanHistory: checked });
        if (!res.ok) {
          showToast(t(`err_${res.errorCode}`), true);
        }
        await loadAll();
      }
    ));

    tr.appendChild(createCheckboxCell(
      rule.cleanCache,
      t('ariaToggleRuleCache', { domain: rule.domain }),
      `${rule.id}:cache`,
      async (checked) => {
        const res = await updateRule(rule.id, { cleanCache: checked });
        if (!res.ok) {
          showToast(t(`err_${res.errorCode}`), true);
        }
        await loadAll();
      }
    ));

    const tdLast = document.createElement('td');
    tdLast.textContent = rule.lastCleanedAt
      ? formatTimestamp(rule.lastCleanedAt, lang)
      : t('neverCleaned');
    tr.appendChild(tdLast);

    const tdActions = document.createElement('td');
    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'row-actions';

    const btnClean = document.createElement('button');
    btnClean.type = 'button';
    btnClean.className = 'btn btn-secondary btn-sm';
    btnClean.dataset.focusKey = `${rule.id}:clean`;
    btnClean.textContent = t('btnCleanRule');
    btnClean.addEventListener('click', async () => {
      btnClean.disabled = true;
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'SC_CLEAN_RULE',
          ruleId: rule.id,
          expectedRevision: getRuleRevision(rule),
          trigger: TRIGGER_REASONS.MANUAL_RULE
        });
        const outcome = formatSingleCleanupOutcome(res, t);
        showToast(outcome.message, outcome.isError);
      } catch (err) {
        showToast(t('toastCleanFailed', { detail: err?.message || String(err) }), true);
      } finally {
        await loadAll();
      }
    });

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'btn btn-ghost btn-sm';
    btnEdit.dataset.focusKey = `${rule.id}:edit`;
    btnEdit.textContent = t('btnEdit');
    btnEdit.addEventListener('click', () => openEditModal(rule, btnEdit));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-danger btn-sm';
    btnDel.textContent = t('btnDelete');
    btnDel.addEventListener('click', async () => {
      if (!window.confirm(t('confirmDeleteRule', { domain: rule.domain }))) {
        return;
      }
      await deleteRule(rule.id);
      await loadAll();
    });

    actionsWrap.append(btnClean, btnEdit, btnDel);
    tdActions.appendChild(actionsWrap);
    tr.appendChild(tdActions);

    els.rulesTbody.appendChild(tr);
  }
}

function renderLogsTable() {
  const { logs, t, lang } = state;
  els.logsTbody.replaceChildren();

  if (logs.length === 0) {
    els.emptyLogsState.hidden = false;
    return;
  }
  els.emptyLogsState.hidden = true;

  for (const entry of logs) {
    const tr = document.createElement('tr');

    const tdTime = document.createElement('td');
    tdTime.textContent = formatTimestamp(entry.timestamp, lang);

    const tdDomain = document.createElement('td');
    tdDomain.className = 'domain-cell';
    tdDomain.textContent = entry.domain;

    const tdTrigger = document.createElement('td');
    tdTrigger.textContent = t(`trigger_${entry.trigger}`);

    const tdHist = document.createElement('td');
    tdHist.textContent = String(entry.deletedHistoryCount ?? 0);

    const tdCache = document.createElement('td');
    tdCache.textContent = t(`cache_${entry.cacheStatus}`);

    const tdStatus = document.createElement('td');
    const pill = document.createElement('span');
    const pillClass = entry.status === 'success'
      ? 'pill-success'
      : (entry.status === 'partial' ? 'pill-partial' : 'pill-failed');
    pill.className = `pill ${pillClass}`;
    pill.textContent = t(`status_${entry.status}`);
    if (entry.errorCode) {
      pill.title = t(`err_${entry.errorCode}`);
    }
    tdStatus.appendChild(pill);

    tr.append(tdTime, tdDomain, tdTrigger, tdHist, tdCache, tdStatus);
    els.logsTbody.appendChild(tr);
  }
}

function openEditModal(rule, triggerEl = null) {
  lastModalTriggerEl = triggerEl;
  els.editRuleId.value = rule.id;
  els.editDomainInput.value = rule.domain;
  els.editEnabledChk.checked = rule.enabled;
  els.editSubdomainsChk.checked = rule.includeSubdomains;
  els.editHistoryChk.checked = rule.cleanHistory;
  els.editCacheChk.checked = rule.cleanCache;
  els.editModalBackdrop.hidden = false;
  els.editDomainInput.focus();
}

function closeEditModal() {
  els.editModalBackdrop.hidden = true;
  if (lastModalTriggerEl?.isConnected) {
    lastModalTriggerEl.focus();
  } else if (lastModalTriggerEl?.dataset?.focusKey) {
    const fallback = document.querySelector(`[data-focus-key="${CSS.escape(lastModalTriggerEl.dataset.focusKey)}"]`);
    fallback?.focus?.();
  }
  lastModalTriggerEl = null;
}

// Event bindings
els.addRuleForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await addRule({
    domain: els.inputNewDomain.value,
    includeSubdomains: els.chkNewSubdomains.checked,
    cleanHistory: els.chkNewHistory.checked,
    cleanCache: els.chkNewCache.checked
  });

  if (!res.ok) {
    showToast(state.t(`err_${res.errorCode}`), true);
    return;
  }

  const parentCover = findMatchingRulesForHostname(res.rule.domain, state.rules, { onlyEnabled: true })
    .find((r) => r.domain !== res.rule.domain);

  els.inputNewDomain.value = '';
  els.chkNewSubdomains.checked = false;
  els.chkNewHistory.checked = true;
  els.chkNewCache.checked = true;
  await syncTabsInBackground();
  if (parentCover) {
    showToast(state.t('toastRuleAddedSubdomainCovered', {
      domain: res.rule.domain,
      parent: parentCover.domain
    }));
  } else if (res.hadExplicitPort) {
    showToast(state.t('toastRuleAddedWithPortHint', { domain: res.rule.domain }));
  } else {
    showToast(state.t('toastRuleAdded'));
  }
  await loadAll();
});

els.btnCleanAllRules.addEventListener('click', async () => {
  const enabledCount = state.rules.filter((r) => r.enabled).length;
  if (enabledCount === 0) {
    showToast(state.t('err_NO_ENABLED_RULES'), true);
    return;
  }
  if (!window.confirm(state.t('confirmCleanAll', { count: enabledCount }))) {
    return;
  }

  els.btnCleanAllRules.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SC_CLEAN_ALL_RULES' });
    const outcome = formatBatchCleanupOutcome(res, state.t);
    showToast(outcome.message, outcome.isError);
  } catch (err) {
    showToast(state.t('toastCleanFailed', { detail: err?.message || String(err) }), true);
  } finally {
    els.btnCleanAllRules.disabled = false;
    await loadAll();
  }
});

els.optGlobalEnabled.addEventListener('change', async () => {
  await updateSettings({ globalEnabled: els.optGlobalEnabled.checked });
  await loadAll();
});

els.optModeA.addEventListener('change', async () => {
  await updateSettings({ modeCloseLastTab: els.optModeA.checked });
  await loadAll();
});

els.optModeB.addEventListener('change', async () => {
  await updateSettings({ modeLeaveSite: els.optModeB.checked });
  await loadAll();
});

els.optModeC.addEventListener('change', async () => {
  await updateSettings({ modeBrowserClose: els.optModeC.checked });
  await loadAll();
});

els.selLanguage.addEventListener('change', async () => {
  await updateSettings({ language: els.selLanguage.value });
  await loadAll();
});

els.selTheme.addEventListener('change', async () => {
  await updateSettings({ theme: els.selTheme.value });
  await loadAll();
});

els.optLoggingEnabled.addEventListener('change', async () => {
  await updateSettings({ loggingEnabled: els.optLoggingEnabled.checked });
  await loadAll();
});

els.btnClearLogs.addEventListener('click', async () => {
  await clearLogs();
  await loadAll();
});

els.btnExportJson.addEventListener('click', async () => {
  const payload = await exportConfiguration();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const datePart = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `site-cleaner-rules-${datePart}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

els.btnImportMerge.addEventListener('click', () => {
  state.pendingImportMode = 'merge';
  els.fileImportInput.value = '';
  els.fileImportInput.click();
});

els.btnImportReplace.addEventListener('click', () => {
  if (!window.confirm(state.t('confirmReplaceImport'))) {
    return;
  }
  state.pendingImportMode = 'replace';
  els.fileImportInput.value = '';
  els.fileImportInput.click();
});

els.fileImportInput.addEventListener('change', async () => {
  const file = els.fileImportInput.files?.[0];
  if (!file) return;

  try {
    if (file.size > 2 * 1024 * 1024) {
      showToast(state.t('err_IMPORT_TOO_LARGE'), true);
      return;
    }
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed?.rules) || parsed.rules.length > 5000) {
      showToast(state.t('err_INVALID_IMPORT_FORMAT'), true);
      return;
    }
    const changes = parsed.rules.slice(0, 20).map((rule) => {
      const domain = String(rule?.domain ?? '').slice(0, 253);
      return domain + ' | ' + (rule?.enabled === true ? 'ON' : 'OFF') +
        ' | ' + (rule?.includeSubdomains === true ? '+ subdomains' : 'exact') +
        ' | history: ' + String(rule?.cleanHistory) + ' | cache: ' + String(rule?.cleanCache);
    }).join('\n');
    const settings = ['globalEnabled', 'modeCloseLastTab', 'modeLeaveSite', 'modeBrowserClose', 'loggingEnabled']
      .filter((key) => Object.hasOwn(parsed.settings || {}, key))
      .map((key) => key + ': ' + String(parsed.settings[key])).join('\n');
    if (!window.confirm(state.t('confirmImportScope', { count: parsed.rules.length, mode: state.pendingImportMode }) +
        '\n\n' + changes + (parsed.rules.length > 20 ? '\n…' : '') + '\n\n' + settings)) return;
    const res = await importConfiguration(parsed, { mode: state.pendingImportMode });
    if (!res.ok) {
      if (res.errorCode === 'INVALID_RULE_IN_IMPORT' && res.invalidDomain) {
        showToast(state.t('err_INVALID_RULE_IN_IMPORT_DETAIL', { domain: res.invalidDomain }), true);
      } else {
        showToast(state.t(`err_${res.errorCode}`), true);
      }
      return;
    }
    await syncTabsInBackground();
    showToast(state.t('importSuccess', {
      added: res.addedCount,
      updated: res.updatedCount,
      total: res.totalRules
    }));
    await loadAll();
  } catch {
    showToast(state.t('err_INVALID_IMPORT_FORMAT'), true);
  }
});

els.btnCancelEdit.addEventListener('click', closeEditModal);
els.editModalBackdrop.addEventListener('click', (e) => {
  if (e.target === els.editModalBackdrop) {
    closeEditModal();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.editModalBackdrop.hidden) {
    e.preventDefault();
    closeEditModal();
  }
});

els.editRuleForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await updateRule(els.editRuleId.value, {
    domain: els.editDomainInput.value,
    enabled: els.editEnabledChk.checked,
    includeSubdomains: els.editSubdomainsChk.checked,
    cleanHistory: els.editHistoryChk.checked,
    cleanCache: els.editCacheChk.checked
  });

  if (!res.ok) {
    showToast(state.t(`err_${res.errorCode}`), true);
    return;
  }

  closeEditModal();
  await syncTabsInBackground();
  showToast(state.t('toastRuleUpdated'));
  await loadAll();
});

// Live update table & logs only when UI-relevant storage keys change (debounced to prevent render thrashing)
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes) return;
  const hasRelevantChange = Object.keys(changes).some((key) => UI_RELEVANT_STORAGE_KEYS.has(key));
  if (!hasRelevantChange) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    loadAll();
  }, 60);
});

loadAll();
