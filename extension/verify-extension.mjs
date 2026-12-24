#!/usr/bin/env node
/**
 * ZenLink MV3 浏览器扩展零依赖静态与作用域校验脚本
 * 检查项：
 * 1. 所有扩展 JS 文件语法合法（vm.Script 编译校验）
 * 2. popup.html 载入的全部脚本在合并全局作用域下无重复顶层声明（let/const/class/function 冲突）
 * 3. popup.html 无内联 <script> 与内联事件处理器（on* 属性），满足 MV3 CSP
 * 4. manifest.json MV3 最小权限不变量（无 <all_urls> / 泛匹配 host_permissions、无静态 content_scripts、icons/script 路径存在）
 * 5. 扩展目录内无残留 sidepanel.html 引用
 * 6. content.js 具备严格幂等防重注入守卫 window.__zenlinkContentLoaded，且所有关键函数跨模块存在
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const extDir = path.dirname(__filename);

const errors = [];
const checks = [];

function pass(name) {
  checks.push({ ok: true, name });
  console.log(`  [PASS] ${name}`);
}

function fail(name, detail) {
  checks.push({ ok: false, name, detail });
  errors.push(`${name}: ${detail}`);
  console.error(`  [FAIL] ${name} -> ${detail}`);
}

function readUtf8(relPath) {
  return fs.readFileSync(path.join(extDir, relPath), 'utf8');
}

function listJsFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...listJsFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(rel);
    }
  }
  return out.sort();
}

console.log('=== ZenLink Extension MV3 Verification ===');

// 1. manifest.json 校验与最小权限不变量
let manifest = null;
try {
  manifest = JSON.parse(readUtf8('manifest.json'));
  if (manifest.manifest_version !== 3) {
    fail('manifest_version', `Expected 3, got ${manifest.manifest_version}`);
  } else {
    pass('manifest.json valid JSON & manifest_version === 3');
  }

  if (!manifest.version || !/^\d+\.\d+\.\d+/.test(String(manifest.version))) {
    fail('manifest.version', `Invalid semver version: ${manifest.version}`);
  } else {
    pass(`manifest.version valid (${manifest.version})`);
  }

  // 检查禁止的泛域名 host_permissions
  const hostPerms = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
  const forbiddenBroad = hostPerms.filter((p) =>
    /^(\*|<all_urls>|https?:\/\/\*\/\*|https?:\/\/\*\.\*)/i.test(String(p).trim())
  );
  if (forbiddenBroad.length > 0) {
    fail('MV3 least-privilege host_permissions', `Forbidden broad host_permissions: ${forbiddenBroad.join(', ')}`);
  } else {
    pass(`host_permissions least-privilege (${hostPerms.length} explicit origins)`);
  }

  // 检查 optional_host_permissions 存在 http/https 可选授权
  const optHostPerms = Array.isArray(manifest.optional_host_permissions) ? manifest.optional_host_permissions : [];
  if (!optHostPerms.includes('http://*/*') || !optHostPerms.includes('https://*/*')) {
    fail('optional_host_permissions', 'Expected http://*/* and https://*/* in optional_host_permissions');
  } else {
    pass('optional_host_permissions covers http://*/* and https://*/*');
  }

  // 检查无静态全局 content_scripts（应通过 chrome.scripting 按需注入/注册）
  if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0) {
    fail('MV3 on-demand content_scripts', 'manifest.json must not declare static content_scripts');
  } else {
    pass('no static content_scripts in manifest.json (on-demand scripting only)');
  }

  // 检查声明的入口文件与图标均真实存在
  const referencedFiles = [
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {}),
  ]
    .filter(Boolean)
    .map((p) => String(p).split('?')[0]);

  if (manifest.side_panel?.default_path) {
    referencedFiles.push(String(manifest.side_panel.default_path).split('?')[0]);
  }

  const missingManifestFiles = [...new Set(referencedFiles)].filter(
    (rel) => !fs.existsSync(path.join(extDir, rel))
  );
  if (missingManifestFiles.length > 0) {
    fail('manifest referenced assets', `Missing files: ${missingManifestFiles.join(', ')}`);
  } else {
    pass('all manifest-referenced HTML/JS/icon files exist');
  }

  if (manifest.side_panel?.default_path && manifest.side_panel.default_path.includes('sidepanel.html')) {
    fail('side_panel.default_path', `Stale sidepanel.html reference: ${manifest.side_panel.default_path}`);
  } else {
    pass(`side_panel.default_path uses unified popup.html (${manifest.side_panel?.default_path || 'none'})`);
  }
} catch (err) {
  fail('manifest.json parse', err.message);
}

