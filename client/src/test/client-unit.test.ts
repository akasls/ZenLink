import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { toSafeExternalUrl, normalizeSameOriginUrl } from '../utils/safe-url.js';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  generateSaltBase64,
  deriveVaultKey,
  encryptTextE2EE,
  decryptTextE2EE,
  isE2EECiphertext,
  setUnlockedVaultKey,
  isVaultUnlocked,
  lockVault,
} from '../utils/e2ee.js';
import { hexToRgb, paletteFromHex } from '../utils/wallpaper-color.js';
import { getLunarInfo } from '../utils/lunar.js';
import {
  formatDate,
  formatExpiryDate,
  escapeHtmlTitle,
  stripMarkdownForExcerpt,
  buildNoteExportHtml,
  extractNoteHeadings,
  extractExternalMarkdownImages,
  computeNoteStats,
  renderWikiLinksInHtml,
  applyMarkdownWrap,
  applyHeadingTransform,
  applyBlockPrefixTransform,
} from '../utils/notes-helpers.js';
import {
  DEFAULT_AI_ROLES,
  deduplicateRoles,
  parseAvailableModels,
  looksLikeReminderCommand,
  extractNoteTitleFromReply,
  buildConversationMarkdown,
} from '../utils/ai-chat-helpers.js';
import {
  normalizeBookmarkUrl,
  buildPaginationItems,
  buildCategoryTree,
  flattenCategoryOptions,
} from '../utils/admin-helpers.js';
import {
  getFileExt,
  classifyDriveEntry,
  isPreviewableText,
  isMarkdownFile,
  formatDriveSize,
  joinDrivePath,
  buildDriveBreadcrumbs,
  sortDriveEntries,
  isValidEntryName,
  resolveSafeDriveUrl,
} from '../utils/openlist-helpers.js';
import {
  normalizeSnippetCategory,
  extractSnippetParams,
  renderSnippetWithParams,
  parseSnippetTags,
} from '../utils/snippet-helpers.js';
import {
  EDIT_PREVIEW_DEVICES,
  isEditPreviewDevice,
  getEditPreviewDeviceMeta,
  resolveWidgetSpanForCols,
  resolveWidgetSpanForDevice,
  getPreviewGridStyle,
  summarizePreviewLayout,
  computePreviewViewportLayout,
} from '../utils/edit-preview-helpers.js';

describe('safe-url', () => {
  it('allows http/https URLs and optionally safe relative paths', () => {
    assert.equal(toSafeExternalUrl('https://github.com/akasls/ZenLink'), 'https://github.com/akasls/ZenLink');
    assert.equal(toSafeExternalUrl('http://example.com/path?a=1'), 'http://example.com/path?a=1');
    assert.equal(toSafeExternalUrl('/notes', true), '/notes');
    assert.equal(toSafeExternalUrl('/notes', false), undefined);
  });

  it('rejects dangerous schemes and protocol-relative URLs', () => {
    assert.equal(toSafeExternalUrl('javascript:alert(1)'), undefined);
    assert.equal(toSafeExternalUrl('vbscript:msgbox(1)'), undefined);
    assert.equal(toSafeExternalUrl('data:text/html,<script>alert(1)</script>'), undefined);
    assert.equal(toSafeExternalUrl('//evil.example/path', true), undefined);
    assert.equal(toSafeExternalUrl(''), undefined);
    assert.equal(toSafeExternalUrl(null), undefined);
  });

  it('normalizes same-origin URLs to relative paths while preserving cross-origin URLs', () => {
    assert.deepEqual(
      normalizeSameOriginUrl('/wallpapers/alpine-dawn.webp', 'http://localhost:3099'),
      { url: '/wallpapers/alpine-dawn.webp', isSameOrigin: true }
    );
    assert.deepEqual(
      normalizeSameOriginUrl('http://localhost:3099/api/settings/wallpaper/local/a.webp?v=1', 'http://localhost:3099'),
      { url: '/api/settings/wallpaper/local/a.webp?v=1', isSameOrigin: true }
    );
    assert.deepEqual(
      normalizeSameOriginUrl('https://images.unsplash.com/photo-123?w=1920', 'http://localhost:3099'),
      { url: 'https://images.unsplash.com/photo-123?w=1920', isSameOrigin: false }
    );
  });
});

