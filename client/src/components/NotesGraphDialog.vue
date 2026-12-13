<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Network, ZoomIn, ZoomOut, RotateCcw, Search, ExternalLink, X } from 'lucide-vue-next';

interface GraphNoteInput {
  id: number;
  title: string;
  content: string;
  tags?: string[];
  is_encrypted?: number | boolean;
}

interface GraphNode {
  id: number;
  title: string;
  tags: string[];
  degree: number;
  wikiDegree: number;
  x: number;
  y: number;
  isEncrypted: boolean;
}

interface GraphEdge {
  source: number;
  target: number;
  kind: 'wikilink' | 'tag';
  label?: string;
}

const props = defineProps<{
  open: boolean;
  notes: GraphNoteInput[];
  inline?: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  selectNote: [noteId: number];
}>();

const showTagEdges = ref(true);
const hideIsolated = ref(true);
const searchQuery = ref('');
const hoveredNodeId = ref<number | null>(null);
const selectedNodeId = ref<number | null>(null);
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
let isPanning = false;
let panStartX = 0;
let panStartY = 0;

const WIDTH = 960;
const HEIGHT = 560;

const graphData = computed<{
  nodes: GraphNode[];
  edges: GraphEdge[];
  wikiEdgeCount: number;
  tagEdgeCount: number;
  isolatedCount: number;
  totalNotes: number;
}>(() => {
  const list = (props.notes || []).slice(0, 150);
  if (list.length === 0) {
    return { nodes: [], edges: [], wikiEdgeCount: 0, tagEdgeCount: 0, isolatedCount: 0, totalNotes: 0 };
  }

  const titleToId = new Map<string, number>();
  for (const n of list) {
    const key = String(n.title || '').trim().toLowerCase();
    if (key && !titleToId.has(key)) titleToId.set(key, n.id);
  }

  const edgeMap = new Map<string, GraphEdge>();
  let wikiEdgeCount = 0;
  let tagEdgeCount = 0;

  // 1. 解析 [[双链]] 强连接
  for (const n of list) {
    if (n.is_encrypted) continue;
    const text = String(n.content || '');
    const re = /\[\[([^\]\n<>]{1,120})\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const targetId = titleToId.get(m[1].trim().toLowerCase());
      if (targetId && targetId !== n.id) {
        const a = Math.min(n.id, targetId);
        const b = Math.max(n.id, targetId);
        const key = `${a}-${b}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, { source: n.id, target: targetId, kind: 'wikilink' });
          wikiEdgeCount++;
        }
      }
    }
  }

  // 2. 同标签关联（星型串联避免蜘蛛网）
  if (showTagEdges.value) {
    const tagGroups = new Map<string, number[]>();
    for (const n of list) {
      for (const t of n.tags || []) {
        const clean = String(t).trim().toLowerCase();
        if (!clean) continue;
        const arr = tagGroups.get(clean) || [];
        arr.push(n.id);
        tagGroups.set(clean, arr);
      }
    }
    for (const [tag, ids] of tagGroups.entries()) {
      if (ids.length < 2) continue;
      const capped = ids.slice(0, 10);
      const hub = capped[0];
      for (let i = 1; i < capped.length; i++) {
        const a = Math.min(hub, capped[i]);
        const b = Math.max(hub, capped[i]);
        const key = `${a}-${b}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, { source: hub, target: capped[i], kind: 'tag', label: `#${tag}` });
          tagEdgeCount++;
        }
      }
    }
  }

  const allEdges = Array.from(edgeMap.values());
  const degreeMap = new Map<number, number>();
  const wikiDegreeMap = new Map<number, number>();
  for (const e of allEdges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
    if (e.kind === 'wikilink') {
      wikiDegreeMap.set(e.source, (wikiDegreeMap.get(e.source) || 0) + 1);
      wikiDegreeMap.set(e.target, (wikiDegreeMap.get(e.target) || 0) + 1);
    }
  }

  const isolatedCount = list.filter((n) => (degreeMap.get(n.id) || 0) === 0).length;
  const visibleList = hideIsolated.value
    ? list.filter((n) => (degreeMap.get(n.id) || 0) > 0)
    : list;

  if (visibleList.length === 0) {
    return { nodes: [], edges: [], wikiEdgeCount, tagEdgeCount, isolatedCount, totalNotes: list.length };
  }

  const visibleIdSet = new Set(visibleList.map((n) => n.id));
  const edges = allEdges.filter((e) => visibleIdSet.has(e.source) && visibleIdSet.has(e.target));

  // 分区初始布局：有连接的节点聚在中心，孤立节点均匀排列在外环，大幅提升清晰度
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const connected = visibleList.filter((n) => (degreeMap.get(n.id) || 0) > 0);
  const isolated = visibleList.filter((n) => (degreeMap.get(n.id) || 0) === 0);

  const nodes: GraphNode[] = [];
  connected.forEach((n, idx) => {
    const angle = (idx / Math.max(1, connected.length)) * Math.PI * 2;
    const r = Math.min(WIDTH, HEIGHT) * (connected.length <= 6 ? 0.22 : 0.30);
    nodes.push({
      id: n.id,
      title: n.title || '未命名笔记',
      tags: Array.isArray(n.tags) ? n.tags : [],
      degree: degreeMap.get(n.id) || 0,
      wikiDegree: wikiDegreeMap.get(n.id) || 0,
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
      isEncrypted: Boolean(n.is_encrypted),
    });
  });

  // 孤立节点整齐排布在外圈，不遮挡中心关联图
  isolated.forEach((n, idx) => {
    const angle = (idx / Math.max(1, isolated.length)) * Math.PI * 2 - Math.PI / 2;
    const rx = connected.length > 0 ? WIDTH * 0.43 : WIDTH * 0.36;
    const ry = connected.length > 0 ? HEIGHT * 0.42 : HEIGHT * 0.35;
    nodes.push({
      id: n.id,
      title: n.title || '未命名笔记',
      tags: Array.isArray(n.tags) ? n.tags : [],
      degree: 0,
      wikiDegree: 0,
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
      isEncrypted: Boolean(n.is_encrypted),
    });
  });

  // 对有连接的节点执行更宽松的力导向布局 + 防重叠最小距离约束
  const connectedNodes = nodes.filter((n) => n.degree > 0);
  if (connectedNodes.length > 1) {
    const vx = new Float64Array(connectedNodes.length);
    const vy = new Float64Array(connectedNodes.length);
    const idxById = new Map<number, number>(connectedNodes.map((n, i) => [n.id, i]));

    const kRepel = 4600;
    const kSpring = 0.04;
    const kCenter = 0.012;

    for (let iter = 0; iter < 110; iter++) {
      for (let i = 0; i < connectedNodes.length; i++) {
        for (let j = i + 1; j < connectedNodes.length; j++) {
          const dx = connectedNodes[i].x - connectedNodes[j].x;
          const dy = connectedNodes[i].y - connectedNodes[j].y;
          const distSq = dx * dx + dy * dy + 64;
          const dist = Math.sqrt(distSq);
          const force = kRepel / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          vx[i] += fx;
          vy[i] += fy;
          vx[j] -= fx;
          vy[j] -= fy;
        }
      }
      for (const e of edges) {
        const i = idxById.get(e.source);
        const j = idxById.get(e.target);
        if (i === undefined || j === undefined) continue;
        const dx = connectedNodes[j].x - connectedNodes[i].x;
        const dy = connectedNodes[j].y - connectedNodes[i].y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetLen = e.kind === 'wikilink' ? 115 : 150;
        const diff = (dist - targetLen) * kSpring;
        const fx = (dx / dist) * diff;
        const fy = (dy / dist) * diff;
        vx[i] += fx;
        vy[i] += fy;
        vx[j] -= fx;
        vy[j] -= fy;
      }
      for (let i = 0; i < connectedNodes.length; i++) {
        vx[i] = (vx[i] + (cx - connectedNodes[i].x) * kCenter) * 0.78;
        vy[i] = (vy[i] + (cy - connectedNodes[i].y) * kCenter) * 0.78;
        connectedNodes[i].x = Math.max(90, Math.min(WIDTH - 90, connectedNodes[i].x + vx[i]));
        connectedNodes[i].y = Math.max(60, Math.min(HEIGHT - 70, connectedNodes[i].y + vy[i]));
      }
    }
  }

  return { nodes, edges, wikiEdgeCount, tagEdgeCount, isolatedCount, totalNotes: list.length };
});

