export const MESSAGES = {
  zh: {
    appTitle: 'Site Cleaner',
    appSubtitle: '定向网站历史与缓存清理（保留登录状态）',
    globalEnabled: '自动清理总开关',
    globalSwitchTitle: '自动清理总开关',
    globalActiveHint: '自动清理运行中',
    globalPausedHint: '自动清理已暂停',
    currentSiteLabel: '当前网站',
    unsupportedSite: '当前页面不支持清理（非 HTTP/HTTPS 网站）',
    ruleStatusConfiguredEnabled: '已启用清理规则',
    ruleStatusConfiguredSubdomain: '已由父域名规则覆盖',
    ruleStatusParentDisabled: '父域名规则已停用',
    ruleStatusConfiguredDisabled: '已添加规则（当前已停用）',
    ruleStatusNotConfigured: '未配置清理规则',
    btnAddCurrentSite: '添加当前网站',
    btnEnableCurrentRule: '启用此网站规则',
    btnDisableCurrentRule: '停用此网站规则',
    btnCleanCurrentNow: '立即清理当前网站',
    btnOpenSettings: '管理设置',
    managedSitesCount: '已管理网站',
    lastCleanLabel: '最近清理',
    lastCleanNone: '暂无清理记录',
    confirmUnconfiguredTitle: '确认一次性清理范围',
    confirmUnconfiguredDesc: '当前网站尚未添加规则，请确认本次手动清理的数据范围（不会删除 Cookie 及登录状态）：',
    confirmDisabledRuleTitle: '确认手动清理范围',
    confirmDisabledRuleDesc: '当前网站规则处于停用状态，请确认本次手动清理的数据范围（不会删除 Cookie 及登录状态）：',
    optCleanHistory: '清理浏览历史 (History)',
    optCleanCache: '清理网络缓存 (HTTP Cache)',
    optIncludeSubdomains: '包含子域名',
    btnConfirmClean: '确认清理',
    btnCancel: '取消',
    toastRuleAdded: '已添加当前网站规则',
    toastRuleAddedWithPortHint: '已添加域名规则 {domain}（涵盖该主机下所有端口）',
    toastRuleAddedSubdomainCovered: '已添加独立规则 {domain}（注意：父域名 {parent} 子域规则亦会生效）',
    toastRuleUpdated: '已更新规则状态',
    toastCleanSuccess: '清理完成（历史 {count} 条）',
    toastCleanPartial: '部分完成：{detail}',
    toastCleanFailed: '清理失败：{detail}',
    toastCleanSkipped: '未清理：{detail}',
    toastBatchSkipped: '未执行的规则：{skipped}/{total}',
    err_PUBLIC_SUFFIX_SUBDOMAINS: '公共后缀不能开启子域名清理，请填写具体网站',
    err_RULE_CHANGED: '规则已更改或清理已暂停',
    err_UNSAFE_RULE: '清理范围不安全，已阻止',
    err_HISTORY_FAILED: '浏览历史清理失败',
    err_CACHE_FAILED: 'HTTP 缓存清理失败',
    err_HISTORY_AND_CACHE_FAILED: '历史和缓存清理均失败',
    err_CLEANUP_FAILED: '清理未能完成',
    toastCleanAllPartial: '批量清理部分完成：成功 {success}/{total} 条（删除历史 {count} 条）',
    toastCleanAllFailed: '批量清理失败：共 {total} 条规则未能成功完成',
    // Settings page
    navRules: '网站规则',
    navModes: '自动清理与偏好',
    navLogs: '清理日志',
    navBackup: '导入 / 导出',
    sectionAddRule: '添加网站规则',
    inputDomainPlaceholder: '输入域名或网址，例如 example.com',
    btnAddRule: '添加规则',
    btnCleanAllConfigured: '立即清理全部已配置网站',
    tableColDomain: '域名',
    tableColEnabled: '启用',
    tableColSubdomains: '包含子域名',
    tableColHistory: '清理 History',
    tableColCache: '清理 Cache',
    tableColLastCleaned: '最近清理时间',
    tableColActions: '操作',
    btnCleanRule: '清理',
    btnEdit: '编辑',
    btnSave: '保存',
    btnDelete: '删除',
    emptyRulesText: '暂未添加任何网站规则。只会清理此处添加并启用的网站。',
    editModalTitle: '编辑网站规则',
    modesSectionTitle: '自动清理触发模式',
    modeATitle: '模式 A：关闭网站最后一个标签页时清理',
    modeADesc: '当所有 Chrome 窗口中匹配该网站的最后一个标签页关闭后自动清理（推荐开启）。',
    modeBTitle: '模式 B：离开指定网站时清理',
    modeBDesc: '在当前标签页导航至其他域名，且没有其他标签页访问原网站时自动清理。',
    modeCTitle: '模式 C：浏览器关闭与重新启动时清理',
    modeCDesc: '在窗口关闭时尽力执行清理，并持久化待处理任务，在下次启动 Chrome 时自动补充执行未完成任务。',
    prefsSectionTitle: '界面与日志偏好',
    prefLanguage: '界面语言',
    langAuto: '跟随浏览器',
    langZh: '简体中文',
    langEn: 'English',
    prefTheme: '外观主题',
    themeSystem: '跟随系统',
    themeLight: '浅色模式',
    themeDark: '深色模式',
    prefLogging: '启用脱敏清理日志（最多保留 100 条）',
    safetyNoticeTitle: '数据安全边界说明',
    safetyNoticeBody: '本扩展仅清理目标网站的 Browsing History 与 HTTP Cache，绝不删除 Cookies、LocalStorage、IndexedDB、CacheStorage、Service Workers 或保存的密码。注意：网站服务端自身的会话超时不受本扩展控制。',
    logsSectionTitle: '最近清理日志',
    btnClearLogs: '清空日志',
    emptyLogsText: '暂无清理日志。',
    logColTime: '执行时间',
    logColDomain: '规则域名',
    logColTrigger: '触发原因',
    logColHistoryCount: '删除历史数',
    logColCacheStatus: '缓存状态',
    logColResult: '状态',
    backupSectionTitle: '配置导入与导出',
    backupDesc: '导出的 JSON 文件仅包含网站规则与界面设置，不包含任何浏览历史、Origin 记录或认证信息。',
    btnExportJson: '导出配置 JSON',
    btnImportMerge: '合并导入 JSON',
    btnImportReplace: '覆盖导入 JSON',
    confirmParentScope: '此次清理将覆盖 {domain} 及其全部子域名，而不只是当前网站。确认继续？',
    confirmImportScope: '即将以 {mode} 模式导入 {count} 条规则，可能启用自动删除。请核实范围和设置（最多预览 20 条）；确认继续？',
    confirmCleanAll: '确定立即清理全部已配置且启用的网站规则（共 {count} 条）吗？',
    confirmDeleteRule: '确定删除域名规则 {domain} 吗？',
    confirmReplaceImport: '覆盖导入将替换当前全部网站规则，是否继续？',
    importSuccess: '导入成功：新增 {added} 条，更新 {updated} 条（当前共 {total} 条规则）',
    // Status & Triggers
    status_success: '成功',
    status_partial: '部分完成',
    status_failed: '失败',
    status_skipped: '已跳过',
    cache_cleaned: '已清理',
    cache_skipped_disabled: '未启用',
    cache_skipped_no_origins: '无已知访问 Origin',
    cache_failed: '执行失败',
    trigger_tab_close: '关闭最后标签页',
    trigger_domain_leave: '离开网站导航',
    trigger_browser_close: '窗口关闭清理',
    trigger_startup_compensation: '启动补充清理',
    trigger_manual_current: '手动清理当前网站',
    trigger_manual_rule: '手动清理单条规则',
    trigger_manual_all_rules: '手动清理全部规则',
    // Errors
    err_EMPTY_INPUT: '请输入有效的域名或网址',
    err_WILDCARD_NOT_ALLOWED: '请直接输入标准域名（如 example.com），并通过「包含子域名」开关控制范围',
    err_UNSUPPORTED_PROTOCOL: '仅支持 HTTP/HTTPS 网站域名，不支持浏览器内部协议',
    err_INVALID_DOMAIN: '域名格式无效，请输入如 example.com 的标准域名',
    err_DUPLICATE_DOMAIN: '该域名规则已存在',
    err_NO_CLEAN_TARGET_SELECTED: '请至少勾选「浏览历史」或「HTTP 缓存」中的一项',
    err_RULE_NOT_FOUND: '未找到指定规则',
    err_INVALID_IMPORT_FORMAT: '配置文件格式无效，请选择由 Site Cleaner 导出的 JSON 文件',
    err_INVALID_RULE_IN_IMPORT: '导入文件中包含无效域名规则',
    err_INVALID_RULE_IN_IMPORT_DETAIL: '导入文件中包含无效域名规则：{domain}',
    err_IMPORT_TOO_LARGE: '导入规则数量超出安全上限',
    err_NO_ENABLED_RULES: '当前没有已启用的网站规则可清理',
    ariaToggleRuleEnabled: '启用或停用规则 {domain}',
    ariaToggleRuleSubdomains: '{domain} 包含子域名',
    ariaToggleRuleHistory: '{domain} 清理浏览历史',
    ariaToggleRuleCache: '{domain} 清理 HTTP 缓存',
    neverCleaned: '从未清理'
  },
  en: {
    appTitle: 'Site Cleaner',
    appSubtitle: 'Targeted history & HTTP cache cleaner (preserves logins)',
    globalEnabled: 'Auto-Clean Master Switch',
    globalSwitchTitle: 'Auto-Clean Master Switch',
    globalActiveHint: 'Auto-cleanup active',
    globalPausedHint: 'Auto-cleanup paused',
    currentSiteLabel: 'Current Website',
    unsupportedSite: 'Unsupported page (non-HTTP/HTTPS page)',
    ruleStatusConfiguredEnabled: 'Cleanup rule enabled',
    ruleStatusConfiguredSubdomain: 'Covered by parent domain rule',
    ruleStatusParentDisabled: 'Parent domain rule disabled',
    ruleStatusConfiguredDisabled: 'Rule added (currently disabled)',
    ruleStatusNotConfigured: 'No cleanup rule configured',
    btnAddCurrentSite: 'Add Current Website',
    btnEnableCurrentRule: 'Enable Rule',
    btnDisableCurrentRule: 'Disable Rule',
    btnCleanCurrentNow: 'Clean Current Website Now',
    btnOpenSettings: 'Settings & Rules',
    managedSitesCount: 'Managed Sites',
    lastCleanLabel: 'Last Cleanup',
    lastCleanNone: 'No cleanup yet',
    confirmUnconfiguredTitle: 'Confirm One-Time Cleanup Scope',
    confirmUnconfiguredDesc: 'This site has no saved rule. Confirm what to clean right now (Cookies and login storage are never touched):',
    confirmDisabledRuleTitle: 'Confirm Manual Cleanup Scope',
    confirmDisabledRuleDesc: 'This rule is currently disabled. Confirm what to clean right now (Cookies and login storage are never touched):',
    optCleanHistory: 'Clean Browsing History',
    optCleanCache: 'Clean HTTP Cache',
    optIncludeSubdomains: 'Include Subdomains',
    btnConfirmClean: 'Clean Now',
    btnCancel: 'Cancel',
    toastRuleAdded: 'Rule added for current website',
    toastRuleAddedWithPortHint: 'Added rule for {domain} (applies to all ports on this host)',
    toastRuleAddedSubdomainCovered: 'Added rule for {domain} (note: parent subdomain rule {parent} also applies)',
    toastRuleUpdated: 'Rule status updated',
    toastCleanSuccess: 'Cleaned ({count} history URLs removed)',
    toastCleanPartial: 'Partially completed: {detail}',
    toastCleanFailed: 'Cleanup failed: {detail}',
    toastCleanSkipped: 'Not cleaned: {detail}',
    toastBatchSkipped: 'Rules skipped: {skipped}/{total}',
    err_PUBLIC_SUFFIX_SUBDOMAINS: 'Subdomain cleanup is not allowed on a public suffix; enter a specific site',
    err_RULE_CHANGED: 'The rule changed or cleanup was paused',
    err_UNSAFE_RULE: 'An unsafe cleanup scope was blocked',
    err_HISTORY_FAILED: 'History cleanup failed',
    err_CACHE_FAILED: 'HTTP cache cleanup failed',
    err_HISTORY_AND_CACHE_FAILED: 'Both history and cache cleanup failed',
    err_CLEANUP_FAILED: 'Cleanup could not be completed',
    toastCleanAllPartial: 'Batch cleanup partial: {success}/{total} succeeded ({count} history URLs removed)',
    toastCleanAllFailed: 'Batch cleanup failed ({total} rules failed)',
    // Settings page
    navRules: 'Website Rules',
    navModes: 'Auto Modes & Preferences',
    navLogs: 'Cleanup Logs',
    navBackup: 'Import / Export',
    sectionAddRule: 'Add Website Rule',
    inputDomainPlaceholder: 'Enter domain or URL, e.g. example.com',
    btnAddRule: 'Add Rule',
    btnCleanAllConfigured: 'Clean All Configured Sites Now',
    tableColDomain: 'Domain',
    tableColEnabled: 'Enabled',
    tableColSubdomains: 'Subdomains',
    tableColHistory: 'History',
    tableColCache: 'HTTP Cache',
    tableColLastCleaned: 'Last Cleaned',
    tableColActions: 'Actions',
    btnCleanRule: 'Clean',
    btnEdit: 'Edit',
    btnSave: 'Save',
    btnDelete: 'Delete',
    emptyRulesText: 'No website rules configured yet. Only websites explicitly listed and enabled here will be cleaned.',
    editModalTitle: 'Edit Website Rule',
    modesSectionTitle: 'Automatic Cleanup Modes',
    modeATitle: 'Mode A: Clean when closing last tab of website',
    modeADesc: 'Automatically clean after the last matching tab across all Chrome windows closes (recommended).',
    modeBTitle: 'Mode B: Clean when leaving website',
    modeBDesc: 'Clean when navigating away to another domain in the current tab while no other tabs remain on the site.',
    modeCTitle: 'Mode C: Clean on browser close & next startup',
    modeCDesc: 'Attempt cleanup during window shutdown and persist pending tasks to compensate automatically on next Chrome startup.',
    prefsSectionTitle: 'Appearance & Logging',
    prefLanguage: 'Language',
    langAuto: 'Browser Default',
    langZh: '简体中文',
    langEn: 'English',
    prefTheme: 'Theme',
    themeSystem: 'System',
    themeLight: 'Light',
    themeDark: 'Dark',
    prefLogging: 'Enable sanitized cleanup logs (up to 100 entries)',
    safetyNoticeTitle: 'Data Safety Guarantee',
    safetyNoticeBody: 'Site Cleaner ONLY removes Browsing History and HTTP Cache for configured rules. Cookies, LocalStorage, IndexedDB, CacheStorage, Service Workers, and Passwords are NEVER deleted. Server-side session expiration remains governed by each website.',
    logsSectionTitle: 'Sanitized Cleanup Logs',
    btnClearLogs: 'Clear Logs',
    emptyLogsText: 'No cleanup logs recorded.',
    logColTime: 'Time',
    logColDomain: 'Rule Domain',
    logColTrigger: 'Trigger',
    logColHistoryCount: 'History Deleted',
    logColCacheStatus: 'Cache API',
    logColResult: 'Status',
    backupSectionTitle: 'Import & Export Configuration',
    backupDesc: 'Exported JSON contains only website rules and preferences—never browsing history, visited origins, or credentials.',
    btnExportJson: 'Export Rules JSON',
    btnImportMerge: 'Import & Merge JSON',
    btnImportReplace: 'Import & Replace JSON',
    confirmParentScope: 'This will clean {domain} and all its subdomains, not just the current site. Continue?',
    confirmImportScope: 'Import {count} rules in {mode} mode; this may enable automatic deletion. Review scope and settings (first 20 rules shown). Continue?',
    confirmCleanAll: 'Clean all enabled website rules ({count} rules) right now?',
    confirmDeleteRule: 'Delete rule for {domain}?',
    confirmReplaceImport: 'Replace import will overwrite all existing website rules. Continue?',
    importSuccess: 'Imported: {added} added, {updated} updated ({total} total rules)',
    // Status & Triggers
    status_success: 'Success',
    status_partial: 'Partial',
    status_failed: 'Failed',
    status_skipped: 'Skipped',
    cache_cleaned: 'Cleaned',
    cache_skipped_disabled: 'Disabled',
    cache_skipped_no_origins: 'No Visited Origins',
    cache_failed: 'Failed',
    trigger_tab_close: 'Last Tab Closed',
    trigger_domain_leave: 'Left Website',
    trigger_browser_close: 'Window Closing',
    trigger_startup_compensation: 'Startup Compensation',
    trigger_manual_current: 'Manual (Current Site)',
    trigger_manual_rule: 'Manual (Single Rule)',
    trigger_manual_all_rules: 'Manual (All Rules)',
    // Errors
    err_EMPTY_INPUT: 'Please enter a valid domain or URL',
    err_WILDCARD_NOT_ALLOWED: 'Enter a standard domain (e.g. example.com) and use the Include Subdomains toggle',
    err_UNSUPPORTED_PROTOCOL: 'Only HTTP/HTTPS websites are supported',
    err_INVALID_DOMAIN: 'Invalid domain format (example: example.com)',
    err_DUPLICATE_DOMAIN: 'A rule for this domain already exists',
    err_NO_CLEAN_TARGET_SELECTED: 'Select at least History or HTTP Cache',
    err_RULE_NOT_FOUND: 'Rule not found',
    err_INVALID_IMPORT_FORMAT: 'Invalid configuration JSON file',
    err_INVALID_RULE_IN_IMPORT: 'Imported file contains an invalid domain rule',
    err_INVALID_RULE_IN_IMPORT_DETAIL: 'Imported file contains an invalid domain rule: {domain}',
    err_IMPORT_TOO_LARGE: 'Imported rule list exceeds safety limit',
    err_NO_ENABLED_RULES: 'No enabled website rules to clean',
    ariaToggleRuleEnabled: 'Enable or disable rule {domain}',
    ariaToggleRuleSubdomains: 'Include subdomains for {domain}',
    ariaToggleRuleHistory: 'Clean browsing history for {domain}',
    ariaToggleRuleCache: 'Clean HTTP cache for {domain}',
    neverCleaned: 'Never'
  }
};