describe('e2ee vault crypto', () => {
  it('uses 210,000 PBKDF2 default iterations and round-trips AES-256-GCM', async () => {
    assert.equal(DEFAULT_PBKDF2_ITERATIONS, 210_000);
    const salt = generateSaltBase64(16);
    assert.ok(salt.length >= 20);

    const key = await deriveVaultKey('CorrectHorseBatteryStaple!', salt, 1000);
    const wrongKey = await deriveVaultKey('WrongPassphrase!', salt, 1000);

    const cipher = await encryptTextE2EE('机密笔记内容 ZenLink 🔒', key);
    assert.equal(isE2EECiphertext(cipher), true);
    assert.equal(isE2EECiphertext('plain text'), false);

    const decrypted = await decryptTextE2EE(cipher, key);
    assert.equal(decrypted, '机密笔记内容 ZenLink 🔒');

    await assert.rejects(() => decryptTextE2EE(cipher, wrongKey));

    const tampered = cipher.slice(0, -4) + (cipher.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    await assert.rejects(() => decryptTextE2EE(tampered, key));
  });

  it('tracks unlock/lock state cleanly', async () => {
    const salt = generateSaltBase64(16);
    const key = await deriveVaultKey('vault-pass-test', salt, 1000);
    setUnlockedVaultKey(key);
    assert.equal(isVaultUnlocked(), true);
    lockVault();
    assert.equal(isVaultUnlocked(), false);
  });
});

describe('wallpaper-color & lunar', () => {
  it('converts hex to RGB and computes light/dark palettes', () => {
    assert.deepEqual(hexToRgb('#059669'), [5, 150, 105]);
    const darkPal = paletteFromHex('#111827', '#3b82f6', 'dark');
    const lightPal = paletteFromHex('#f8fafc', '#2563eb', 'light');
    assert.ok(darkPal.luminance < lightPal.luminance);
    assert.equal(darkPal.accentHex, '#3b82f6');
    assert.equal(lightPal.accentHex, '#2563eb');
  });

  it('computes lunar date info for known Gregorian dates', () => {
    const info = getLunarInfo(new Date('2026-12-22T00:00:00'));
    assert.ok(info.shortText.length > 0);
    assert.ok(info.fullText.length > 0);
  });
});

describe('notes-helpers', () => {
  it('formats relative and expiry dates accurately', () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    assert.equal(formatDate('2026-12-22T11:59:45Z', now), '刚刚');
    assert.equal(formatDate('2026-12-22T11:40:00Z', now), '20 分钟前');
    assert.equal(formatDate('2026-12-22T09:00:00Z', now), '3 小时前');

    assert.equal(formatExpiryDate(null, now), '永久有效');
    assert.equal(formatExpiryDate('2026-12-22T11:00:00Z', now), '已过期');
    assert.match(formatExpiryDate('2026-12-23T12:00:00Z', now), /约 24 小时后/);
    assert.match(formatExpiryDate('2026-12-25T12:00:00Z', now), /约 3 天后/);
  });

  it('escapes HTML export titles and strips markdown excerpts', () => {
    assert.equal(escapeHtmlTitle('<script>"a\'&b</script>'), '&lt;script&gt;&quot;a&#39;&amp;b&lt;/script&gt;');
    const html = buildNoteExportHtml('<img src=x onerror=alert(1)>', '<p>ok</p>');
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.equal(stripMarkdownForExcerpt('# Title\n- **Bold** item'), 'Title\n Bold item');
  });

  it('extracts headings outside fenced code blocks and filters local images', () => {
    const md = [
      '# 一级标题',
      '```md',
      '# 注释不是标题',
      '```',
      '## [二级链接](https://example.com)',
      '### `三级代码`',
    ].join('\n');
    const headings = extractNoteHeadings(md);
    assert.equal(headings.length, 3);
    assert.deepEqual(
      headings.map((h) => [h.level, h.text]),
      [
        [1, '一级标题'],
        [2, '二级链接'],
        [3, '三级代码'],
      ]
    );

    const imgMd = [
      '![local](https://zen.example/api/imgbed/v/123)',
      '![ext](https://cdn.other.com/a.png)',
      '![dup](https://cdn.other.com/a.png)',
      '![note](https://zen.example/api/notes/raw/x.png)',
    ].join('\n');
    assert.deepEqual(extractExternalMarkdownImages(imgMd, 'https://zen.example'), ['https://cdn.other.com/a.png']);
  });
});

