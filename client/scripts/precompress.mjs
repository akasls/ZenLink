import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'fs';
import { join, extname, dirname } from 'path';
import { fileURLToPath } from 'url';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = join(__dirname, '../dist');
const TARGET_EXTS = new Set(['.js', '.css', '.svg', '.json']);
const SKIP_FILES = new Set(['sw.js', 'manifest.webmanifest', 'index.html']);
const MIN_BYTES = 1024;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      if (TARGET_EXTS.has(extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  return out;
}

if (!existsSync(DIST_DIR)) {
  console.error('dist directory not found:', DIST_DIR);
  process.exit(1);
}

const files = walk(DIST_DIR);
let brCount = 0;
let gzCount = 0;
let rawTotal = 0;
let brTotal = 0;

for (const file of files) {
  const st = statSync(file);
  if (st.size < MIN_BYTES) continue;
  const raw = readFileSync(file);
  rawTotal += raw.length;

  const br = brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });
  if (br.length < raw.length) {
    writeFileSync(`${file}.br`, br);
    brCount++;
    brTotal += br.length;
  } else {
    brTotal += raw.length;
  }

  const gz = gzipSync(raw, { level: 9 });
  if (gz.length < raw.length) {
    writeFileSync(`${file}.gz`, gz);
    gzCount++;
  }
}

const savedPct = rawTotal > 0 ? (((rawTotal - brTotal) / rawTotal) * 100).toFixed(1) : '0.0';
console.log(
  `⚡ Precompressed ${brCount} .br (level 11) + ${gzCount} .gz (level 9) static assets (${(rawTotal / 1024).toFixed(1)} KiB → ${(brTotal / 1024).toFixed(1)} KiB Brotli, -${savedPct}%)`
);
