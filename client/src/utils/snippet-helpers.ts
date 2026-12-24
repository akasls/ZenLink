export interface ParsedSnippetParam {
  key: string;
  defaultVal: string;
}

export type DisplaySnippetCategory = 'command' | 'code' | 'prompt';

const SNIPPET_PARAM_PATTERN = '\\{\\{\\s*([a-zA-Z0-9_\\u4e00-\\u9fa5.-]+)(?::([^}]*))?\\s*\\}\\}';

export function normalizeSnippetCategory(cat: string): DisplaySnippetCategory {
  if (cat === 'command' || cat === 'prompt') return cat;
  return 'code';
}

export function extractSnippetParams(content: string): ParsedSnippetParam[] {
  if (!content) return [];
  const re = new RegExp(SNIPPET_PARAM_PATTERN, 'g');
  const seen = new Set<string>();
  const out: ParsedSnippetParam[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const key = m[1];
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ key, defaultVal: (m[2] ?? '').trim() });
    }
  }
  return out;
}

export function renderSnippetWithParams(content: string, vals: Record<string, string>): string {
  if (!content) return '';
  const re = new RegExp(SNIPPET_PARAM_PATTERN, 'g');
  return content.replace(re, (_all, key: string, defVal?: string) => {
    const v = vals[key];
    if (v !== undefined && v !== '') return v;
    return (defVal ?? '').trim() || `{{${key}}}`;
  });
}

export function parseSnippetTags(tagsText: string, maxTags = 20): string[] {
  if (!tagsText) return [];
  return tagsText
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, maxTags);
}