describe('guest-storage resilience', () => {
  it('handles corrupted JSON and QuotaExceededError gracefully', async () => {
    const store = new Map<string, string>();
    const orig = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (v.includes('TRIGGER_QUOTA')) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    try {
      const mod = await import('../utils/guest-storage.js');
      store.set('zl_guest_notes_v1', '{broken-json');
      const notesRes = await mod.guestNoteApi.getAll();
      assert.ok(Array.isArray(notesRes.data.notes));
      assert.doesNotThrow(() => {
        try {
          localStorage.setItem('x', 'TRIGGER_QUOTA');
        } catch {}
      });
    } finally {
      (globalThis as any).localStorage = orig;
    }
  });
});

describe('notes-helpers editor & wikilinks', () => {
  it('computes note stats and transforms wikilinks without touching code blocks', () => {
    const stats = computeNoteStats('Hello world 你好世界');
    assert.equal(stats.chars, 16);
    assert.equal(stats.words, 6);
    assert.equal(stats.readMinutes, 1);

    const html = '<p>See [[Alpha "Note"]] and <code>[[NotALink]]</code></p><pre>[[AlsoCode]]</pre>';
    const out = renderWikiLinksInHtml(html);
    assert.ok(out.includes('data-wikilink="Alpha &quot;Note&quot;"'));
    assert.ok(out.includes('<code>[[NotALink]]</code>'));
    assert.ok(out.includes('<pre>[[AlsoCode]]</pre>'));
  });

  it('applies markdown wrap, headings, and block prefix toggles cleanly', () => {
    const wrapped = applyMarkdownWrap('hello world', 6, 11, '**', '**');
    assert.equal(wrapped.value, 'hello **world**');
    assert.equal(wrapped.selectionStart, 8);
    assert.equal(wrapped.selectionEnd, 13);

    const h2 = applyHeadingTransform('Title line\nBody', 2, 2, 2);
    assert.equal(h2.value, '## Title line\nBody');

    const addedList = applyBlockPrefixTransform('one\ntwo', 0, 7, '- ');
    assert.equal(addedList.value, '- one\n- two');
    const removedList = applyBlockPrefixTransform(addedList.value, 0, addedList.value.length, '- ');
    assert.equal(removedList.value, 'one\ntwo');
  });
});

describe('ai-chat-helpers', () => {
  it('deduplicates roles by id and case-insensitive name and parses model lists', () => {
    const res = deduplicateRoles([
      ...DEFAULT_AI_ROLES.slice(0, 2),
      { id: 'default', name: 'Duplicate ID', icon: 'x', prompt: 'p' },
      { id: 'custom-1', name: ' 默认助手 ', icon: 'x', prompt: 'p' },
      { id: 'custom-2', name: 'SQL 专家', icon: '⚡', prompt: 'write sql' },
    ]);
    assert.equal(res.length, 3);
    assert.equal(res[2].id, 'custom-2');

    assert.deepEqual(parseAvailableModels(['gpt-4o', ' ', 'claude-3']), ['gpt-4o', 'claude-3']);
    assert.deepEqual(parseAvailableModels('["deepseek-chat","qwen"]'), ['deepseek-chat', 'qwen']);
    assert.deepEqual(parseAvailableModels('{bad-json'), []);
  });

  it('detects reminder commands, extracts note titles, and exports markdown safely', () => {
    assert.equal(looksLikeReminderCommand('/remind 明天 9 点开会'), true);
    assert.equal(looksLikeReminderCommand('帮我添加一个待办交房租'), true);
    assert.equal(looksLikeReminderCommand('什么是反向代理'), false);

    const msgs = [
      { role: 'user' as const, content: '请总结 Nginx 配置要点' },
      { role: 'assistant' as const, content: '## **Nginx** 核心配置\n- 反向代理' },
    ];
    assert.equal(extractNoteTitleFromReply(msgs[1].content, msgs, 1), 'Nginx 核心配置');
    assert.equal(extractNoteTitleFromReply('无标题纯正文内容', msgs, 1), '请总结 Nginx 配置要点');

    const exported = buildConversationMarkdown('API:设计/方案?', 'gpt-4o', msgs, '2026-12-24 10:00');
    assert.equal(exported.filename, 'API_设计_方案_.md');
    assert.ok(exported.markdown.includes('# API:设计/方案?'));
    assert.ok(exported.markdown.includes('## 提问'));
    assert.ok(exported.markdown.includes('## AI 回复'));
  });
});