const nodeLookup = computed(() => {
  const m = new Map<number, GraphNode>();
  for (const n of graphData.value.nodes) m.set(n.id, n);
  return m;
});

const activeFocusId = computed(() => hoveredNodeId.value ?? selectedNodeId.value);

const searchMatchedIds = computed<Set<number>>(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  if (!kw) return new Set();
  const out = new Set<number>();
  for (const n of graphData.value.nodes) {
    if (n.title.toLowerCase().includes(kw) || n.tags.some((t) => t.toLowerCase().includes(kw))) {
      out.add(n.id);
    }
  }
  return out;
});

const neighborSet = computed(() => {
  const set = new Set<number>();
  const targetId = activeFocusId.value;
  if (targetId === null) return set;
  set.add(targetId);
  for (const e of graphData.value.edges) {
    if (e.source === targetId) set.add(e.target);
    if (e.target === targetId) set.add(e.source);
  }
  return set;
});

const selectedNodeDetail = computed(() => {
  if (selectedNodeId.value === null) return null;
  const node = nodeLookup.value.get(selectedNodeId.value);
  if (!node) return null;
  const neighbors: Array<{ id: number; title: string; kind: 'wikilink' | 'tag'; label?: string }> = [];
  for (const e of graphData.value.edges) {
    if (e.source === node.id || e.target === node.id) {
      const otherId = e.source === node.id ? e.target : e.source;
      const other = nodeLookup.value.get(otherId);
      if (other) neighbors.push({ id: other.id, title: other.title, kind: e.kind, label: e.label });
    }
  }
  return { node, neighbors };
});

