export const APP_VERSION = '0.1.1';

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'sc_settings',
  RULES: 'sc_rules',
  OBSERVED_ORIGINS: 'sc_observed_origins',
  TAB_STATE: 'sc_tab_state',
  SESSION_DIRTY: 'sc_session_dirty',
  PENDING_TASKS: 'sc_pending_tasks',
  LOGS: 'sc_logs',
  LAST_SUMMARY: 'sc_last_summary'
});

export const SESSION_KEYS = Object.freeze({
  BOOT_STATE: 'sc_session_boot'
});

export const DEFAULT_SETTINGS = Object.freeze({
  globalEnabled: true,
  modeCloseLastTab: true,    // Mode A: clean when last matching tab closes (default ON)
  modeLeaveSite: false,      // Mode B: clean when navigating away with no other open tab (default OFF)
  modeBrowserClose: true,    // Mode C: clean on browser close + next startup compensation (default ON)
  loggingEnabled: true,
  maxLogEntries: 100,
  language: 'auto',          // 'auto' | 'zh' | 'en'
  theme: 'system'            // 'system' | 'light' | 'dark'
});

export const DEFAULT_RULE_OPTIONS = Object.freeze({
  enabled: true,
  includeSubdomains: false,
  cleanHistory: true,
  cleanCache: true
});

export const LIMITS = Object.freeze({
  MAX_LOG_ENTRIES: 100,
  MAX_ORIGINS_PER_RULE: 200,
  HISTORY_SEARCH_BATCH_SIZE: 1000,
  MAX_HISTORY_PAGES: 200,
  ORIGIN_DISCOVERY_BATCH_SIZE: 200,
  ORIGIN_DISCOVERY_MAX_PAGES: 2,
  MAX_TASK_ATTEMPTS: 3
});

export const TRIGGER_REASONS = Object.freeze({
  TAB_CLOSE: 'tab_close',
  DOMAIN_LEAVE: 'domain_leave',
  BROWSER_CLOSE: 'browser_close',
  STARTUP_COMPENSATION: 'startup_compensation',
  MANUAL_CURRENT: 'manual_current',
  MANUAL_RULE: 'manual_rule',
  MANUAL_ALL_RULES: 'manual_all_rules'
});

export const CACHE_STATUS = Object.freeze({
  CLEANED: 'cleaned',
  SKIPPED_DISABLED: 'skipped_disabled',
  SKIPPED_NO_ORIGINS: 'skipped_no_origins',
  FAILED: 'failed'
});

export const TASK_STATUS = Object.freeze({
  SUCCESS: 'success',
  PARTIAL: 'partial',
  FAILED: 'failed',
  SKIPPED: 'skipped'
});