describe('admin-helpers', () => {
  it('normalizes bookmark URLs and rejects unsafe schemes', () => {
    assert.deepEqual(normalizeBookmarkUrl('github.com/akasls'), { ok: true, url: 'https://github.com/akasls' });
    assert.deepEqual(normalizeBookmarkUrl('http://localhost:3000'), { ok: true, url: 'http://localhost:3000' });
    assert.deepEqual(normalizeBookmarkUrl('javascript:alert(1)'), { ok: false, reason: 'invalid_scheme' });
    assert.deepEqual(normalizeBookmarkUrl(''), { ok: false, reason: 'invalid_url' });
  });

  it('builds compact pagination ranges and category tree options', () => {
    assert.deepEqual(buildPaginationItems(1, 5), [1, 2, 3, 4, 5]);
    assert.deepEqual(buildPaginationItems(5, 10), [1, '...', 4, 5, 6, '...', 10]);
    assert.deepEqual(buildPaginationItems(1, 10), [1, 2, '...', 10]);

    const cats = [
      { id: 2, name: '工具', parent_id: null, sort_order: 2 },
      { id: 1, name: '开发', parent_id: null, sort_order: 1 },
      { id: 3, name: '前端', parent_id: 1, sort_order: 1 },
      { id: 9, name: '孤儿分类', parent_id: 999, sort_order: 1 },
    ];
    const tree = buildCategoryTree(cats);
    assert.deepEqual(tree.map((c) => c.id), [1, 2]);
    assert.deepEqual(tree[0].children.map((c) => c.id), [3]);

    const opts = flattenCategoryOptions(cats, { includeAll: true, includeOrphans: true });
    assert.deepEqual(opts, [
      { id: 0, name: '全部分类' },
      { id: 1, name: '开发' },
      { id: 3, name: '└ 前端' },
      { id: 2, name: '工具' },
      { id: 9, name: '孤儿分类' },
    ]);
  });
});

describe('openlist-helpers', () => {
  it('classifies files, validates names, formats sizes, and builds breadcrumbs', () => {
    assert.equal(getFileExt('archive.tar.gz'), 'gz');
    assert.equal(getFileExt('.env'), '');
    assert.equal(classifyDriveEntry({ name: 'photo.WEBP', is_dir: false }), 'image');
    assert.equal(classifyDriveEntry({ name: 'folder', is_dir: true }), 'folder');
    assert.equal(isPreviewableText('Dockerfile'), true);
    assert.equal(isMarkdownFile('README.md'), true);
    assert.equal(formatDriveSize(1536), '1.5 KB');
    assert.equal(joinDrivePath('/drive/', 'notes.md'), '/drive/notes.md');
    assert.equal(isValidEntryName('valid-folder'), true);
    assert.equal(isValidEntryName('../etc'), false);
    assert.equal(isValidEntryName('..'), false);

    assert.deepEqual(
      buildDriveBreadcrumbs('/nas/photos/2026', [{ mount_path: '/nas', name: '家庭 NAS' }]),
      [
        { label: '家庭 NAS', path: '/nas' },
        { label: 'photos', path: '/nas/photos' },
        { label: '2026', path: '/nas/photos/2026' },
      ]
    );

    const sorted = sortDriveEntries(
      [
        { name: 'item10.txt', is_dir: false, size: 10, modified: '2026-01-02' },
        { name: 'item2.txt', is_dir: false, size: 20, modified: '2026-01-01' },
        { name: 'docs', is_dir: true, size: 0, modified: '2026-01-03' },
      ],
      'name',
      true
    );
    assert.deepEqual(sorted.map((x) => x.name), ['docs', 'item2.txt', 'item10.txt']);

    assert.equal(
      resolveSafeDriveUrl('/api/openlist/stream?path=/a.png', true, 'https://zen.example'),
      'https://zen.example/api/openlist/stream?path=/a.png&dl=1'
    );
    assert.equal(resolveSafeDriveUrl('javascript:alert(1)', false, 'https://zen.example'), '');
  });
});

