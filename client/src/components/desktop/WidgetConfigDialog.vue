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
import { Slider } from '@/components/ui/slider';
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

const HEADER_BG_PRESETS = [
  { label: '默认', value: '' },
  { label: '天蓝', value: 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)' },
  { label: '靛蓝', value: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)' },
  { label: '翠绿', value: 'linear-gradient(135deg, #10b981 0%, #059669 100%)' },
  { label: '琥珀', value: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)' },
  { label: '珊瑚红', value: 'linear-gradient(135deg, #f43f5e 0%, #e11d48 100%)' },
  { label: '玫粉', value: 'linear-gradient(135deg, #f472b6 0%, #db2777 100%)' },
  { label: '青绿', value: 'linear-gradient(135deg, #14b8a6 0%, #0d9488 100%)' },
  { label: '曜石', value: 'linear-gradient(135deg, #27272a 0%, #18181b 100%)' },
];

const CARD_BG_PRESETS = [
  { label: '跟随主题', value: '', swatch: 'transparent' },
  { label: '纯白', value: '#ffffff', swatch: '#ffffff' },
  { label: '暖米', value: '#faf7f2', swatch: '#faf7f2' },
  { label: '曜石黑', value: '#16181f', swatch: '#16181f' },
  { label: '深海蓝', value: '#132238', swatch: '#132238' },
  { label: '深墨绿', value: '#122620', swatch: '#122620' },
  { label: '深紫夜', value: '#221833', swatch: '#221833' },
  { label: '毛玻璃', value: 'var(--zen-glass-bg)', swatch: 'rgba(148,163,184,0.35)' },
];

const TEXT_COLOR_OPTIONS = [
  { value: '', label: '自动适配' },
  { value: 'light', label: '浅色文字' },
  { value: 'dark', label: '深色文字' },
];

const CUSTOM_RADIUS_OPTIONS = [
  { value: '', label: '跟随全局' },
  { value: '12', label: '紧凑' },
  { value: '17', label: '标准' },
  { value: '22', label: '柔和' },
];

const form = ref<Record<string, any>>({});
const size = ref<WidgetSize>('1x1');

