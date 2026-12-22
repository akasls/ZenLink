import { safeFetch, getBoundedResponseBuffer } from './meta-scraper.js';

export interface WeatherCurrent {
  temp: number;
  feelsLike: number;
  humidity: number;
  pressure: number;
  precipitation: number;
  windSpeed: number;
  windDir: string;
  windScale: string;
  code: number;
  text: string;
  icon: string;
  isDay: boolean;
  tempMax: number;
  tempMin: number;
  sunrise: string;
  sunset: string;
  aqi: number;
  aqiLevel: string;
  advice: string;
}

export interface WeatherHourlyItem {
  time: string;
  temp: number;
  code: number;
  text: string;
  icon: string;
  precipProb: number;
  windSpeed: number;
}

export interface WeatherDailyItem {
  date: string;
  label: string;
  code: number;
  text: string;
  icon: string;
  tempMax: number;
  tempMin: number;
  precipProb: number;
}

export interface WeatherPayload {
  city: string;
  region: string;
  updatedAt: string;
  current: WeatherCurrent;
  hourly: WeatherHourlyItem[];
  daily: WeatherDailyItem[];
}

export class WeatherServiceError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const WMO_DESC: Record<number, { text: string; icon: string }> = {
  0: { text: '晴', icon: 'sun' },
  1: { text: '晴间多云', icon: 'partly-cloudy' },
  2: { text: '多云', icon: 'partly-cloudy' },
  3: { text: '阴', icon: 'cloudy' },
  45: { text: '雾', icon: 'fog' },
  48: { text: '冻雾', icon: 'fog' },
  51: { text: '毛毛雨', icon: 'drizzle' },
  53: { text: '小雨', icon: 'drizzle' },
  55: { text: '细雨', icon: 'rain' },
  61: { text: '小雨', icon: 'rain' },
  63: { text: '中雨', icon: 'rain' },
  65: { text: '大雨', icon: 'heavy-rain' },
  66: { text: '冻雨', icon: 'rain' },
  67: { text: '强冻雨', icon: 'heavy-rain' },
  71: { text: '小雪', icon: 'snow' },
  73: { text: '中雪', icon: 'snow' },
  75: { text: '大雪', icon: 'snow' },
  77: { text: '雪粒', icon: 'snow' },
  80: { text: '阵雨', icon: 'rain' },
  81: { text: '强阵雨', icon: 'heavy-rain' },
  82: { text: '暴雨', icon: 'heavy-rain' },
  85: { text: '阵雪', icon: 'snow' },
  86: { text: '暴雪', icon: 'snow' },
  95: { text: '雷阵雨', icon: 'storm' },
  96: { text: '雷阵雨伴冰雹', icon: 'storm' },
  99: { text: '强雷暴', icon: 'storm' },
};

function describeWmo(code: number): { text: string; icon: string } {
  return WMO_DESC[code] || { text: '多云', icon: 'partly-cloudy' };
}