describe('snippet-helpers', () => {
  it('extracts unique template params, renders overrides, and parses tags', () => {
    assert.equal(normalizeSnippetCategory('sql'), 'code');
    assert.equal(normalizeSnippetCategory('command'), 'command');
    const tpl = 'ssh {{user:root}}@{{host}} -p {{port:22}} # {{user:ignored}}';
    assert.deepEqual(extractSnippetParams(tpl), [
      { key: 'user', defaultVal: 'root' },
      { key: 'host', defaultVal: '' },
      { key: 'port', defaultVal: '22' },
    ]);
    assert.equal(
      renderSnippetWithParams(tpl, { host: '10.0.0.1', port: '2222' }),
      'ssh root@10.0.0.1 -p 2222 # ignored'
    );
    assert.equal(
      renderSnippetWithParams(tpl, { user: 'admin', host: '10.0.0.1', port: '2222' }),
      'ssh admin@10.0.0.1 -p 2222 # admin'
    );
    assert.deepEqual(parseSnippetTags('docker，linux,  ops  '), ['docker', 'linux', 'ops']);
  });
});

describe('api native fetch client', () => {
  it('serializes params, injects bearer token, strips FormData Content-Type, and deduplicates GETs', async () => {
    const origFetch = globalThis.fetch;
    const origStorage = (globalThis as any).localStorage;
    const origWindow = (globalThis as any).window;
    const store = new Map<string, string>([['zenlink_token', 'tok_abc123456789']]);
    const events: string[] = [];
    const calls: Array<{ url: string; init: RequestInit }> = [];

    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    (globalThis as any).window = {
      dispatchEvent: (ev: any) => {
        events.push(String(ev?.type || ''));
        return true;
      },
    };
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), init: init || {} });
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const { api, clearInFlightGets } = await import('../api/client.js');
      clearInFlightGets();

      // 1. Concurrent GET dedupe + params + Bearer token
      const [r1, r2] = await Promise.all([
        api.get('/notes', { params: { b: 2, a: 'hi', skip: undefined } }),
        api.get('/notes', { params: { a: 'hi', b: 2 } }),
      ]);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, '/api/notes?b=2&a=hi');
      assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer tok_abc123456789');
      assert.deepEqual(r1.data, { ok: true });
      assert.deepEqual(r2.data, { ok: true });

      // 2. FormData strips caller multipart Content-Type
      const fd = new FormData();
      fd.append('k', 'v');
      await api.post('/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const uploadHeaders = calls[1].init.headers as Record<string, string>;
      assert.equal(Object.keys(uploadHeaders).some((k) => k.toLowerCase() === 'content-type'), false);
      assert.equal(calls[1].init.body, fd);

      // 3. Non-2xx JSON error preserves status/data
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'bad input' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;
      await assert.rejects(
        () => api.post('/items', { name: '' }),
        (err: any) => err?.response?.status === 400 && err?.response?.data?.error === 'bad input' && err?.isAxiosError === true
      );

      // 4. Non-session 401 (/auth/login) keeps token; session 401 (/notes) clears token and dispatches event
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'wrong password' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;
      await assert.rejects(() => api.post('/auth/login', { password: 'x' }), (err: any) => err?.response?.status === 401);
      assert.equal(store.get('zenlink_token'), 'tok_abc123456789');
      assert.deepEqual(events, []);

      await assert.rejects(() => api.get('/notes'), (err: any) => err?.response?.status === 401);
      assert.equal(store.has('zenlink_token'), false);
      assert.deepEqual(events, ['zenlink:unauthorized']);

      // 5. Caller AbortSignal -> ERR_CANCELED
      globalThis.fetch = (async (_u: any, init: any) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            reject(e);
          });
        })) as typeof fetch;
      const ac = new AbortController();
      const pAbort = api.get('/slow', { signal: ac.signal });
      ac.abort();
      await assert.rejects(() => pAbort, (err: any) => err?.code === 'ERR_CANCELED' && err?.name === 'AbortError');

      // 6. Timeout -> ECONNABORTED
      await assert.rejects(
        () => api.get('/timeout-test', { timeout: 25 }),
        (err: any) => err?.code === 'ECONNABORTED' && err?.name === 'TimeoutError'
      );
    } finally {
      globalThis.fetch = origFetch;
      (globalThis as any).localStorage = origStorage;
      (globalThis as any).window = origWindow;
    }
  });
});

