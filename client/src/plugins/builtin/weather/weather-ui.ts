import type { Component } from 'vue';
import {
  Sun,
  CloudSun,
  Cloud,
  CloudRain,
  CloudDrizzle,
  CloudLightning,
  CloudSnow,
  CloudFog,
} from 'lucide-vue-next';

export interface SkyCondition {
  isDay?: boolean;
  icon?: string;
}

export function getWeatherIcon(key?: string): Component {
  switch (key) {
    case 'sun':
      return Sun;
    case 'partly-cloudy':
      return CloudSun;
    case 'cloudy':
      return Cloud;
    case 'drizzle':
      return CloudDrizzle;
    case 'rain':
    case 'heavy-rain':
      return CloudRain;
    case 'snow':
      return CloudSnow;
    case 'storm':
      return CloudLightning;
    case 'fog':
      return CloudFog;
    default:
      return CloudSun;
  }
}

export function getSkyGradient(cur?: SkyCondition | null, variant: 'app' | 'card' = 'app'): string {
  if (variant === 'card') {
    if (!cur) return 'linear-gradient(155deg, rgba(43, 117, 201, 0.82) 0%, rgba(30, 82, 152, 0.88) 100%)';
    if (!cur.isDay) return 'linear-gradient(155deg, rgba(22, 34, 56, 0.86) 0%, rgba(31, 51, 84, 0.90) 100%)';
    if (cur.icon === 'rain' || cur.icon === 'heavy-rain' || cur.icon === 'storm') {
      return 'linear-gradient(155deg, rgba(51, 78, 111, 0.86) 0%, rgba(43, 66, 94, 0.90) 100%)';
    }
    if (cur.icon === 'cloudy' || cur.icon === 'fog') {
      return 'linear-gradient(155deg, rgba(75, 112, 156, 0.86) 0%, rgba(61, 93, 133, 0.90) 100%)';
    }
    return 'linear-gradient(155deg, rgba(45, 116, 198, 0.84) 0%, rgba(35, 92, 166, 0.90) 100%)';
  }

  if (!cur) return 'linear-gradient(155deg, #2d73c4 0%, #3d84cf 48%, #2560a8 100%)';
  if (!cur.isDay) return 'linear-gradient(155deg, #162238 0%, #1f3354 50%, #142033 100%)';
  if (cur.icon === 'rain' || cur.icon === 'heavy-rain' || cur.icon === 'storm') {
    return 'linear-gradient(155deg, #334e6f 0%, #446285 50%, #2b425e 100%)';
  }
  if (cur.icon === 'cloudy' || cur.icon === 'fog') {
    return 'linear-gradient(155deg, #4b709c 0%, #5c83b0 50%, #3d5d85 100%)';
  }
  return 'linear-gradient(155deg, #2b75c9 0%, #418bd8 48%, #2969b5 100%)';
}
