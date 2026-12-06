<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Network, ZoomIn, ZoomOut, RotateCcw } from 'lucide-vue-next';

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
  degree: number;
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
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  selectNote: [noteId: number];
}>();

const showTagEdges = ref(true);
const hoveredNodeId = ref<number | null>(null);
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
let isPanning = false;
let panStartX = 0;
let panStartY = 0;

const WIDTH = 760;
const HEIGHT = 480;

const graphData = computed<{ nodes: GraphNode[]; edges: GraphEdge[]; wikiEdgeCount: number; isolatedCount: number }>(() => {
  const list = (props.notes || []).slice(0, 140);
  if (list.length === 0) {
    return { nodes: [], edges: [], wikiEdgeCount: 0, isolatedCount: 0 };
  }

  const titleToId = new Map<string, number>();
  for (const n of list) {
    const key = String(n.title || '').trim().toLowerCase();
    if (key && !titleToId.has(key)) titleToId.set(key, n.id);
  }

  const edgeMap = new Map<string, GraphEdge>();
  let wikiEdgeCount = 0;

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

  // 2. 可选：同标签弱连接（每个标签最多串联前 12 篇，避免满屏蜘蛛网）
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
      const capped = ids.slice(0, 12);
      const hub = capped[0];
      for (let i = 1; i < capped.length; i++) {
        const a = Math.min(hub, capped[i]);
        const b = Math.max(hub, capped[i]);
        const key = `${a}-${b}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, { source: hub, target: capped[i], kind: 'tag', label: `#${tag}` });
        }
      }
    }
  }

  const edges = Array.from(edgeMap.values());
  const degreeMap = new Map<number, number>();
  for (const e of edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
  }

  // 初始环形分布 + 轻量级力导向迭代（90 次，纯数学无外部依赖）
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const initRadius = Math.min(WIDTH, HEIGHT) * 0.36;
  const nodes: GraphNode[] = list.map((n, idx) => {
    const angle = (idx / list.length) * Math.PI * 2;
    const r = initRadius * (0.65 + ((idx * 37) % 35) / 100);
    return {
      id: n.id,
      title: n.title || '未命名笔记',
      degree: degreeMap.get(n.id) || 0,
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
      isEncrypted: Boolean(n.is_encrypted),
    };
  });

  const nodeById = new Map<number, GraphNode>(nodes.map((n) => [n.id, n]));
  const vx = new Float64Array(nodes.length);
  const vy = new Float64Array(nodes.length);
  const idxById = new Map<number, number>(nodes.map((n, i) => [n.id, i]));

  const kRepel = 2200;
  const kSpring = 0.045;
  const kCenter = 0.015;

  for (let iter = 0; iter < 85; iter++) {
    // 排斥力
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x;
        const dy = nodes[i].y - nodes[j].y;
        const distSq = dx * dx + dy * dy + 25;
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
    // 弹簧引力
    for (const e of edges) {
      const i = idxById.get(e.source);
      const j = idxById.get(e.target);
      if (i === undefined || j === undefined) continue;
      const dx = nodes[j].x - nodes[i].x;
      const dy = nodes[j].y - nodes[i].y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const targetLen = e.kind === 'wikilink' ? 78 : 115;
      const diff = (dist - targetLen) * kSpring;
      const fx = (dx / dist) * diff;
      const fy = (dy / dist) * diff;
      vx[i] += fx;
      vy[i] += fy;
      vx[j] -= fx;
      vy[j] -= fy;
    }
    // 向心力 + 阻尼更新
    for (let i = 0; i < nodes.length; i++) {
      vx[i] = (vx[i] + (cx - nodes[i].x) * kCenter) * 0.78;
      vy[i] = (vy[i] + (cy - nodes[i].y) * kCenter) * 0.78;
      nodes[i].x = Math.max(36, Math.min(WIDTH - 36, nodes[i].x + vx[i]));
      nodes[i].y = Math.max(36, Math.min(HEIGHT - 36, nodes[i].y + vy[i]));
    }
  }

  const isolatedCount = nodes.filter((n) => n.degree === 0).length;
  void nodeById;
  return { nodes, edges, wikiEdgeCount, isolatedCount };
});

const nodeLookup = computed(() => {
  const m = new Map<number, GraphNode>();
  for (const n of graphData.value.nodes) m.set(n.id, n);
  return m;
});

const neighborSet = computed(() => {
  const set = new Set<number>();
  if (hoveredNodeId.value === null) return set;
  set.add(hoveredNodeId.value);
  for (const e of graphData.value.edges) {
    if (e.source === hoveredNodeId.value) set.add(e.target);
    if (e.target === hoveredNodeId.value) set.add(e.source);
  }
  return set;
});

function nodeRadius(degree: number): number {
  return Math.min(14, 5.5 + Math.sqrt(degree) * 2.5);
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
  const delta = e.deltaY < 0 ? 0.12 : -0.12;
  zoom.value = Math.min(2.4, Math.max(0.5, Number((zoom.value + delta).toFixed(2))));
}

