<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import IosAppIcon from './IosAppIcon.vue';
import type { DesktopWidgetInstance, WidgetSize, ZenPluginManifest } from '@/plugins/types';

const open = defineModel<boolean>('open', { default: false });

const props = defineProps<{
  instance: DesktopWidgetInstance | null;
  plugin: ZenPluginManifest | null;
  sizeLabels: Record<WidgetSize, string>;
}>();

const emit = defineEmits<{
  save: [payload: { instanceId: string; pluginId: string; size: WidgetSize; config: Record<string, any> }];
}>();

const form = ref<Record<string, any>>({});
const size = ref<WidgetSize>('1x1');

watch(
  [open, () => props.instance, () => props.plugin],
  ([isOpen, inst, plug]) => {
    if (!isOpen || !inst || !plug?.capabilities.widget) return;
    size.value = inst.size;
    form.value = {
      title: plug.name,
      ...(plug.capabilities.widget.defaultConfig || {}),
      ...inst.config,
    };
  },
  { immediate: true }
);

function handleResetDefaults() {
  if (!props.plugin?.capabilities.widget) return;
  form.value = {
    title: props.plugin.name,
    ...(props.plugin.capabilities.widget.defaultConfig || {}),
  };
}

function handleSave() {
  if (!props.instance) return;
  emit('save', {
    instanceId: props.instance.id,
    pluginId: props.instance.pluginId,
    size: size.value,
    config: { ...form.value },
  });
  open.value = false;
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="zen-os-surface sm:max-w-md rounded-2xl border shadow-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2 text-sm">
          <IosAppIcon v-if="plugin" :plugin-id="plugin.id" size="sm" class="shadow-xs" />
          <span>{{ plugin?.name }} · 编辑插件</span>
        </DialogTitle>
        <DialogDescription>调整显示形态、尺寸与配置项，保存后立即生效。</DialogDescription>
      </DialogHeader>

      <div v-if="plugin?.capabilities.widget" class="space-y-4 py-2">
        <div v-if="plugin.capabilities.widget.sizes.length > 1" class="space-y-1.5">
          <label class="text-xs font-medium text-foreground">显示形态 / 尺寸</label>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="sz in plugin.capabilities.widget.sizes"
              :key="sz"
              type="button"
              class="h-8 px-3 rounded-xl text-xs border transition-all active:scale-95 cursor-pointer"
              :class="
                size === sz
                  ? 'bg-primary text-primary-foreground border-primary font-semibold shadow-xs'
                  : 'border-border hover:bg-accent text-foreground'
              "
              @click="size = sz"
            >
              {{ sizeLabels[sz] || sz }}
            </button>
          </div>
        </div>

        <div
          v-if="!(plugin.capabilities.widget.configSchema || []).some((f) => f.key === 'title')"
          class="space-y-1.5"
        >
          <label class="text-xs font-medium text-foreground">自定义显示名称</label>
          <Input v-model="form.title" :placeholder="plugin.name" @keyup.enter="handleSave" />
        </div>

        <div
          v-for="field in plugin.capabilities.widget.configSchema || []"
          :key="field.key"
          class="space-y-1.5"
        >
          <label class="text-xs font-medium text-foreground">{{ field.label }}</label>
          <Input
            v-if="field.type === 'text' || field.type === 'date'"
            v-model="form[field.key]"
            :type="field.type"
            :placeholder="field.placeholder"
            @keyup.enter="handleSave"
          />
          <Input
            v-else-if="field.type === 'number'"
            v-model.number="form[field.key]"
            type="number"
            :min="field.min"
            :max="field.max"
            @keyup.enter="handleSave"
          />
          <Textarea
            v-else-if="field.type === 'textarea'"
            v-model="form[field.key]"
            :placeholder="field.placeholder"
            rows="3"
          />
          <div v-else-if="field.type === 'select' && field.options?.length" class="grid grid-cols-2 gap-1.5">
            <button
              v-for="opt in field.options"
              :key="opt.value"
              type="button"
              class="h-8 px-2.5 rounded-xl text-xs border transition-all active:scale-95 cursor-pointer truncate"
              :class="
                form[field.key] === opt.value
                  ? 'bg-primary text-primary-foreground border-primary font-semibold shadow-xs'
                  : 'border-border hover:bg-accent text-foreground'
              "
              @click="form[field.key] = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
          <div v-else-if="field.type === 'switch'" class="flex items-center justify-between pt-1">
            <span class="text-xs text-muted-foreground">{{ field.placeholder || field.label }}</span>
            <Switch
              :checked="Boolean(form[field.key])"
              @update:checked="(v: boolean) => (form[field.key] = v)"
            />
          </div>
        </div>
      </div>

      <DialogFooter class="flex items-center justify-between sm:justify-between gap-2">
        <Button variant="ghost" size="sm" class="text-xs text-muted-foreground cursor-pointer" @click="handleResetDefaults">
          恢复默认
        </Button>
        <div class="flex items-center gap-2">
          <Button variant="outline" size="sm" class="cursor-pointer" @click="open = false">取消</Button>
          <Button size="sm" class="cursor-pointer" @click="handleSave">保存设置</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
