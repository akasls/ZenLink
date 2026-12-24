export interface RolePreset {
  id: string;
  name: string;
  icon: string;
  prompt: string;
  isCustom?: boolean;
}

export interface ChatMessageLike {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export const DEFAULT_AI_ROLES: RolePreset[] = [
  { id: 'default', name: '默认助手', icon: '🤖', prompt: '你是一个知识渊博、高效简洁的智能全能助理。逻辑清晰、答复专业。' },
  { id: 'coder', name: '代码专家', icon: '💻', prompt: '你是一个资深全栈工程师与架构师。擅长编写优雅健壮的代码、解答技术难题、重构代码并给出清晰的实现与解释。' },
  { id: 'writer', name: '文案大师', icon: '✍️', prompt: '你是一位精通文字排版与修辞的资深文案作家。擅长润色文章、创作引人入胜的标题、撰写结构清晰的文案。' },
  { id: 'translator', name: '专业翻译', icon: '🌐', prompt: '你是一个精通多语言的专业翻译官。翻译地道自然，符合目标语言文化习惯，精准保留专业术语。' },
  { id: 'analyst', name: '深度推理', icon: '🧠', prompt: '你是一个严谨的逻辑分析专家。请分步推理、条理分明地拆解问题，深入剖析核心逻辑并给出结构化结论。' },
];

export function deduplicateRoles(list: RolePreset[]): RolePreset[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const res: RolePreset[] = [];
  for (const r of list) {
    if (!r || !r.id || !r.name) continue;
    const nameKey = r.name.trim().toLowerCase();
    if (!nameKey || seenIds.has(r.id) || seenNames.has(nameKey)) continue;
    seenIds.add(r.id);
    seenNames.add(nameKey);
    res.push(r);
  }
  return res;
}

export function parseAvailableModels(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((m) => String(m || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((m) => String(m || '').trim()).filter(Boolean);
      }
    } catch {}
  }
  return [];
}

const REMINDER_COMMAND_RE =
  /^(?:\/(?:todo|remind|reminder|sub)\s+|(?:请|帮我|给我|麻烦)?(?:设置|添加|新建|创建|记一下|记个|定个|定一个|加个|加一个)(?:[^？?\n]{0,80}?(?:待办|提醒|日程|任务|订阅|续费提醒|续费))|(?:请|帮我)?提醒我|(?:待办|提醒|续费提醒|订阅提醒)[:：\s])/i;

export function looksLikeReminderCommand(text: string): boolean {
  return REMINDER_COMMAND_RE.test((text || '').trim());
}

export function extractNoteTitleFromReply(
  replyText: string,
  messages: ChatMessageLike[],
  index: number,
  fallbackDateLabel?: string
): string {
  const headingMatch = (replyText || '').match(/^#{1,3}\s+(.{2,60})/m);
  if (headingMatch && headingMatch[1]) {
    return headingMatch[1].replace(/[*`[\]]/g, '').trim().slice(0, 60);
  }
  for (let i = Math.min(index - 1, messages.length - 1); i >= 0; i--) {
    if (messages[i]?.role === 'user' && messages[i].content.trim()) {
      return messages[i].content.trim().replace(/\s+/g, ' ').slice(0, 50);
    }
  }
  const dateStr = fallbackDateLabel || new Date().toLocaleDateString('zh-CN');
  return `AI 归档笔记 ${dateStr}`;
}

export function buildConversationMarkdown(
  title: string,
  model: string,
  messages: ChatMessageLike[],
  exportedAtLabel?: string
): { filename: string; markdown: string } {
  const convTitle = (title || 'AI 对话记录').trim();
  const lines: string[] = [
    `# ${convTitle}`,
    '',
    `> 导出时间：${exportedAtLabel || new Date().toLocaleString('zh-CN')} · 模型：${model || '默认'}`,
    '',
  ];
  for (const m of messages) {
    if (!m.content?.trim()) continue;
    const roleLabel = m.role === 'user' ? '## 提问' : '## AI 回复';
    lines.push(roleLabel, '', m.content.trim(), '');
  }
  const safeFile = convTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'ai-chat';
  return {
    filename: `${safeFile}.md`,
    markdown: lines.join('\n'),
  };
}
