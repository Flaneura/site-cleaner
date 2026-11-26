import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../core/constants.js';
import { createCoordinator } from '../core/coordinator.js';
import { sanitizeSettings } from '../core/storage.js';

const coordinator = createCoordinator();

// Register all Manifest V3 listeners synchronously at top-level
coordinator.registerListeners();

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!existing[STORAGE_KEYS.SETTINGS]) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: sanitizeSettings(DEFAULT_SETTINGS)
    });
  }
  await coordinator.ensureReady();
});

// Trigger initial boot reconciliation whenever the Service Worker spins up
coordinator.ensureReady().catch((err) => {
  console.error('[SiteCleaner] initial boot error:', err);
});