function handleClickNode(nodeId: number) {
  emit('selectNote', nodeId);
  emit('update:open', false);
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      hoveredNodeId.value = null;
      resetView();
    }
  }
);
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[820px] p-0 gap-0 overflow-hidden flex flex-col">
      <DialogHeader class="px-5 py-3.5 border-b border-border shrink-0">
        <div class="flex items-center justify-between gap-2 pr-7 flex-wrap">
          <div class="flex items-center gap-2 min-w-0">
            <Network class="size-4 text-primary shrink-0" />
            <div>
              <DialogTitle class="text-sm font-semibold">笔记知识图谱</DialogTitle>
              <DialogDescription class="text-[11px] text-muted-foreground mt-0.5">
                共 {{ graphData.nodes.length }} 篇笔记 · {{ graphData.wikiEdgeCount }} 条 [[双链]] · {{ graphData.isolatedCount }} 篇孤岛笔记（点击节点直达）
              </DialogDescription>
            </div>
          </div>
          <div class="flex items-center gap-1.5">
            <label class="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground mr-2 cursor-pointer select-none">
              <input v-model="showTagEdges" type="checkbox" class="rounded" />
              <span>显示同标签关联</span>
            </label>
            <Button variant="outline" size="icon" class="size-7 cursor-pointer" title="放大" @click="zoom = Math.min(2.4, Number((zoom + 0.2).toFixed(2)))">
              <ZoomIn class="size-3.5" />
            </Button>
            <Button variant="outline" size="icon" class="size-7 cursor-pointer" title="缩小" @click="zoom = Math.max(0.5, Number((zoom - 0.2).toFixed(2)))">
              <ZoomOut class="size-3.5" />
            </Button>
            <Button variant="outline" size="icon" class="size-7 cursor-pointer" title="重置视图" @click="resetView">
              <RotateCcw class="size-3.5" />
            </Button>
          </div>
        </div>
      </DialogHeader>

      <div class="relative bg-muted/20 overflow-hidden select-none" style="height: 480px;">
        <div
          v-if="graphData.nodes.length === 0"
          class="h-full flex flex-col items-center justify-center text-muted-foreground text-xs"
        >
          <Network class="size-8 mb-2 opacity-40" />
          <p class="m-0">暂无笔记可生成知识图谱，试试在笔记中使用 [[笔记标题]] 建立双链</p>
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
        >
          <g :transform="`translate(${panX}, ${panY}) scale(${zoom})`" style="transform-origin: center;">
            <!-- 连线 -->
            <line
              v-for="(edge, idx) in graphData.edges"
              :key="`e-${idx}`"
              :x1="nodeLookup.get(edge.source)?.x || 0"
              :y1="nodeLookup.get(edge.source)?.y || 0"
              :x2="nodeLookup.get(edge.target)?.x || 0"
              :y2="nodeLookup.get(edge.target)?.y || 0"
              :stroke="edge.kind === 'wikilink' ? 'currentColor' : 'currentColor'"
              :stroke-dasharray="edge.kind === 'tag' ? '3 3' : undefined"
              :stroke-width="edge.kind === 'wikilink' ? 1.5 : 1"
              :class="
                hoveredNodeId !== null && (edge.source === hoveredNodeId || edge.target === hoveredNodeId)
                  ? 'text-primary opacity-90'
                  : hoveredNodeId !== null
                    ? 'text-muted-foreground opacity-15'
                    : edge.kind === 'wikilink'
                      ? 'text-primary/50'
                      : 'text-muted-foreground/30'
              "
            />

            <!-- 节点 -->
            <g
              v-for="node in graphData.nodes"
              :key="node.id"
              :data-node-id="node.id"
              :transform="`translate(${node.x}, ${node.y})`"
              class="cursor-pointer transition-opacity duration-150"
              :style="{
                opacity: hoveredNodeId === null || neighborSet.has(node.id) ? 1 : 0.22,
              }"
              @mouseenter="hoveredNodeId = node.id"
              @mouseleave="hoveredNodeId = null"
              @click="handleClickNode(node.id)"
            >
              <circle
                :r="nodeRadius(node.degree)"
                :class="
                  hoveredNodeId === node.id
                    ? 'fill-primary stroke-background stroke-2'
                    : node.isEncrypted
                      ? 'fill-amber-500/80 stroke-background stroke-1'
                      : node.degree > 0
                        ? 'fill-primary/80 stroke-background stroke-1'
                        : 'fill-muted-foreground/55 stroke-background stroke-1'
                "
              />
              <text
                :y="nodeRadius(node.degree) + 12"
                text-anchor="middle"
                class="fill-foreground text-[10px] pointer-events-none"
                :class="hoveredNodeId === node.id ? 'font-semibold' : 'opacity-80'"
              >
                {{ node.title.length > 14 ? node.title.slice(0, 14) + '…' : node.title }}
              </text>
            </g>
          </g>
        </svg>

        <!-- 左下角图例 -->
        <div class="absolute bottom-2.5 left-3 flex items-center gap-3 text-[10px] text-muted-foreground bg-background/85 backdrop-blur px-2.5 py-1 rounded-md border border-border/60">
          <span class="inline-flex items-center gap-1"><span class="inline-block w-3 h-0.5 bg-primary/70" /> [[双链]]</span>
          <span class="inline-flex items-center gap-1"><span class="inline-block w-3 h-0.5 border-t border-dashed border-muted-foreground" /> 同标签</span>
          <span class="inline-flex items-center gap-1"><span class="inline-block size-2 rounded-full bg-amber-500/80" /> 加密笔记</span>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