export function resolveLanguage(langSetting = 'auto') {
  if (langSetting === 'zh' || langSetting === 'en') {
    return langSetting;
  }
  const raw = globalThis.chrome?.i18n?.getUILanguage?.()
    || globalThis.navigator?.language
    || 'zh';
  return String(raw).toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function createTranslator(langSetting = 'auto') {
  const lang = resolveLanguage(langSetting);
  const dict = MESSAGES[lang] || MESSAGES.zh;
  return function t(key, vars = {}) {
    let template = dict[key] ?? MESSAGES.en[key] ?? key;
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
    return template;
  };
}

export function applyTranslationsToDom(root, t, lang = 'zh') {
  if (globalThis.document?.documentElement) {
    globalThis.document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) {
      el.textContent = t(key);
    }
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) {
      el.setAttribute('placeholder', t(key));
    }
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) {
      el.setAttribute('title', t(key));
    }
  });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria-label');
    if (key) {
      el.setAttribute('aria-label', t(key));
    }
  });
}

/**
 * Formats a single-rule cleanup response (`SC_CLEAN_RULE` / `SC_CLEAN_ADHOC_SITE`) into UI feedback.
 * @param {object} response
 * @param {(key: string, vars?: object) => string} t
 * @returns {{ message: string, isError: boolean }}
 */