function windDirLabel(deg: number): string {
  const dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function windScale(kmh: number): string {
  if (kmh < 1) return '0级';
  if (kmh < 6) return '1级';
  if (kmh < 12) return '2级';
  if (kmh < 20) return '3级';
  if (kmh < 29) return '4级';
  if (kmh < 39) return '5级';
  if (kmh < 50) return '6级';
  if (kmh < 62) return '7级';
  return '8级+';
}

function aqiInfo(aqi: number | null): { value: number; level: string; advice: string } {
  const v = aqi != null && Number.isFinite(aqi) ? Math.round(aqi) : 28;
  if (v <= 50) return { value: v, level: '优', advice: '空气清新，非常适合户外活动与开窗通风。' };
  if (v <= 100) return { value: v, level: '良', advice: '空气质量良好，各类人群均可正常户外活动。' };
  if (v <= 150) return { value: v, level: '轻度污染', advice: '敏感人群请适当减少长时间户外剧烈运动。' };
  if (v <= 200) return { value: v, level: '中度污染', advice: '建议减少户外停留，外出可佩戴口罩。' };
  return { value: v, level: '重度污染', advice: '尽量室内活动并开启空气净化设备。' };
}

const WEATHER_TTL_MS = 15 * 60 * 1000;
const WEATHER_MAX_CACHE = 32;
const GEO_TTL_MS = 24 * 60 * 60 * 1000;
const GEO_MAX_CACHE = 128;
const weatherCache = new Map<string, { expiresAt: number; data: WeatherPayload }>();
const geoCache = new Map<string, { expiresAt: number; data: { lat: number; lon: number; cityName: string; regionName: string } }>();
const inFlightWeather = new Map<string, Promise<WeatherPayload>>();

function coalesceWeatherFetch(
  cacheKey: string,
  staleFallback: WeatherPayload | undefined,
  fetcher: () => Promise<WeatherPayload>
): Promise<WeatherPayload> {
  const existing = inFlightWeather.get(cacheKey);
  if (existing) return existing;
  const promise = fetcher()
    .catch((err) => {
      if (staleFallback) {
        return staleFallback;
      }
      throw err;
    })
    .finally(() => {
      if (inFlightWeather.get(cacheKey) === promise) {
        inFlightWeather.delete(cacheKey);
      }
    });
  inFlightWeather.set(cacheKey, promise);
  return promise;
}

function pruneExpiredWeatherCache(now: number) {
  for (const [k, entry] of weatherCache.entries()) {
    if (entry.expiresAt <= now) {
      weatherCache.delete(k);
    }
  }
  for (const [k, entry] of geoCache.entries()) {
    if (entry.expiresAt <= now) {
      geoCache.delete(k);
    }
  }
}

function touchWeatherCache(key: string, entry: { expiresAt: number; data: WeatherPayload }) {
  weatherCache.delete(key);
  weatherCache.set(key, entry);
}

function setWeatherCache(key: string, data: WeatherPayload, now = Date.now()) {
  pruneExpiredWeatherCache(now);
  weatherCache.delete(key);
  if (weatherCache.size >= WEATHER_MAX_CACHE) {
    const oldest = weatherCache.keys().next().value;
    if (oldest) weatherCache.delete(oldest);
  }
  weatherCache.set(key, { expiresAt: now + WEATHER_TTL_MS, data });
}

const weatherCacheCleanupTimer = setInterval(() => {
  pruneExpiredWeatherCache(Date.now());
}, 5 * 60_000);
weatherCacheCleanupTimer.unref();

export function isValidCityQuery(city: string): boolean {
  return Boolean(city && city.length <= 40 && /^[\u4e00-\u9fa5a-zA-Z0-9\s,·-]+$/.test(city));
}

async function resolveCityCoordinates(
  queryName: string,
  provinceHint = ''
): Promise<{ lat: number; lon: number; cityName: string; regionName: string } | null> {
  const cleanQuery = queryName.trim();
  const cleanPro = provinceHint.trim();
  if (!cleanQuery) return null;

  const geoKey = `${cleanQuery.toLowerCase()}|${cleanPro.toLowerCase()}`;
  const geoNow = Date.now();
  const cachedGeo = geoCache.get(geoKey);
  if (cachedGeo && cachedGeo.expiresAt > geoNow) {
    geoCache.delete(geoKey);
    geoCache.set(geoKey, cachedGeo);
    return cachedGeo.data;
  }

  const saveGeo = (res: { lat: number; lon: number; cityName: string; regionName: string }) => {
    if (geoCache.size >= GEO_MAX_CACHE) {
      const oldest = geoCache.keys().next().value;
      if (oldest) geoCache.delete(oldest);
    }
    geoCache.set(geoKey, { expiresAt: Date.now() + GEO_TTL_MS, data: res });
    return res;
  };

  const queryOpenMeteo = async (name: string) => {
    const gUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=zh&format=json`;
    const gRes = await safeFetch(gUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!gRes.ok) return null;
    const gJson = JSON.parse((await getBoundedResponseBuffer(gRes, 128 * 1024)).toString('utf8'));
    const results = Array.isArray(gJson?.results) ? gJson.results : [];
    const matched =
      (cleanPro
        ? results.find((r: any) => r?.country_code === 'CN' && String(r?.admin1 || '').includes(cleanPro))
        : null) ||
      results.find((r: any) => r?.country_code === 'CN') ||
      results[0];
    if (matched && Number.isFinite(matched.latitude) && Number.isFinite(matched.longitude)) {
      return {
        lat: Number(matched.latitude),
        lon: Number(matched.longitude),
        cityName: String(matched.name || cleanQuery),
        regionName: [matched.admin1, matched.country].filter(Boolean).join(' · '),
      };
    }
    return null;
  };

  // 1. Open-Meteo 官方地理编码
  try {
    const hit = await queryOpenMeteo(cleanQuery);
    if (hit) return saveGeo(hit);
  } catch {}

  // 2. Photon (OSM) 地理编码：完整收录中国地级市与县区（如宜春、景德镇等）
  try {
    const photonQuery = cleanPro && !cleanQuery.includes(cleanPro) ? `${cleanPro} ${cleanQuery}` : cleanQuery;
    const pUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(photonQuery)}&limit=5`;
    const pRes = await safeFetch(pUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (pRes.ok) {
      const pJson = JSON.parse((await getBoundedResponseBuffer(pRes, 128 * 1024)).toString('utf8'));
      const features = Array.isArray(pJson?.features) ? pJson.features : [];
      const matched =
        (cleanPro
          ? features.find(
              (f: any) =>
                f?.properties?.countrycode === 'CN' && String(f?.properties?.state || '').includes(cleanPro)
            )
          : null) ||
        features.find((f: any) => f?.properties?.countrycode === 'CN') ||
        features[0];
      const coords = matched?.geometry?.coordinates;
      if (Array.isArray(coords) && Number.isFinite(Number(coords[0])) && Number.isFinite(Number(coords[1]))) {
        const props = matched.properties || {};
        return saveGeo({
          lat: Number(coords[1]),
          lon: Number(coords[0]),
          cityName: cleanQuery.replace(/(?:市|地区|盟|自治州)$/, '').trim() || cleanQuery,
          regionName: [props.state, props.country].filter((s) => typeof s === 'string' && s.trim()).join(' · '),
        });
      }
    }
  } catch {}

  // 3. 中国气象局 CMA 城市检索解析拼音后回查 Open-Meteo
  if (/[\u4e00-\u9fa5]/.test(cleanQuery)) {
    try {
      const cmaUrl = `https://weather.cma.cn/api/autocomplete?q=${encodeURIComponent(cleanQuery)}&limit=5`;
      const cmaRes = await safeFetch(cmaUrl, {
        direct: true,
        headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (cmaRes.ok) {
        const cmaJson = JSON.parse((await getBoundedResponseBuffer(cmaRes, 64 * 1024)).toString('utf8'));
        const rows: string[] = Array.isArray(cmaJson?.data) ? cmaJson.data : [];
        const exact =
          rows.find((r) => typeof r === 'string' && r.split('|')[1] === cleanQuery && r.includes('|中国')) ||
          rows.find((r) => typeof r === 'string' && r.includes('|中国'));
        const pinyin = exact?.split('|')[2]?.trim();
        if (pinyin && /^[A-Za-z\s-]+$/.test(pinyin)) {
          const hit = await queryOpenMeteo(pinyin);
          if (hit) {
            return saveGeo({
              ...hit,
              cityName: cleanQuery.replace(/(?:市|地区|盟|自治州)$/, '').trim() || cleanQuery,
            });
          }
        }
      }
    } catch {}
  }

  // 4. Nominatim 兜底
  try {
    const nomQuery = cleanPro && !cleanQuery.includes(cleanPro) ? `${cleanPro} ${cleanQuery}` : cleanQuery;
    const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(nomQuery)}&format=json&addressdetails=1&limit=1&accept-language=zh-CN`;
    const nomRes = await safeFetch(nomUrl, {
      headers: { 'User-Agent': 'ZenLink/1.0 (+https://github.com)' },
      signal: AbortSignal.timeout(6000),
    });
    if (nomRes.ok) {
      const nomJson = JSON.parse((await getBoundedResponseBuffer(nomRes, 128 * 1024)).toString('utf8'));
      const hit = Array.isArray(nomJson) ? nomJson[0] : null;
      const nLat = Number(hit?.lat);
      const nLon = Number(hit?.lon);
      if (hit && Number.isFinite(nLat) && Number.isFinite(nLon)) {
        const addr = hit.address || {};
        return saveGeo({
          lat: nLat,
          lon: nLon,
          cityName: cleanQuery.replace(/(?:市|地区|盟|自治州)$/, '').trim() || cleanQuery,
          regionName: [addr.state, addr.country].filter((s) => typeof s === 'string' && s.trim()).join(' · '),
        });
      }
    }
  } catch {}

  return null;
}

async function fetchForecastPayload(
  lat: number,
  lon: number,
  cityName: string,
  regionName: string,
  cacheKey: string,
  skipCacheWrite = false
): Promise<WeatherPayload> {
  const now = Date.now();
  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,is_day` +
    `&hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max` +
    `&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm` +
    `&timezone=auto&forecast_days=7`;
  const aqiUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5&timezone=auto`;

  const [fcRes, aqiRes] = await Promise.all([
    safeFetch(forecastUrl, { headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' }, signal: AbortSignal.timeout(8000) }),
    safeFetch(aqiUrl, { headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' }, signal: AbortSignal.timeout(6000) }).catch(() => null),
  ]);

  if (!fcRes.ok) {
    throw new WeatherServiceError(502, '气象预报服务暂不可用');
  }
  const fcJson = JSON.parse((await getBoundedResponseBuffer(fcRes, 512 * 1024)).toString('utf8'));
  let aqiVal: number | null = null;
  if (aqiRes && aqiRes.ok) {
    try {
      const aqiJson = JSON.parse((await getBoundedResponseBuffer(aqiRes, 128 * 1024)).toString('utf8'));
      if (Number.isFinite(aqiJson?.current?.us_aqi)) {
        aqiVal = Number(aqiJson.current.us_aqi);
      }
    } catch {}
  }

  const cur = fcJson.current || {};
  const curDesc = describeWmo(Number(cur.weather_code ?? 0));
  const aqi = aqiInfo(aqiVal);
  const daily = fcJson.daily || {};
  const hourlyRaw = fcJson.hourly || {};

  const curTimeStr = String(cur.time || '');
  const curHourPrefix = curTimeStr.slice(0, 13);
  const hourlyTimes: string[] = Array.isArray(hourlyRaw.time) ? hourlyRaw.time : [];
  let startIdx = hourlyTimes.findIndex((t) => t.startsWith(curHourPrefix));
  if (startIdx < 0) startIdx = 0;

  const hourly: WeatherHourlyItem[] = hourlyTimes.slice(startIdx, startIdx + 24).map((t, i) => {
    const idx = startIdx + i;
    const w = describeWmo(Number(hourlyRaw.weather_code?.[idx] ?? 0));
    return {
      time: `${t.slice(11, 13)}时`,
      temp: Math.round(Number(hourlyRaw.temperature_2m?.[idx] ?? 0)),
      code: Number(hourlyRaw.weather_code?.[idx] ?? 0),
      text: w.text,
      icon: w.icon,
      precipProb: Math.round(Number(hourlyRaw.precipitation_probability?.[idx] ?? 0)),
      windSpeed: Math.round(Number(hourlyRaw.wind_speed_10m?.[idx] ?? 0)),
    };
  });

  const dailyTimes: string[] = Array.isArray(daily.time) ? daily.time : [];
  const dailyList: WeatherDailyItem[] = dailyTimes.slice(0, 7).map((d, i) => {
    const w = describeWmo(Number(daily.weather_code?.[i] ?? 0));
    return {
      date: d,
      label: d.slice(5),
      code: Number(daily.weather_code?.[i] ?? 0),
      text: w.text,
      icon: w.icon,
      tempMax: Math.round(Number(daily.temperature_2m_max?.[i] ?? 0)),
      tempMin: Math.round(Number(daily.temperature_2m_min?.[i] ?? 0)),
      precipProb: Math.round(Number(daily.precipitation_probability_max?.[i] ?? 0)),
    };
  });

  const sunriseRaw = String(daily.sunrise?.[0] || '');
  const sunsetRaw = String(daily.sunset?.[0] || '');

  const payload: WeatherPayload = {
    city: cityName,
    region: regionName,
    updatedAt: curTimeStr ? curTimeStr.replace('T', ' ').slice(5, 16) : '',
    current: {
      temp: Math.round(Number(cur.temperature_2m ?? 0)),
      feelsLike: Math.round(Number(cur.apparent_temperature ?? cur.temperature_2m ?? 0)),
      humidity: Math.round(Number(cur.relative_humidity_2m ?? 0)),
      pressure: Math.round(Number(cur.surface_pressure ?? 1013)),
      precipitation: Number(Number(cur.precipitation ?? 0).toFixed(1)),
      windSpeed: Math.round(Number(cur.wind_speed_10m ?? 0)),
      windDir: windDirLabel(Number(cur.wind_direction_10m ?? 0)),
      windScale: windScale(Number(cur.wind_speed_10m ?? 0)),
      code: Number(cur.weather_code ?? 0),
      text: curDesc.text,
      icon: curDesc.icon,
      isDay: cur.is_day !== 0,
      tempMax: dailyList[0]?.tempMax ?? Math.round(Number(cur.temperature_2m ?? 0)),
      tempMin: dailyList[0]?.tempMin ?? Math.round(Number(cur.temperature_2m ?? 0)),
      sunrise: sunriseRaw.includes('T') ? sunriseRaw.split('T')[1].slice(0, 5) : '06:30',
      sunset: sunsetRaw.includes('T') ? sunsetRaw.split('T')[1].slice(0, 5) : '18:00',
      aqi: aqi.value,
      aqiLevel: aqi.level,
      advice: aqi.advice,
    },
    hourly,
    daily: dailyList,
  };

  if (!skipCacheWrite) {
    setWeatherCache(cacheKey, payload, now);
  }
  return payload;
}

export async function fetchWeatherByCoords(lat: number, lon: number): Promise<WeatherPayload> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new WeatherServiceError(400, '无效的经纬度坐标');
  }
  const latKey = lat.toFixed(2);
  const lonKey = lon.toFixed(2);
  const cacheKey = `coords:${latKey},${lonKey}`;
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    touchWeatherCache(cacheKey, cached);
    return cached.data;
  }

  return coalesceWeatherFetch(cacheKey, cached?.data, async () => {
    // Run reverse-geocoding and Open-Meteo forecast in parallel to cut RTT in half
    const revPromise = (async () => {
      let cityName = '当前位置';
      let regionName = '';
      try {
        const revUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10&accept-language=zh-CN`;
        const revRes = await safeFetch(revUrl, {
          headers: { 'User-Agent': 'ZenLink/1.0 (+https://github.com)' },
          signal: AbortSignal.timeout(6000),
        });
        if (revRes.ok) {
          const revJson = JSON.parse((await getBoundedResponseBuffer(revRes, 128 * 1024)).toString('utf8'));
          const addr = revJson?.address || {};
          const city = addr.city || addr.town || addr.county || addr.state || revJson?.name;
          if (typeof city === 'string' && city.trim()) {
            cityName = city.trim().slice(0, 32);
          }
          regionName = [addr.state, addr.country].filter((s) => typeof s === 'string' && s.trim()).join(' · ');
        }
      } catch {}
      return { cityName, regionName };
    })();

    const [loc, payload] = await Promise.all([
      revPromise,
      fetchForecastPayload(lat, lon, '当前位置', '', cacheKey, true),
    ]);
    payload.city = loc.cityName;
    payload.region = loc.regionName;
    setWeatherCache(cacheKey, payload);
    return payload;
  });
}

