<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { aiApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CheckCircle2, Circle, Loader2, Plus, RotateCw, Star, X } from 'lucide-vue-next';

const aiSettings = ref({
  api_key: '',
  base_url: 'https://api.deepseek.com/v1',
  model: '',
  writing_model: '',
  bookmark_model: '',
  extension_model: '',
  system_prompt: '你是一个知识渊博、高效简洁的智能全能助理。',
  has_api_key: 'false',
  api_key_masked: '',
  available_models: [] as string[],
  temperature: 0.7,
  top_p: 0.95,
  max_tokens: 4096,
  reasoning_mode: false,
});

const savingAiSettings = ref(false);
const fetchingModels = ref(false);
const allFetchedModels = ref<string[]>([]);
const customModelName = ref('');

function safeParseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((s): s is string => typeof s === 'string');
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function loadAiSettings() {
  try {
    const { data } = await aiApi.getSettings();
    if (data && data.settings) {
      aiSettings.value = { ...aiSettings.value, ...data.settings };
      if (data.settings.available_models !== undefined) {
        aiSettings.value.available_models = safeParseStringArray(data.settings.available_models);
      }
      if (data.settings.all_models !== undefined) {
        allFetchedModels.value = safeParseStringArray(data.settings.all_models);
      } else if (data.settings.available_models !== undefined) {
        allFetchedModels.value = [...aiSettings.value.available_models];
      } else {
        allFetchedModels.value = [];
        aiSettings.value.available_models = [];
      }
    }
  } catch (e) {
    console.error('加载 AI 设置失败', e);
  }
}

function removeModel(modelId: string) {
  const fIdx = allFetchedModels.value.indexOf(modelId);
  if (fIdx >= 0) allFetchedModels.value.splice(fIdx, 1);
  const aIdx = (aiSettings.value.available_models || []).indexOf(modelId);
  if (aIdx >= 0) aiSettings.value.available_models.splice(aIdx, 1);
  if (aiSettings.value.model === modelId) {
    aiSettings.value.model = aiSettings.value.available_models[0] || allFetchedModels.value[0] || '';
  }
  toast.success(`已删除模型「${modelId}」`);
  saveAdminAiSettings();
}

async function fetchOnlineModels() {
  if (fetchingModels.value) return;
  fetchingModels.value = true;
  try {
    const { data } = await aiApi.fetchModels({
      base_url: aiSettings.value.base_url,
      api_key: aiSettings.value.api_key || undefined,
    });
    if (data && data.models && data.models.length > 0) {
      allFetchedModels.value = Array.from(new Set([...data.models, ...aiSettings.value.available_models]))
        .filter(Boolean)
        .sort();
      if (!aiSettings.value.available_models || aiSettings.value.available_models.length === 0) {
        aiSettings.value.available_models = [...data.models];
      }
      toast.success(`成功读取到 ${data.models.length} 个模型`);
    } else {
      toast.warning('未能读取到模型列表');
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '读取模型失败，请检查 Base URL 与 API Key');
  } finally {
    fetchingModels.value = false;
  }
}

function toggleModelCheck(modelId: string) {
  const list = aiSettings.value.available_models || [];
  const idx = list.indexOf(modelId);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(modelId);
  if (list.length > 0 && !list.includes(aiSettings.value.model)) {
    aiSettings.value.model = list[0];
  }
}

function setDefaultModel(modelId: string) {
  aiSettings.value.model = modelId;
  if (!aiSettings.value.available_models.includes(modelId)) {
    aiSettings.value.available_models.push(modelId);
  }
  toast.success(`已将「${modelId}」设为默认模型`);
}

function selectAllModels() {
  aiSettings.value.available_models = [...allFetchedModels.value];
}

function clearAllModels() {
  allFetchedModels.value = [];
  aiSettings.value.available_models = [];
  aiSettings.value.model = '';
  toast.success('已清空模型列表');
  saveAdminAiSettings();
}

function addCustomModel() {
  const m = customModelName.value.trim();
  if (!m) return;
  if (!allFetchedModels.value.includes(m)) allFetchedModels.value.push(m);
  if (!aiSettings.value.available_models.includes(m)) aiSettings.value.available_models.push(m);
  customModelName.value = '';
  toast.success(`已添加: ${m}`);
}