// 2. 独立 JS 文件语法校验（vm.Script）
const jsFiles = listJsFiles(extDir);
if (jsFiles.length === 0) {
  fail('extension JS discovery', 'No .js files found');
} else {
  let syntaxOk = true;
  for (const rel of jsFiles) {
    try {
      const code = readUtf8(rel);
      new vm.Script(code, { filename: `extension/${rel}` });
    } catch (err) {
      syntaxOk = false;
      fail(`JS syntax (${rel})`, err.message);
    }
  }
  if (syntaxOk) {
    pass(`all ${jsFiles.length} extension JS files compile cleanly (${jsFiles.join(', ')})`);
  }
}

// 3. popup.html CSP 校验 + 脚本列表提取 + 合并作用域重声明校验
let popupScriptSrcs = [];
try {
  const html = readUtf8('popup.html');

  // 无内联 <script>
  const inlineScriptMatches = html.match(/<script(?![^>]*\bsrc=)[^>]*>/gi);
  if (inlineScriptMatches && inlineScriptMatches.length > 0) {
    fail('popup.html MV3 CSP inline <script>', `Found ${inlineScriptMatches.length} inline <script> tag(s)`);
  } else {
    pass('popup.html has zero inline <script> tags');
  }

  // 无内联事件属性 onclick/onerror/onload 等
  const inlineHandlerMatches = html.match(/\son[a-z]+\s*=\s*["']/gi);
  if (inlineHandlerMatches && inlineHandlerMatches.length > 0) {
    fail('popup.html MV3 CSP inline handlers', `Found inline event handlers: ${inlineHandlerMatches.join(', ')}`);
  } else {
    pass('popup.html has zero inline event handler attributes');
  }

  // 提取所有外部 script src
  const srcRegex = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = srcRegex.exec(html)) !== null) {
    popupScriptSrcs.push(m[1]);
  }
  const missingPopupScripts = popupScriptSrcs.filter((src) => !fs.existsSync(path.join(extDir, src)));
  if (missingPopupScripts.length > 0) {
    fail('popup.html script references', `Missing scripts: ${missingPopupScripts.join(', ')}`);
  } else if (popupScriptSrcs.length === 0) {
    fail('popup.html script references', 'No <script src="..."> found');
  } else {
    pass(`popup.html script references exist (${popupScriptSrcs.join(', ')})`);
  }

  // 合并 popup/*.js 脚本在同一个全局作用域下编译，捕获重复 const/let/class 顶层声明
  const popupModuleScripts = popupScriptSrcs.filter((s) => s.startsWith('popup/'));
  if (popupModuleScripts.length > 0) {
    const combinedSource = popupModuleScripts
      .map((s) => `\n// === ${s} ===\n${readUtf8(s)}\n`)
      .join('\n');
    try {
      new vm.Script(combinedSource, { filename: 'extension/popup/combined-scope-check.js' });
      pass(`popup/*.js combined global scope has zero duplicate declarations (${popupModuleScripts.join(' + ')})`);
    } catch (err) {
      fail('popup/*.js combined scope check', err.message);
    }

    // 检查关键跨模块函数确实在合并源码中定义
    const requiredSymbols = [
      'isEmoji',
      'escapeHtml',
      'isSafeHttpUrl',
      'toSafeHttpUrl',
      'checkServerOriginPermission',
      'requestRestoreServerPermission',
      'abortActiveAiStreams',
      'revokeClipboardBlobUrls',
      'stopClipboardAutoRefreshTimer',
      'stopExtTgLoginTimers',
    ];
    const missingSymbols = requiredSymbols.filter(
      (sym) => !new RegExp(`\\bfunction\\s+${sym}\\s*\\(`).test(combinedSource)
    );
    if (missingSymbols.length > 0) {
      fail('popup/*.js cross-module symbols', `Missing function declarations: ${missingSymbols.join(', ')}`);
    } else {
      pass(`all ${requiredSymbols.length} critical cross-module popup helpers are defined`);
    }
  }
} catch (err) {
  fail('popup.html inspection', err.message);
}

