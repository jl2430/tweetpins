/**
 * Chrome Storage Utilities for TweetPins Extension
 * Handles persisting user settings using chrome.storage.sync
 */

import {
  DEFAULT_DELAY_MIN_MS,
  DEFAULT_DELAY_MAX_MS,
  DEFAULT_STAGNANT_LIMIT,
  DEFAULT_MAX_TWEETS,
} from "../constants";

// ============================================================================
// Types
// ============================================================================

export interface ExtensionSettings {
  delayMinMs: number;
  delayMaxMs: number;
  stagnantLimit: number;
  maxTweets: number;
}

// ============================================================================
// Defaults
// ============================================================================

export const DEFAULT_SETTINGS: ExtensionSettings = {
  delayMinMs: DEFAULT_DELAY_MIN_MS,
  delayMaxMs: DEFAULT_DELAY_MAX_MS,
  stagnantLimit: DEFAULT_STAGNANT_LIMIT,
  maxTweets: DEFAULT_MAX_TWEETS,
};

// ============================================================================
// Validation
// ============================================================================

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Normalize and validate settings, applying defaults for invalid values
 */
export function normalizeSettings(raw: Partial<ExtensionSettings>): ExtensionSettings {
  const delayMinMs = typeof raw.delayMinMs === "number" && Number.isFinite(raw.delayMinMs)
    ? clamp(raw.delayMinMs, 0, 120000)
    : DEFAULT_SETTINGS.delayMinMs;

  const delayMaxMs = typeof raw.delayMaxMs === "number" && Number.isFinite(raw.delayMaxMs)
    ? clamp(raw.delayMaxMs, 0, 120000)
    : DEFAULT_SETTINGS.delayMaxMs;

  const stagnantLimit = typeof raw.stagnantLimit === "number" && Number.isFinite(raw.stagnantLimit)
    ? clamp(Math.floor(raw.stagnantLimit), 1, 50)
    : DEFAULT_SETTINGS.stagnantLimit;

  const maxTweets = typeof raw.maxTweets === "number" && Number.isFinite(raw.maxTweets)
    ? clamp(Math.floor(raw.maxTweets), 0, 100000)
    : DEFAULT_SETTINGS.maxTweets;

  return {
    delayMinMs: Math.min(delayMinMs, delayMaxMs),
    delayMaxMs: Math.max(delayMinMs, delayMaxMs),
    stagnantLimit,
    maxTweets,
  };
}

// ============================================================================
// Storage Operations
// ============================================================================

const STORAGE_KEY = "tweetpins_settings";

/**
 * Load settings from chrome.storage.sync
 * Returns default settings if not found or on error
 */
export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const result = await chrome.storage.sync.get(STORAGE_KEY);
    const raw = result[STORAGE_KEY];
    if (raw && typeof raw === "object") {
      return normalizeSettings(raw as Partial<ExtensionSettings>);
    }
  } catch (err) {
    console.warn("[storage] Failed to load settings:", err);
  }
  return { ...DEFAULT_SETTINGS };
}

/**
 * Save settings to chrome.storage.sync
 * Merges with existing settings
 */
export async function saveSettings(settings: Partial<ExtensionSettings>): Promise<void> {
  try {
    const current = await loadSettings();
    const merged = normalizeSettings({ ...current, ...settings });
    await chrome.storage.sync.set({ [STORAGE_KEY]: merged });
  } catch (err) {
    console.warn("[storage] Failed to save settings:", err);
  }
}

/**
 * Clear all settings from storage
 */
export async function clearSettings(): Promise<void> {
  try {
    await chrome.storage.sync.remove(STORAGE_KEY);
  } catch (err) {
    console.warn("[storage] Failed to clear settings:", err);
  }
}
