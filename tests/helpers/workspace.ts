/**
 * 测试用临时工作区。
 *
 * env.ts 在模块加载时就把 DATA_DIR / CONTENT_DIR 定死了，
 * 所以必须在 import 任何 server 模块**之前**设好环境变量。
 * 用法：在测试文件最顶部调用 `useTempWorkspace()`，再动态 import。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir: string | null = null;

export function useTempWorkspace(): { dataDir: string; contentDir: string } {
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'wt-test-'));
  }
  const dataDir = join(dir, 'data');
  const contentDir = join(dir, 'content');
  process.env.WORLDTREE_DATA = dataDir;
  process.env.WORLDTREE_CONTENT = contentDir;
  return { dataDir, contentDir };
}

export function cleanupTempWorkspace(): void {
  if (!dir) return;
  // Windows 上 SQLite 还握着 db 文件时 rmSync 会 EPERM，所以先关库再删
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* 清理失败不该让测试判失败 */
  }
  dir = null;
}
