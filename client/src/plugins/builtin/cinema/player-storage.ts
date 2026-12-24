import type { SkipRule } from './types';

const PLAYER_PREFS_KEY = 'zl_cinema_player_prefs_v1';
const SKIP_MAP_ADMIN_KEY = 'zl_cinema_skip_map_v1';
const SKIP_MAP_GUEST_KEY = 'zl_cinema_skip_map_guest_v1';
const LEGACY_SKIP_ADMIN_KEY = 'zl_cinema_skip_v1';
const LEGACY_SKIP_GUEST_KEY = 'zl_cinema_skip_guest_v1';

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const SKIP_PRESETS = [0, 60, 90, 120, 150] as const;

export interface PlayerPrefs {
  volume: number;
  muted: boolean;
  playbackRate: number;
}

export function loadPlayerPrefs(): PlayerPrefs {
  try {
    const raw = localStorage.getItem(PLAYER_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const vol = typeof p?.volume === 'number' && Number.isFinite(p.volume) ? Math.max(0, Math.min(1, p.volume)) : 1;
      const rate = (PLAYBACK_RATES as readonly number[]).includes(Number(p?.playbackRate)) ? Number(p.playbackRate) : 1;
      return { volume: vol, muted: Boolean(p?.muted), playbackRate: rate };
    }
  } catch {}
  return { volume: 1, muted: false, playbackRate: 1 };
}

export function savePlayerPrefs(prefs: PlayerPrefs) {
  try {
    localStorage.setItem(
      PLAYER_PREFS_KEY,
      JSON.stringify({
        volume: prefs.volume,
        muted: prefs.muted,
        playbackRate: prefs.playbackRate,
      })
    );
  } catch {}
}

function getSkipMapKey(isLoggedIn: boolean): string {
  return isLoggedIn ? SKIP_MAP_ADMIN_KEY : SKIP_MAP_GUEST_KEY;
}

function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function loadSkipMap(isLoggedIn: boolean): Record<string, SkipRule> {
  try {
    const raw = localStorage.getItem(getSkipMapKey(isLoggedIn));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {}
  return {};
}

export function loadLegacySkip(isLoggedIn: boolean): SkipRule {
  try {
    const raw = localStorage.getItem(isLoggedIn ? LEGACY_SKIP_ADMIN_KEY : LEGACY_SKIP_GUEST_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        introSec: Math.max(0, Math.min(600, Math.round(Number(p?.introSec) || 0))),
        outroSec: Math.max(0, Math.min(600, Math.round(Number(p?.outroSec) || 0))),
      };
    }
  } catch {}
  return { introSec: 0, outroSec: 0 };
}

export function loadTitleSkipRule(title: string, isLoggedIn: boolean): SkipRule {
  const key = normalizeTitleKey(title);
  if (!key) return { introSec: 0, outroSec: 0 };
  const map = loadSkipMap(isLoggedIn);
  const hit = map[key];
  if (hit) {
    return {
      introSec: Math.max(0, Math.min(600, Math.round(Number(hit.introSec) || 0))),
      outroSec: Math.max(0, Math.min(600, Math.round(Number(hit.outroSec) || 0))),
    };
  }
  return { introSec: 0, outroSec: 0 };
}

export function saveTitleSkipRule(title: string, rule: SkipRule, isLoggedIn: boolean) {
  const key = normalizeTitleKey(title);
  if (!key) return;
  try {
    const map = loadSkipMap(isLoggedIn);
    if (rule.introSec === 0 && rule.outroSec === 0) {
      delete map[key];
    } else {
      map[key] = { introSec: rule.introSec, outroSec: rule.outroSec };
    }
    const keys = Object.keys(map);
    if (keys.length > 100) {
      for (const oldKey of keys.slice(0, keys.length - 100)) {
        delete map[oldKey];
      }
    }
    localStorage.setItem(getSkipMapKey(isLoggedIn), JSON.stringify(map));
  } catch {}
}