function extractPublicIp(raw?: string): string {
  if (!raw) return '';
  const first = raw.split(',')[0].trim().replace(/^::ffff:/i, '');
  if (!first || first === '::1' || first === 'localhost') return '';
  if (
    /^127\./.test(first) ||
    /^10\./.test(first) ||
    /^192\.168\./.test(first) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(first) ||
    /^fc|^fd|^fe80/i.test(first)
  ) {
    return '';
  }
  if (!/^[0-9a-fA-F:.]{3,45}$/.test(first)) return '';
  return first;
}

export async function fetchWeatherByIp(clientIpRaw?: string, force = false): Promise<WeatherPayload> {
  const publicIp = extractPublicIp(clientIpRaw);
  const cacheKey = `ip:${publicIp || 'self'}`;
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);
  if (!force && cached && cached.expiresAt > now) {
    touchWeatherCache(cacheKey, cached);
    return cached.data;
  }

  return coalesceWeatherFetch(cacheKey, cached?.data, async () => {
    const ipPath = publicIp ? encodeURIComponent(publicIp) : '';

    // 1. Primary for China IPs: PConline returns exact Chinese prefecture city (e.g. 宜春市 / 江西省)
    const pconlineLocate = async () => {
      const qs = publicIp ? `ip=${encodeURIComponent(publicIp)}&json=true` : 'json=true';
      const url = `https://whois.pconline.com.cn/ipJson.jsp?${qs}`;
      const res = await safeFetch(url, { direct: true, headers: { 'User-Agent': 'ZenLink/1.0' }, signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error('pconline non-ok');
      const buf = await getBoundedResponseBuffer(res, 64 * 1024);
      const text = new TextDecoder('gbk').decode(buf).trim();
      const json = JSON.parse(text);
      const rawCity = String(json?.city || '').trim();
      const rawPro = String(json?.pro || '').trim();
      const cleanCity = rawCity.replace(/(?:市|地区|盟|自治州)$/, '').trim();
      const cleanPro = rawPro.replace(/(?:省|市|自治区|壮族自治区|回族自治区|维吾尔自治区|特别行政区)$/, '').trim();
      const queryName = cleanCity || cleanPro;
      if (!queryName || /国外|未知|局域网|本机/.test(queryName)) {
        throw new Error('pconline non-cn');
      }
      // 使用中文城市精准坐标解析（绝不把海外代理 IP 坐标套用到中国城市名上）
      const resolved =
        (await resolveCityCoordinates(queryName, cleanPro)) ||
        (cleanPro && cleanPro !== queryName ? await resolveCityCoordinates(cleanPro) : null);

      if (!resolved) {
        throw new Error('cn geo empty');
      }
      return {
        lat: resolved.lat,
        lon: resolved.lon,
        cityName: (cleanCity || queryName).slice(0, 32),
        regionName: [cleanPro, '中国'].filter(Boolean).join(' · '),
      };
    };

    // 2. Fallback for overseas / non-CN IPs: HTTPS ipwho.is (no plaintext HTTP IP lookups)
    const ipWhoLocate = async () => {
      const url = `https://ipwho.is/${ipPath}`;
      const res = await safeFetch(url, { headers: { 'User-Agent': 'ZenLink/1.0' }, signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error('ipwho non-ok');
      const json = JSON.parse((await getBoundedResponseBuffer(res, 64 * 1024)).toString('utf8'));
      if (json?.success === false || !Number.isFinite(json.latitude) || !Number.isFinite(json.longitude)) {
        throw new Error('ipwho invalid');
      }
      let cityName = String(json.city || json.region || '当前位置').slice(0, 32);
      let regionName = [json.region, json.country].filter(Boolean).join(' · ');
      if (cityName && /^[A-Za-z0-9\s-]+$/.test(cityName)) {
        try {
          const gUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityName)}&count=1&language=zh&format=json`;
          const gRes = await safeFetch(gUrl, { headers: { 'User-Agent': 'ZenLink/1.0' }, signal: AbortSignal.timeout(6000) });
          if (gRes.ok) {
            const gJson = JSON.parse((await getBoundedResponseBuffer(gRes, 64 * 1024)).toString('utf8'));
            const first = Array.isArray(gJson?.results) ? gJson.results[0] : null;
            if (first?.name) {
              cityName = String(first.name).slice(0, 32);
              regionName = [first.admin1, first.country].filter(Boolean).join(' · ') || regionName;
            }
          }
        } catch {}
      }
      return {
        lat: Number(json.latitude),
        lon: Number(json.longitude),
        cityName,
        regionName,
      };
    };

    try {
      let geo: { lat: number; lon: number; cityName: string; regionName: string };
      try {
        geo = await pconlineLocate();
      } catch {
        geo = await ipWhoLocate();
      }
      return fetchForecastPayload(geo.lat, geo.lon, geo.cityName, geo.regionName, cacheKey);
    } catch {
      return fetchCityWeather('北京');
    }
  });
}

export async function fetchCityWeather(cityRaw: string, force = false): Promise<WeatherPayload> {
  if (!isValidCityQuery(cityRaw)) {
    throw new WeatherServiceError(400, '无效的城市名称');
  }

  const cacheKey = cityRaw.toLowerCase();
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);
  if (!force && cached && cached.expiresAt > now) {
    touchWeatherCache(cacheKey, cached);
    return cached.data;
  }

  return coalesceWeatherFetch(cacheKey, cached?.data, async () => {
    const resolved = await resolveCityCoordinates(cityRaw);
    if (!resolved) {
      throw new WeatherServiceError(404, `未找到城市「${cityRaw}」`);
    }
    return fetchForecastPayload(resolved.lat, resolved.lon, resolved.cityName, resolved.regionName, cacheKey);
  });
}