function nodeRadius(degree: number): number {
  return Math.min(15, 6.5 + Math.sqrt(degree) * 2.6);
}

function shortLabel(title: string): string {
  return title.length > 12 ? title.slice(0, 12) + '…' : title;
}

function pillWidth(title: string): number {
  const s = shortLabel(title);
  let width = 14;
  for (const ch of s) {
    width += ch.charCodeAt(0) > 255 ? 10.5 : 6.2;
  }
  return Math.min(156, Math.max(46, Math.round(width)));
}

function isNodeHighlighted(nodeId: number): boolean {
  if (searchMatchedIds.value.size > 0) return searchMatchedIds.value.has(nodeId);
  if (activeFocusId.value !== null) return neighborSet.value.has(nodeId);
  return true;
}

function resetView() {
  zoom.value = 1;
  panX.value = 0;
  panY.value = 0;
}

function onSvgMouseDown(e: MouseEvent) {
  if ((e.target as HTMLElement)?.closest('[data-node-id]')) return;
  isPanning = true;
  panStartX = e.clientX - panX.value;
  panStartY = e.clientY - panY.value;
}

function onSvgMouseMove(e: MouseEvent) {
  if (!isPanning) return;
  panX.value = e.clientX - panStartX;
  panY.value = e.clientY - panStartY;
}

function onSvgMouseUp() {
  isPanning = false;
}

function onWheel(e: WheelEvent) {
  e.preventDefault();
  const delta = e.deltaY < 0 ? 0.14 : -0.14;
  zoom.value = Math.min(2.6, Math.max(0.45, Number((zoom.value + delta).toFixed(2))));
}

function handleSelectNode(nodeId: number) {
  if (selectedNodeId.value === nodeId) {
    openNote(nodeId);
  } else {
    selectedNodeId.value = nodeId;
  }
}

function openNote(nodeId: number) {
  emit('selectNote', nodeId);
  emit('update:open', false);
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      hoveredNodeId.value = null;
      selectedNodeId.value = null;
      searchQuery.value = '';
      resetView();
    }
  }
);
</script>

