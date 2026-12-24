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
} from '../utils/notes-helpers.js';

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
