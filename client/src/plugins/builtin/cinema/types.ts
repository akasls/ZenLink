export interface DoubanItem {
  id: string;
  title: string;
  rate: string;
  cover: string;
  url: string;
  isNew: boolean;
}

export interface CmsSource {
  id: string;
  name: string;
  apiUrl: string;
  enabled: boolean;
}

export interface CinemaEpisode {
  name: string;
  url: string;
  proxyUrl?: string;
  isM3u8: boolean;
}

export interface CinemaPlayGroup {
  name: string;
  episodes: CinemaEpisode[];
}

export interface CinemaVodItem {
  sourceName: string;
  vodId: string;
  title: string;
  pic: string;
  year: string;
  area: string;
  typeName: string;
  remarks: string;
  actor: string;
  content: string;
  groups: CinemaPlayGroup[];
}

export interface CinemaHistoryEntry {
  key: string;
  vod: CinemaVodItem;
  groupIdx: number;
  episodeIdx: number;
  episodeName: string;
  currentTime: number;
  duration: number;
  updatedAt: number;
}

export interface SourcePingResult {
  ok: boolean;
  latencyMs: number;
  status: number;
}

export interface SkipRule {
  introSec: number;
  outroSec: number;
}

export function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}