<template>
  <div v-if="open" class="absolute inset-0 z-20 bg-background flex flex-col overflow-hidden">
    <!-- 单行精简知识图谱顶栏 -->
    <div
      class="px-4 sm:px-5 h-12 shrink-0 border-b flex items-center justify-between gap-2 overflow-x-auto scrollbar-none"
      :style="{ borderColor: 'var(--zen-glass-border)' }"
    >
      <!-- 左侧：标题与精简统计 -->
      <div class="flex items-center gap-2 shrink-0">
        <span class="text-sm font-semibold text-foreground whitespace-nowrap">知识图谱</span>
        <span class="hidden lg:inline-flex items-center px-2 py-0.5 rounded-full bg-foreground/[0.06] text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
          {{ graphData.nodes.length }}/{{ graphData.totalNotes }} 节点 · {{ graphData.wikiEdgeCount }} 双链 · {{ graphData.tagEdgeCount }} 标签
        </span>
      </div>

      <!-- 右侧：搜索 + 过滤胶囊 + 缩放控制（单行排布） -->
      <div class="flex items-center gap-1.5 shrink-0">
        <div class="relative flex items-center">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="定位笔记或标签..."
            class="h-7 w-32 sm:w-44 pl-7 pr-6 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.09] focus:bg-foreground/[0.11] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none transition-colors"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2 text-muted-foreground hover:text-foreground cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-3" />
          </button>
        </div>

        <button
          type="button"
          class="h-7 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer"
          :class="showTagEdges ? 'bg-primary/15 text-primary' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
          title="显示同标签关联连线"
          @click="showTagEdges = !showTagEdges"
        >
          同标签
        </button>

        <button
          type="button"
          class="h-7 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer tabular-nums"
          :class="hideIsolated ? 'bg-primary/15 text-primary' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
          title="隐藏无双链和标签关联的孤立笔记"
          @click="hideIsolated = !hideIsolated"
        >
          隐藏孤立 ({{ graphData.isolatedCount }})
        </button>

        <div class="inline-flex items-center rounded-full bg-foreground/[0.06] p-0.5">
          <button
            type="button"
            class="size-6 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer"
            title="缩小"
            @click="zoom = Math.max(0.45, Number((zoom - 0.2).toFixed(2)))"
          >
            <ZoomOut class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-6 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer"
            title="放大"
            @click="zoom = Math.min(2.6, Number((zoom + 0.2).toFixed(2)))"
          >
            <ZoomIn class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-6 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer"
            title="重置视图"
            @click="resetView"
          >
            <RotateCcw class="size-3.5" />
          </button>
        </div>
      </div>
    </div>

    <div class="relative flex-1 min-h-0 bg-muted/20 overflow-hidden select-none">
        <div
          v-if="graphData.nodes.length === 0"
          class="h-full flex flex-col items-center justify-center text-muted-foreground text-xs px-6 text-center space-y-1.5"
        >
          <Network class="size-8 opacity-40" />
          <p class="m-0 font-medium text-foreground/80">
            {{ hideIsolated && graphData.totalNotes > 0 ? '当前没有已建立关联的笔记' : '暂无笔记可生成知识图谱' }}
          </p>
          <p class="m-0 text-[0.6875rem]">在正文中使用 <code class="px-1 rounded bg-muted">[[笔记标题]]</code> 建立双链，或为相关笔记添加相同标签即可连线成图</p>
        </div>

        <svg
          v-else
          :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
          class="w-full h-full cursor-grab active:cursor-grabbing"
          @mousedown="onSvgMouseDown"
          @mousemove="onSvgMouseMove"
          @mouseup="onSvgMouseUp"
          @mouseleave="onSvgMouseUp"
          @wheel="onWheel"
          @click.self="selectedNodeId = null"
        >
          <g :transform="`translate(${panX}, ${panY}) scale(${zoom})`" style="transform-origin: center;">
            <!-- 连线层 -->
            <g>
              <line
                v-for="(edge, idx) in graphData.edges"
                :key="`e-${idx}`"
                :x1="nodeLookup.get(edge.source)?.x || 0"
                :y1="nodeLookup.get(edge.source)?.y || 0"
                :x2="nodeLookup.get(edge.target)?.x || 0"
                :y2="nodeLookup.get(edge.target)?.y || 0"
                stroke="currentColor"
                :stroke-dasharray="edge.kind === 'tag' ? '4 4' : undefined"
                :stroke-width="
                  activeFocusId !== null && (edge.source === activeFocusId || edge.target === activeFocusId)
                    ? 2.2
                    : edge.kind === 'wikilink'
                      ? 1.7
                      : 1.1
                "
                :class="
                  activeFocusId !== null && (edge.source === activeFocusId || edge.target === activeFocusId)
                    ? edge.kind === 'wikilink'
                      ? 'text-primary opacity-95'
                      : 'text-sky-500 opacity-90'
                    : activeFocusId !== null
                      ? 'text-muted-foreground opacity-10'
                      : edge.kind === 'wikilink'
                        ? 'text-primary/60'
                        : 'text-muted-foreground/35'
                "
              />
            </g>

            <!-- 节点 + 清晰防遮挡标签胶囊层 -->
            <g
              v-for="node in graphData.nodes"
              :key="node.id"
              :data-node-id="node.id"
              :transform="`translate(${node.x}, ${node.y})`"
              class="cursor-pointer transition-opacity duration-150"
              :style="{ opacity: isNodeHighlighted(node.id) ? 1 : 0.16 }"
              @mouseenter="hoveredNodeId = node.id"
              @mouseleave="hoveredNodeId = null"
              @click.stop="handleSelectNode(node.id)"
              @dblclick.stop="openNote(node.id)"
            >
              <!-- 选中外圈光环 -->
              <circle
                v-if="selectedNodeId === node.id || hoveredNodeId === node.id || searchMatchedIds.has(node.id)"
                :r="nodeRadius(node.degree) + 4.5"
                class="fill-primary/15 stroke-primary/60"
                stroke-width="1.2"
              />
              <circle
                :r="nodeRadius(node.degree)"
                :class="
                  selectedNodeId === node.id || hoveredNodeId === node.id
                    ? 'fill-primary stroke-background stroke-2'
                    : node.isEncrypted
                      ? 'fill-amber-500 stroke-background stroke-[1.5]'
                      : node.wikiDegree > 0
                        ? 'fill-primary stroke-background stroke-[1.5]'
                        : node.degree > 0
                          ? 'fill-sky-500 stroke-background stroke-[1.5]'
                          : 'fill-muted-foreground/60 stroke-background stroke-[1.5]'
                "
              />
              <!-- 带背景胶囊的文字，彻底解决与连线重叠看不清的问题 -->
              <rect
                :x="-pillWidth(node.title) / 2"
                :y="nodeRadius(node.degree) + 5"
                :width="pillWidth(node.title)"
                height="18"
                rx="5"
                class="fill-background/90 stroke-border/70 pointer-events-none"
                stroke-width="0.8"
              />
              <text
                :y="nodeRadius(node.degree) + 17.5"
                text-anchor="middle"
                class="fill-foreground text-[0.625rem] pointer-events-none"
                :class="selectedNodeId === node.id || hoveredNodeId === node.id ? 'font-semibold' : 'font-normal'"
              >
                {{ shortLabel(node.title) }}
              </text>
            </g>
          </g>
        </svg>

        <!-- 左下角图例 -->
        <div class="absolute bottom-2.5 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.625rem] text-muted-foreground bg-background/90 backdrop-blur px-2.5 py-1.5 rounded-lg border border-border/70 shadow-sm">
          <span class="inline-flex items-center gap-1"><span class="inline-block size-2 rounded-full bg-primary" /> 双链核心</span>
          <span class="inline-flex items-center gap-1"><span class="inline-block size-2 rounded-full bg-sky-500" /> 标签关联</span>
          <span class="inline-flex items-center gap-1"><span class="inline-block size-2 rounded-full bg-amber-500" /> 加密笔记</span>
          <span class="inline-flex items-center gap-1"><span class="inline-block w-3 h-0.5 bg-primary" /> [[双链]]</span>
          <span class="inline-flex items-center gap-1"><span class="inline-block w-3 border-t border-dashed border-muted-foreground" /> 同标签</span>
        </div>

        <!-- 选中节点详情浮条（单击节点展示关系与直达按钮） -->
        <div
          v-if="selectedNodeDetail"
          class="absolute bottom-2.5 right-3 left-3 sm:left-auto sm:max-w-sm rounded-lg border border-border bg-background/95 backdrop-blur p-3 shadow-md space-y-2 text-xs"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="font-semibold text-foreground truncate">{{ selectedNodeDetail.node.title }}</div>
              <div class="text-[0.6875rem] text-muted-foreground mt-0.5">
                关联 {{ selectedNodeDetail.neighbors.length }} 篇笔记
                <span v-if="selectedNodeDetail.node.tags.length"> · {{ selectedNodeDetail.node.tags.map((t) => `#${t}`).join(' ') }}</span>
              </div>
            </div>
            <Button size="sm" class="h-7 px-2.5 text-[0.6875rem] gap-1 shrink-0 cursor-pointer" @click="openNote(selectedNodeDetail.node.id)">
              <ExternalLink class="size-3" />
              <span>打开</span>
            </Button>
          </div>
          <div v-if="selectedNodeDetail.neighbors.length > 0" class="flex flex-wrap gap-1 pt-1 border-t border-border/60">
            <Badge
              v-for="nb in selectedNodeDetail.neighbors.slice(0, 6)"
              :key="nb.id"
              variant="secondary"
              class="text-[0.625rem] h-5 px-1.5 cursor-pointer hover:bg-primary/15"
              @click="selectedNodeId = nb.id"
            >
              {{ nb.kind === 'wikilink' ? '[[ ' + nb.title + ' ]]' : `${nb.title} (${nb.label})` }}
            </Badge>
          </div>
        </div>
      </div>
    </div>
</template>