watch(
  [open, () => props.instance, () => props.plugin],
  ([isOpen, inst, plug]) => {
    if (!isOpen || !inst || !plug?.capabilities.widget) return;
    size.value = inst.size;
    form.value = {
      title: plug.name,
      headerBg: '',
      cardBg: '',
      textColor: '',
      cardOpacity: 100,
      customRadius: '',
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
    headerBg: '',
    cardBg: '',
    textColor: '',
    cardOpacity: 100,
    customRadius: '',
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

      <div v-if="plugin?.capabilities.widget" class="space-y-4 py-2 max-h-[65vh] overflow-y-auto pr-1">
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

        <!-- 通用外观自定义区（标题栏背景色、卡片背景、文字色、不透明度、圆角） -->
        <div class="pt-3 border-t border-border/60 space-y-3.5">
          <div class="text-xs font-semibold text-foreground">外观自定义</div>

          <!-- 标题栏背景色 -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-muted-foreground">标题栏背景色</span>
              <span v-if="form.headerBg" class="text-[10px] text-primary cursor-pointer hover:underline" @click="form.headerBg = ''">
                恢复默认
              </span>
            </div>
            <div class="flex items-center flex-wrap gap-1.5 p-0.5">
              <button
                v-for="hp in HEADER_BG_PRESETS"
                :key="hp.label"
                type="button"
                class="h-6 px-2 rounded-full text-[11px] inline-flex items-center gap-1 border transition-all cursor-pointer"
                :class="
                  (form.headerBg || '') === hp.value
                    ? 'border-primary bg-primary/15 text-primary font-medium'
                    : 'border-border/70 bg-foreground/[0.04] text-foreground/85 hover:bg-foreground/[0.08]'
                "
                @click="form.headerBg = hp.value"
              >
                <span
                  v-if="hp.value"
                  class="size-3 rounded-full shrink-0 border border-white/25"
                  :style="{ background: hp.value }"
                />
                <span>{{ hp.label }}</span>
              </button>
              <label class="h-6 px-2 rounded-full border border-border/70 bg-foreground/[0.04] hover:bg-foreground/[0.08] inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer transition-colors">
                <input
                  type="color"
                  :value="typeof form.headerBg === 'string' && form.headerBg.startsWith('#') ? form.headerBg : '#3b82f6'"
                  class="size-3 border-0 bg-transparent p-0 cursor-pointer"
                  @input="(e) => (form.headerBg = (e.target as HTMLInputElement).value)"
                />
                <span>取色</span>
              </label>
            </div>
          </div>

          <!-- 卡片背景色 -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-muted-foreground">卡片背景色</span>
              <span v-if="form.cardBg" class="text-[10px] text-primary cursor-pointer hover:underline" @click="form.cardBg = ''">
                恢复默认
              </span>
            </div>
            <div class="flex items-center flex-wrap gap-1.5 p-0.5">
              <button
                v-for="cp in CARD_BG_PRESETS"
                :key="cp.label"
                type="button"
                class="h-6 px-2 rounded-full text-[11px] inline-flex items-center gap-1 border transition-all cursor-pointer"
                :class="
                  (form.cardBg || '') === cp.value
                    ? 'border-primary bg-primary/15 text-primary font-medium'
                    : 'border-border/70 bg-foreground/[0.04] text-foreground/85 hover:bg-foreground/[0.08]'
                "
                @click="form.cardBg = cp.value"
              >
                <span
                  v-if="cp.value"
                  class="size-3 rounded-full shrink-0 border border-black/15 dark:border-white/25"
                  :style="{ background: cp.swatch }"
                />
                <span>{{ cp.label }}</span>
              </button>
              <label class="h-6 px-2 rounded-full border border-border/70 bg-foreground/[0.04] hover:bg-foreground/[0.08] inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer transition-colors">
                <input
                  type="color"
                  :value="typeof form.cardBg === 'string' && form.cardBg.startsWith('#') ? form.cardBg : '#18181b'"
                  class="size-3 border-0 bg-transparent p-0 cursor-pointer"
                  @input="(e) => (form.cardBg = (e.target as HTMLInputElement).value)"
                />
                <span>取色</span>
              </label>
            </div>
          </div>

          <!-- 文字颜色 & 卡片圆角 -->
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground block">文字配色</span>
              <div class="grid grid-cols-3 gap-1">
                <button
                  v-for="tc in TEXT_COLOR_OPTIONS"
                  :key="tc.label"
                  type="button"
                  class="h-7 px-1 rounded-lg text-[10px] border transition-colors cursor-pointer truncate"
                  :class="
                    (form.textColor || '') === tc.value
                      ? 'bg-primary text-primary-foreground border-primary font-medium'
                      : 'border-border/70 hover:bg-foreground/[0.06] text-foreground'
                  "
                  @click="form.textColor = tc.value"
                >
                  {{ tc.label.replace('文字', '').replace('适配', '') }}
                </button>
              </div>
            </div>

            <div class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground block">卡片圆角</span>
              <div class="grid grid-cols-4 gap-1">
                <button
                  v-for="cr in CUSTOM_RADIUS_OPTIONS"
                  :key="cr.label"
                  type="button"
                  class="h-7 px-1 rounded-lg text-[10px] border transition-colors cursor-pointer truncate"
                  :class="
                    String(form.customRadius || '') === cr.value
                      ? 'bg-primary text-primary-foreground border-primary font-medium'
                      : 'border-border/70 hover:bg-foreground/[0.06] text-foreground'
                  "
                  @click="form.customRadius = cr.value"
                >
                  {{ cr.label === '跟随全局' ? '默认' : cr.label }}
                </button>
              </div>
            </div>
          </div>

          <!-- 卡片不透明度 -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-muted-foreground">卡片不透明度</span>
              <span class="font-mono tabular-nums text-foreground">{{ Number(form.cardOpacity ?? 100) }}%</span>
            </div>
            <Slider
              :model-value="[Number(form.cardOpacity ?? 100)]"
              :min="40"
              :max="100"
              :step="5"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && (form.cardOpacity = v[0])"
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