async function saveAdminAiSettings() {
  savingAiSettings.value = true;
  try {
    await aiApi.saveSettings({
      api_key: aiSettings.value.api_key || undefined,
      base_url: aiSettings.value.base_url,
      model: aiSettings.value.model,
      writing_model: aiSettings.value.writing_model,
      bookmark_model: aiSettings.value.bookmark_model,
      extension_model: aiSettings.value.extension_model,
      system_prompt: aiSettings.value.system_prompt,
      available_models: aiSettings.value.available_models,
      all_models: allFetchedModels.value,
      temperature: aiSettings.value.temperature,
      top_p: aiSettings.value.top_p,
      max_tokens: aiSettings.value.max_tokens,
      reasoning_mode: aiSettings.value.reasoning_mode,
    });
    toast.success('AI 模型配置已保存');
    loadAiSettings();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败');
  } finally {
    savingAiSettings.value = false;
  }
}

onMounted(loadAiSettings);
</script>

<template>
  <div class="space-y-6">
    <!-- 1. 接口凭据配置 -->
    <div class="space-y-3">
      <h3 class="text-xs font-semibold text-foreground m-0">API 接口配置</h3>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">API Base URL</label>
          <Input v-model="aiSettings.base_url" placeholder="https://api.deepseek.com/v1" class="text-xs h-8 bg-background" />
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">API Key</label>
          <Input
            v-model="aiSettings.api_key"
            type="password"
            class="text-xs h-8 bg-background"
            :placeholder="aiSettings.has_api_key === 'true' ? `已配置 (${aiSettings.api_key_masked})，输入新密钥可覆盖` : 'sk-...'"
          />
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 2. 模型列表与专属场景 -->
    <div class="space-y-4">
      <div class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h3 class="text-xs font-semibold text-foreground m-0">可用模型</h3>
            <span class="text-[0.6875rem] text-muted-foreground">默认：{{ aiSettings.model || '未设定' }}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              class="h-7 px-2 text-xs font-medium gap-1 cursor-pointer"
              :disabled="fetchingModels"
              @click="fetchOnlineModels"
            >
              <Loader2 v-if="fetchingModels" class="h-3 w-3 animate-spin text-primary" />
              <RotateCw v-else class="h-3 w-3 text-muted-foreground" />
              <span>{{ fetchingModels ? '获取中...' : '获取' }}</span>
            </Button>
            <Button variant="outline" size="sm" class="h-7 px-2 text-xs font-medium cursor-pointer" @click="selectAllModels">
              全选
            </Button>
            <Button variant="outline" size="sm" class="h-7 px-2 text-xs font-medium cursor-pointer" @click="clearAllModels">
              清空
            </Button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 max-h-56 overflow-y-auto p-2.5 rounded-lg border border-border/60 bg-muted/20">
          <div v-if="allFetchedModels.length === 0" class="text-xs text-muted-foreground py-4 col-span-full text-center">
            暂无模型，点击「获取」或在下方手动添加
          </div>
          <div
            v-for="m in allFetchedModels"
            :key="m"
            class="flex items-center justify-between px-2.5 py-1.5 rounded-md border transition-colors cursor-pointer"
            :class="[
              (aiSettings.available_models || []).includes(m)
                ? 'bg-background border-primary/50 text-foreground font-medium shadow-sm'
                : 'bg-muted/40 border-border/60 text-muted-foreground hover:border-border',
            ]"
            @click="toggleModelCheck(m)"
          >
            <div class="flex items-center gap-1.5 flex-1 min-w-0 pr-1">
              <CheckCircle2 v-if="(aiSettings.available_models || []).includes(m)" class="h-3.5 w-3.5 text-primary flex-shrink-0" />
              <Circle v-else class="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
              <span class="text-xs truncate">{{ m }}</span>
            </div>

            <div class="flex items-center gap-1 flex-shrink-0">
              <Button
                variant="ghost"
                size="icon-xs"
                class="cursor-pointer"
                :class="aiSettings.model === m ? 'text-amber-500 hover:text-amber-500' : 'text-muted-foreground hover:text-foreground'"
                :title="aiSettings.model === m ? '当前默认模型' : '点击设为默认模型'"
                @click.stop="setDefaultModel(m)"
              >
                <Star class="h-3.5 w-3.5" :class="aiSettings.model === m ? 'fill-amber-500 text-amber-500' : ''" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                class="text-muted-foreground hover:text-destructive cursor-pointer"
                title="删除此模型"
                @click.stop="removeModel(m)"
              >
                <X class="h-3 w-3" />
              </Button>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <Input
            v-model="customModelName"
            placeholder="手动添加模型名称 (如 qwen-plus)"
            class="h-8 text-xs bg-background"
            @keyup.enter="addCustomModel"
          />
          <Button size="sm" variant="secondary" class="h-8 px-2.5 text-xs font-medium gap-1 shrink-0 cursor-pointer" @click="addCustomModel">
            <Plus class="h-3.5 w-3.5" />
            <span>添加</span>
          </Button>
        </div>
      </div>

      <!-- 专属场景模型 -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-border/60">
        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">笔记写作模型</label>
          <Select
            :model-value="aiSettings.writing_model || '__default__'"
            @update:model-value="aiSettings.writing_model = $event === '__default__' ? '' : String($event)"
          >
            <SelectTrigger class="w-full h-8 text-xs bg-background">
              <SelectValue placeholder="跟随全局默认" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">跟随全局默认</SelectItem>
              <SelectItem v-for="m in allFetchedModels" :key="m" :value="m">{{ m }}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">书签解析模型</label>
          <Select
            :model-value="aiSettings.bookmark_model || '__default__'"
            @update:model-value="aiSettings.bookmark_model = $event === '__default__' ? '' : String($event)"
          >
            <SelectTrigger class="w-full h-8 text-xs bg-background">
              <SelectValue placeholder="跟随全局默认" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">跟随全局默认</SelectItem>
              <SelectItem v-for="m in allFetchedModels" :key="m" :value="m">{{ m }}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">浏览器插件模型</label>
          <Select
            :model-value="aiSettings.extension_model || '__default__'"
            @update:model-value="aiSettings.extension_model = $event === '__default__' ? '' : String($event)"
          >
            <SelectTrigger class="w-full h-8 text-xs bg-background">
              <SelectValue placeholder="跟随全局默认" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">跟随全局默认</SelectItem>
              <SelectItem v-for="m in allFetchedModels" :key="m" :value="m">{{ m }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 3. 推理参数与提示词 -->
    <div class="space-y-4">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-semibold text-foreground m-0">推理参数与提示词</h3>
        <label class="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
          <span class="text-muted-foreground">深度思考 (CoT)</span>
          <Switch :checked="aiSettings.reasoning_mode" @update:checked="aiSettings.reasoning_mode = $event" />
        </label>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div class="space-y-2 p-3 rounded-lg border border-border/60 bg-muted/20 flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-xs font-medium text-foreground">Temperature</label>
              <span class="font-mono text-xs font-semibold text-primary">{{ aiSettings.temperature }}</span>
            </div>
            <div class="text-[0.6875rem] text-muted-foreground mb-1.5">
              {{ aiSettings.temperature < 0.4 ? '严谨精准' : aiSettings.temperature > 1.0 ? '创意发散' : '通用平衡' }}
            </div>
          </div>
          <Slider
            :model-value="[aiSettings.temperature]"
            :min="0"
            :max="2"
            :step="0.05"
            class="py-1 cursor-pointer"
            @update:model-value="aiSettings.temperature = $event?.[0] ?? 0.7"
          />
        </div>

        <div class="space-y-2 p-3 rounded-lg border border-border/60 bg-muted/20 flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-xs font-medium text-foreground">Top-P</label>
              <span class="font-mono text-xs font-semibold text-primary">{{ aiSettings.top_p }}</span>
            </div>
            <div class="text-[0.6875rem] text-muted-foreground mb-1.5">核采样阈值</div>
          </div>
          <Slider
            :model-value="[aiSettings.top_p]"
            :min="0.1"
            :max="1"
            :step="0.05"
            class="py-1 cursor-pointer"
            @update:model-value="aiSettings.top_p = $event?.[0] ?? 0.95"
          />
        </div>

        <div class="space-y-2 p-3 rounded-lg border border-border/60 bg-muted/20 flex flex-col justify-between">
          <div>
            <label class="block text-xs font-medium text-foreground mb-1">Max Tokens</label>
            <div class="text-[0.6875rem] text-muted-foreground mb-1.5">单次最大输出</div>
          </div>
          <Input
            v-model.number="aiSettings.max_tokens"
            type="number"
            :min="256"
            :max="65536"
            :step="512"
            class="w-full text-xs h-8 bg-background"
            placeholder="4096"
          />
        </div>
      </div>

      <div class="space-y-1.5">
        <label class="block text-xs font-medium text-foreground">系统提示词 (System Prompt)</label>
        <Textarea
          v-model="aiSettings.system_prompt"
          :rows="3"
          placeholder="设置全局回复规范与角色设定..."
          class="text-xs bg-background resize-y"
        />
      </div>
    </div>

    <!-- 底部保存栏 -->
    <div class="pt-3 border-t border-border/60 flex items-center justify-end">
      <Button size="sm" class="gap-1.5 cursor-pointer" :disabled="savingAiSettings" @click="saveAdminAiSettings">
        <Loader2 v-if="savingAiSettings" class="h-3.5 w-3.5 animate-spin" />
        <span>{{ savingAiSettings ? '保存中...' : '保存配置' }}</span>
      </Button>
    </div>
  </div>
</template>