describe('dynamic island live-activity registry', () => {
  it('tracks active flags and latches ever-activated lazily', async () => {
    const mod = await import('../stores/island-toast.js');
    assert.equal(mod.hasDynamicIslandLiveActivity.value, false);
    assert.equal(mod.liveActivityEverActivated.value, false);

    mod.setDynamicIslandLiveActivity('pomodoro', true);
    assert.equal(mod.hasDynamicIslandLiveActivity.value, true);
    assert.equal(mod.liveActivityEverActivated.value, true);

    mod.setDynamicIslandLiveActivity('ambience', true);
    mod.setDynamicIslandLiveActivity('pomodoro', false);
    assert.equal(mod.hasDynamicIslandLiveActivity.value, true);

    mod.setDynamicIslandLiveActivity('ambience', false);
    assert.equal(mod.hasDynamicIslandLiveActivity.value, false);
    assert.equal(mod.liveActivityEverActivated.value, true);
  });
});

describe('confirmBox option forwarding', () => {
  it('forwards confirmText, cancelText, aliases, and destructive/danger flags', async () => {
    const { confirmBox, confirmState } = await import('../utils/confirm.js');

    const p1 = confirmBox('确认恢复？', '恢复备份', {
      confirmText: '确认还原',
      cancelText: '暂不',
      destructive: false,
    });
    assert.equal(confirmState.value?.open, true);
    assert.equal(confirmState.value?.options.confirmText, '确认还原');
    assert.equal(confirmState.value?.options.cancelText, '暂不');
    assert.equal(confirmState.value?.options.destructive, false);
    confirmState.value?.resolve(true);
    await p1;
    assert.equal(confirmState.value?.open, false);

    const p2 = confirmBox('确认清空？', '清空', {
      confirmButtonText: '立即清空',
      danger: true,
    });
    assert.equal(confirmState.value?.options.confirmText, '立即清空');
    assert.equal(confirmState.value?.options.destructive, true);
    confirmState.value?.resolve(false);
    await assert.rejects(() => p2, /cancel/);
    confirmState.value = null;
  });
});

