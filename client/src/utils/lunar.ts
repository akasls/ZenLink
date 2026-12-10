/**
 * Zero-dependency Chinese Lunar Calendar helper powered by native Intl Chinese calendar.
 */

export interface LunarDateInfo {
  monthText: string; // e.g. "十一月" | "正月" | "腊月"
  dayText: string;   // e.g. "初二" | "十五" | "廿八"
  fullText: string;  // e.g. "十一月初二"
  shortText: string; // e.g. "初二" (or monthText on day 1, e.g. "十一月")
  weekday: string;   // e.g. "星期四"
  weekdayShort: string; // e.g. "周四"
}

const LUNAR_DAYS = [
  '',
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

const WEEKDAYS_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const WEEKDAYS_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

let lunarFormatter: Intl.DateTimeFormat | null = null;
try {
  lunarFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
    month: 'long',
    day: 'numeric',
  });
} catch {
  lunarFormatter = null;
}

const cache = new Map<string, LunarDateInfo>();

export function getLunarInfo(date: Date): LunarDateInfo {
  const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const dow = date.getDay();
  const weekday = WEEKDAYS_FULL[dow] || '';
  const weekdayShort = WEEKDAYS_SHORT[dow] || '';

  let monthText = '';
  let dayNum = 0;

  if (lunarFormatter) {
    try {
      const parts = lunarFormatter.formatToParts(date);
      for (const p of parts) {
        if (p.type === 'month') monthText = p.value;
        if (p.type === 'day') dayNum = Number(p.value) || 0;
      }
    } catch {}
  }

  // Normalize e.g. "一月" -> "正月", "十二月" -> "腊月"
  if (monthText === '一月') monthText = '正月';
  else if (monthText === '十二月') monthText = '腊月';

  const dayText = LUNAR_DAYS[dayNum] || (dayNum > 0 ? `${dayNum}日` : '');
  const fullText = monthText && dayText ? `${monthText}${dayText}` : '';
  const shortText = dayNum === 1 && monthText ? monthText : dayText;

  const info: LunarDateInfo = {
    monthText,
    dayText,
    fullText,
    shortText,
    weekday,
    weekdayShort,
  };
  if (cache.size >= 400) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, info);
  return info;
}