export function formatSingleCleanupOutcome(response, t) {
  if (!response?.ok) {
    const detail = response?.errorCode
      ? t(`err_${response.errorCode}`)
      : (response?.error || 'Error');
    return { message: t('toastCleanFailed', { detail }), isError: true };
  }

  const res = response.result || {};
  const fixedError = res.errorCode ? t(`err_${res.errorCode}`) : null;
  if (res.status === 'skipped') {
    const detail = fixedError || (res.cacheStatus === 'skipped_no_origins'
      ? t('cache_skipped_no_origins') : t('status_skipped'));
    return { message: t('toastCleanSkipped', { detail }), isError: false };
  }
  if (res.status === 'success') {
    return {
      message: t('toastCleanSuccess', { count: res.deletedHistoryCount ?? 0 }),
      isError: false
    };
  }
  if (res.status === 'partial') {
    const detail = fixedError || (res.cacheStatus ? t(`cache_${res.cacheStatus}`) : t('status_partial'));
    return {
      message: t('toastCleanPartial', { detail }),
      isError: true
    };
  }
  return {
    message: t('toastCleanFailed', { detail: fixedError || t('status_failed') }),
    isError: true
  };
}

/**
 * Formats a batch cleanup response (`SC_CLEAN_ALL_RULES`) into UI feedback.
 * @param {object} response
 * @param {(key: string, vars?: object) => string} t
 * @returns {{ message: string, isError: boolean }}
 */
