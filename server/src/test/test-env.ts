import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

process.env.NODE_ENV = 'test';

if (!process.env.ZENLINK_DATA_DIR) {
  const isolatedDir = mkdtempSync(join(tmpdir(), 'zenlink-test-'));
  process.env.ZENLINK_DATA_DIR = isolatedDir;

  const cleanup = () => {
    try {
      rmSync(isolatedDir, { recursive: true, force: true });
    } catch {
      // ignore Windows transient lock on exit
    }
  };

  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });
}
