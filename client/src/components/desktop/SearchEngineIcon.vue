<script setup lang="ts">
import { computed } from 'vue';
import { Globe } from 'lucide-vue-next';

const props = defineProps<{
  engineId?: string;
  engineUrl?: string;
}>();

const kind = computed(() => {
  const id = (props.engineId || '').toLowerCase();
  const url = (props.engineUrl || '').toLowerCase();
  if (id.includes('google') || url.includes('google.')) return 'google';
  if (id.includes('bing') || url.includes('bing.')) return 'bing';
  if (id.includes('github') || url.includes('github.')) return 'github';
  if (id.includes('baidu') || url.includes('baidu.')) return 'baidu';
  if (id.includes('duck') || url.includes('duckduckgo.')) return 'duckduckgo';
  return 'generic';
});
</script>

<template>
  <!-- Google 4-color G -->
  <svg v-if="kind === 'google'" viewBox="0 0 24 24" class="size-3.5 shrink-0" aria-hidden="true">
    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28a12 12 0 0 0 0 10.78l4-3.1z" />
    <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.95 6.72-4.95z" />
  </svg>

  <!-- Bing Ribbon -->
  <svg v-else-if="kind === 'bing'" viewBox="0 0 24 24" class="size-3.5 shrink-0" aria-hidden="true">
    <path fill="#00897B" d="M5.2 2v16.5l4.4 2.5 9.2-5.3v-4.2l-6.3-2.2 1.8 4.4-4.7 2.7V4.5L5.2 2z" />
  </svg>

  <!-- GitHub Mark -->
  <svg v-else-if="kind === 'github'" viewBox="0 0 24 24" class="size-3.5 shrink-0 fill-current" aria-hidden="true">
    <path d="M12 .5A11.5 11.5 0 0 0 .5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-2.15c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.76 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.26 5.67.42.36.79 1.07.79 2.15v3.19c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12 11.5 11.5 0 0 0 12 .5z" />
  </svg>

  <!-- Baidu Paw -->
  <svg v-else-if="kind === 'baidu'" viewBox="0 0 24 24" class="size-3.5 shrink-0" aria-hidden="true">
    <circle cx="7" cy="9" r="2.1" fill="#2932E1" />
    <circle cx="11" cy="6.2" r="2.1" fill="#2932E1" />
    <circle cx="15.4" cy="7.2" r="2.1" fill="#2932E1" />
    <circle cx="18.2" cy="11.2" r="2" fill="#2932E1" />
    <path fill="#2932E1" d="M12.2 11.5c-3 0-5.4 2.4-5.4 5 0 1.9 1.4 3.3 3.4 3.3 1.2 0 2-.4 2.8-.4s1.7.4 2.8.4c2 0 3.4-1.4 3.4-3.3 0-2.6-2.4-5-5.4-5h-1.6z" />
  </svg>

  <!-- DuckDuckGo -->
  <svg v-else-if="kind === 'duckduckgo'" viewBox="0 0 24 24" class="size-3.5 shrink-0" aria-hidden="true">
    <circle cx="12" cy="12" r="10.5" fill="#DE5833" />
    <circle cx="12" cy="11.5" r="5" fill="#FFFFFF" />
    <path fill="#F5B041" d="M10.5 13.2h5.2c.6 0 1 .4 1 .9s-.4.9-1 .9h-5.2a.9.9 0 0 1 0-1.8z" />
  </svg>

  <!-- Generic Globe Fallback -->
  <Globe v-else class="size-3.5 shrink-0 opacity-80" />
</template>