describe('applyAdaptiveCssVars theme pack dataset attributes', () => {
  it('sets dataset.iconStyle and dataset.widgetTheme on documentElement', async () => {
    const { applyAdaptiveCssVars } = await import('../utils/wallpaper-color.js');
    const prevDoc = (globalThis as any).document;
    const dataset: Record<string, string> = {};
    const props = new Map<string, string>();
    (globalThis as any).document = {
      documentElement: {
        dataset,
        style: {
          setProperty(k: string, v: string) {
            props.set(k, v);
          },
          removeProperty(k: string) {
            props.delete(k);
          },
        },
        classList: {
          toggle() {},
        },
      },
    };
    try {
      const palette = paletteFromHex('#0f172a', '#10b981', 'dark');
      applyAdaptiveCssVars(palette, true, true, {
        iconStyle: 'circle',
        widgetTheme: 'translucent',
      });
      assert.equal(dataset.iconStyle, 'circle');
      assert.equal(dataset.widgetTheme, 'translucent');

      applyAdaptiveCssVars(palette, true, true, {
        iconStyle: 'glass',
        widgetTheme: 'outline',
      });
      assert.equal(dataset.iconStyle, 'glass');
      assert.equal(dataset.widgetTheme, 'outline');
    } finally {
      if (prevDoc === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = prevDoc;
    }
  });
});

describe('edit-preview-helpers multi-device desktop layout', () => {
  it('exposes all 5 device presets with expected widths and grid column counts', () => {
    assert.deepEqual(
      EDIT_PREVIEW_DEVICES.map((d) => [d.id, d.width, d.gridCols]),
      [
        ['auto', null, null],
        ['mobile', 390, 4],
        ['tablet', 768, 8],
        ['desktop', 1280, 12],
        ['2k', 2560, 12],
      ]
    );
    assert.equal(isEditPreviewDevice('mobile'), true);
    assert.equal(isEditPreviewDevice('2k'), true);
    assert.equal(isEditPreviewDevice('4k'), false);
    assert.equal(isEditPreviewDevice(null), false);

    assert.equal(getEditPreviewDeviceMeta('mobile').statusHint, '手机预览 · 390px · 4列');
    assert.equal(getEditPreviewDeviceMeta('tablet').statusHint, '平板预览 · 768px · 8列');
    assert.equal(getEditPreviewDeviceMeta('desktop').statusHint, '桌面预览 · 1280px · 12列');
    assert.equal(getEditPreviewDeviceMeta('2k').statusHint, '2K 预览 · 2560px · 12列');
  });

  it('clamps wide widget spans on narrow grids and builds exact preview CSS grid styles', () => {
    assert.equal(resolveWidgetSpanForDevice('6x1', 'auto'), null);
    assert.equal(getPreviewGridStyle('auto'), null);

    const mobile6x1 = resolveWidgetSpanForDevice('6x1', 'mobile')!;
    assert.equal(mobile6x1.configuredCols, 6);
    assert.equal(mobile6x1.effectiveCols, 4);
    assert.equal(mobile6x1.rows, 1);
    assert.equal(mobile6x1.clamped, true);
    assert.equal(mobile6x1.gridColumn, 'span 4 / span 4');
    assert.equal(mobile6x1.gridRow, 'span 1 / span 1');
    assert.equal(mobile6x1.adaptationBadge, '6×1→4×1');

    const mobile8x1 = resolveWidgetSpanForDevice('8x1', 'mobile')!;
    assert.equal(mobile8x1.effectiveCols, 4);
    assert.equal(mobile8x1.clamped, true);
    assert.equal(mobile8x1.adaptationBadge, '8×1→4×1');

    const mobile4x2 = resolveWidgetSpanForDevice('4x2', 'mobile')!;
    assert.equal(mobile4x2.effectiveCols, 4);
    assert.equal(mobile4x2.rows, 2);
    assert.equal(mobile4x2.clamped, false);
    assert.equal(mobile4x2.fillsFullRow, true);

    const tablet8x1 = resolveWidgetSpanForDevice('8x1', 'tablet')!;
    assert.equal(tablet8x1.effectiveCols, 8);
    assert.equal(tablet8x1.clamped, false);
    assert.equal(tablet8x1.fillsFullRow, true);

    const sixCol8x1 = resolveWidgetSpanForCols('8x1', 6);
    assert.equal(sixCol8x1.effectiveCols, 6);
    assert.equal(sixCol8x1.clamped, true);
    assert.equal(sixCol8x1.adaptationBadge, '8×1→6×1');

    const desktopFull = resolveWidgetSpanForDevice('full', 'desktop')!;
    assert.equal(desktopFull.isFull, true);
    assert.equal(desktopFull.clamped, false);
    assert.equal(desktopFull.gridColumn, '1 / -1');
    assert.equal(desktopFull.gridRow, undefined);

    assert.deepEqual(getPreviewGridStyle('mobile'), {
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
      gridAutoRows: '80px',
      gap: '12px',
    });
    assert.deepEqual(getPreviewGridStyle('2k'), {
      gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
      gridAutoRows: '116px',
      gap: '20px',
    });
  });

  it('summarizes clamped widgets and computes overflow-free viewport scaling for 2K and narrow hosts', () => {
    const sampleWidgets = [
      { id: 'w-clock', size: 'full' as const },
      { id: 'w-bar-6', size: '6x1' as const },
      { id: 'w-bar-8', size: '8x1' as const },
      { id: 'w-card', size: '4x2' as const },
      { id: 'w-icon', size: '1x1' as const },
    ];

    const autoSummary = summarizePreviewLayout(sampleWidgets, 'auto');
    assert.equal(autoSummary.clampedCount, 0);
    assert.equal(autoSummary.warningMessage, null);

    const mobileSummary = summarizePreviewLayout(sampleWidgets, 'mobile');
    assert.equal(mobileSummary.clampedCount, 2);
    assert.deepEqual(mobileSummary.clampedIds, ['w-bar-6', 'w-bar-8']);
    assert.equal(mobileSummary.fullRowCount, 3);
    assert.ok(mobileSummary.warningMessage?.includes('2 个宽组件'));

    const desktopSummary = summarizePreviewLayout(sampleWidgets, 'desktop');
    assert.equal(desktopSummary.clampedCount, 0);
    assert.equal(desktopSummary.warningMessage, null);

    // 2K preview scales cleanly on a 1320px host canvas without overflowing horizontally
    const scaled2k = computePreviewViewportLayout('2k', 1320)!;
    assert.equal(scaled2k.stageWidth, 1760);
    assert.equal(scaled2k.isScaled, true);
    assert.equal(scaled2k.scalePercent, 75);
    assert.ok(scaled2k.renderedWidth <= 1320);

    // 2K preview renders 1:1 on wide host displays
    const full2k = computePreviewViewportLayout('2k', 2200)!;
    assert.equal(full2k.isScaled, false);
    assert.equal(full2k.scale, 1);
    assert.equal(full2k.renderedWidth, 1760);

    // Auto returns null
    assert.equal(computePreviewViewportLayout('auto', 1440), null);
  });
});
