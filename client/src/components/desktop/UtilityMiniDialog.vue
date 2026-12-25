<script setup lang="ts">
import type { Component } from 'vue';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import IosAppIcon from './IosAppIcon.vue';
import type { DesktopWidgetInstance } from '@/plugins/types';

defineProps<{
  open: boolean;
  widget: DesktopWidgetInstance | null;
  title: string;
  widgetComponent: Component | null;
  isLoggedIn: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  openApp: [viewId: string];
  openLogin: [viewId: string];
  updateConfig: [patch: Record<string, any>];
}>();
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="zen-os-surface sm:max-w-sm rounded-2xl border shadow-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2 text-sm">
          <IosAppIcon v-if="widget" :plugin-id="widget.pluginId" size="sm" class="shadow-xs shrink-0" />
          <span>{{ title }}</span>
        </DialogTitle>
        <DialogDescription class="sr-only">
          {{ title }}
        </DialogDescription>
      </DialogHeader>
      <div v-if="widget && widgetComponent" class="h-72 pt-1 tabular-nums">
        <component
          :is="widgetComponent"
          size="2x2"
          :in-modal="true"
          :config="widget.config"
          :is-logged-in="isLoggedIn"
          @open-app="(v: string) => emit('openApp', v)"
          @open-login="(v: string) => emit('openLogin', v)"
          @update-config="(patch: Record<string, any>) => emit('updateConfig', patch)"
        />
      </div>
    </DialogContent>
  </Dialog>
</template>
