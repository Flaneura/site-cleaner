import { createCoordinator } from '../core/coordinator.js';
import { updateSettings } from '../core/storage.js';

const coordinator = createCoordinator();

// Register all Manifest V3 listeners synchronously at top-level
coordinator.registerListeners();

chrome.runtime.onInstalled.addListener(async () => {
  try {
    // Atomically ensure default settings exist while preserving any prior user settings on extension update
    await updateSettings({});
    await coordinator.ensureReady();
  } catch (err) {
    console.error('[SiteCleaner] onInstalled error:', err);
  }
});

// Trigger initial boot reconciliation whenever the Service Worker spins up
coordinator.ensureReady().catch((err) => {
  console.error('[SiteCleaner] initial boot error:', err);
});