export function formatBatchCleanupOutcome(response, t) {
  if (!response?.ok) {
    const detail = response?.errorCode
      ? t(`err_${response.errorCode}`)
      : (response?.error || 'Error');
    return { message: t('toastCleanFailed', { detail }), isError: true };
  }

  const summary = response.summary || {};
  const partialOrFailedCount = summary.partialOrFailedCount ?? 0;
  const successCount = summary.successCount ?? 0;
  const totalRules = summary.totalRules ?? 0;
  const totalDeletedHistory = summary.totalDeletedHistory ?? 0;

  const skippedCount = summary.skippedCount ?? 0;
  if (partialOrFailedCount === 0 && skippedCount > 0) {
    return {
      message: t('toastBatchSkipped', { skipped: skippedCount, total: totalRules }),
      isError: false
    };
  }
  if (partialOrFailedCount === 0) {
    return {
      message: t('toastCleanSuccess', { count: totalDeletedHistory }),
      isError: false
    };
  }
  if (successCount > 0) {
    return {
      message: t('toastCleanAllPartial', {
        success: successCount,
        total: totalRules,
        count: totalDeletedHistory
      }),
      isError: true
    };
  }
  return {
    message: t('toastCleanAllFailed', { total: totalRules }),
    isError: true
  };
}

export function applyTheme(theme = 'system') {
  const docEl = document.documentElement;
  if (theme === 'light' || theme === 'dark') {
    docEl.setAttribute('data-theme', theme);
  } else {
    docEl.removeAttribute('data-theme');
  }
}

export function formatTimestamp(ts, lang = 'zh') {
  if (!ts || typeof ts !== 'number') return '';
  try {
    return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString();
  }
}