// 4. 检查扩展目录内零残留 sidepanel.html 引用
const textExts = new Set(['.js', '.html', '.css', '.json', '.md']);
const staleSidepanelHits = [];
function scanForStaleSidepanel(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      scanForStaleSidepanel(path.join(dir, entry.name), rel);
    } else if (entry.isFile() && textExts.has(path.extname(entry.name).toLowerCase())) {
      const content = fs.readFileSync(path.join(dir, entry.name), 'utf8');
      if (/sidepanel\.html/i.test(content)) {
        staleSidepanelHits.push(rel);
      }
    }
  }
}
scanForStaleSidepanel(extDir);
if (staleSidepanelHits.length > 0) {
  fail('zero stale sidepanel.html references', `Found in: ${staleSidepanelHits.join(', ')}`);
} else {
  pass('zero stale sidepanel.html references across extension/**');
}

// 5. content.js 幂等防重注入守卫与同扩展来源校验
try {
  const contentJs = readUtf8('content.js');
  if (!/if\s*\(\s*window\.__zenlinkContentLoaded\s*\)\s*return\s*;/.test(contentJs) ||
      !/window\.__zenlinkContentLoaded\s*=\s*true\s*;/.test(contentJs)) {
    fail('content.js idempotency guard', 'Missing strict window.__zenlinkContentLoaded guard');
  } else {
    pass('content.js has strict window.__zenlinkContentLoaded idempotency guard');
  }

  if (!/sender\.id\s*!==\s*chrome\.runtime\.id/.test(contentJs)) {
    fail('content.js sender origin check', 'Missing chrome.runtime.id sender check in onMessage listener');
  } else {
    pass('content.js validates sender.id === chrome.runtime.id in onMessage');
  }
} catch (err) {
  fail('content.js inspection', err.message);
}

// 6. background.js 权限检查与监听守卫
try {
  const bgJs = readUtf8('background.js');
  const requiredBgPatterns = [
    { name: 'hasOriginPermission', re: /async\s+function\s+hasOriginPermission\s*\(/ },
    { name: 'permissions.onRemoved listener', re: /chrome\.permissions\.onRemoved/ },
    { name: 'server-side transfer-url fallback', re: /\/api\/imgbed\/transfer-url/ },
    { name: 'sender.id check', re: /sender\.id\s*!==\s*chrome\.runtime\.id/ },
  ];
  const missingBg = requiredBgPatterns.filter((p) => !p.re.test(bgJs)).map((p) => p.name);
  if (missingBg.length > 0) {
    fail('background.js permission & security guards', `Missing: ${missingBg.join(', ')}`);
  } else {
    pass('background.js has origin permission checks, onRemoved listener, transfer-url fallback & sender validation');
  }
} catch (err) {
  fail('background.js inspection', err.message);
}

console.log(`\nSummary: ${checks.filter((c) => c.ok).length}/${checks.length} checks passed.`);
if (errors.length > 0) {
  console.error('\nVerification FAILED:');
  for (const e of errors) console.error(` - ${e}`);
  process.exit(1);
}
console.log('Verification PASSED.');
