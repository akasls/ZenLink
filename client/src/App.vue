<script setup lang="ts">
import { onMounted, defineAsyncComponent } from 'vue';
import { bootstrapApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { useEyeCareStore } from '@/stores/eyecare';
import { hydrateRemoteCustomPlugins } from '@/plugins/sandbox-runtime';
import { TooltipProvider } from '@/components/ui/tooltip';

const ConfirmDialog = defineAsyncComponent(() => import('@/components/ui/confirm/ConfirmDialog.vue'));

const authStore = useAuthStore();
const siteStore = useSiteStore();
const eyeCareStore = useEyeCareStore();

onMounted(async () => {
  const boot = await bootstrapApi.getInitialShared();
  if (boot) {
    if (Array.isArray((boot as any).plugins)) {
      hydrateRemoteCustomPlugins((boot as any).plugins);
    }
    authStore.applyBootstrappedUser(boot.user as any);
    siteStore.applySettingsPayload(boot.settings);
    return;
  }
  await Promise.all([authStore.fetchUser(), siteStore.fetchSettings()]);
});
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <router-view />
    <ConfirmDialog />
    <!-- Global iOS Night Shift Warm Eye-Care Filter -->
    <div
      v-if="eyeCareStore.nightShiftEnabled"
      class="fixed inset-0 z-[999] pointer-events-none transition-opacity duration-300"
      :style="{
        backgroundColor: `rgba(255, 168, 76, ${(eyeCareStore.nightShiftWarmth / 100) * 0.48})`,
        mixBlendMode: 'multiply',
      }"
      aria-hidden="true"
    />
  </TooltipProvider>
</template>
