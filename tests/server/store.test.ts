import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { useTempWorkspace, cleanupTempWorkspace } from '../helpers/workspace.ts';

const { contentDir } = useTempWorkspace();

// env.ts 只在模块加载时读一次环境变量，所以必须先设变量再 import
const { getDb, transaction, closeDb } = await import('../../apps/server/src/db.ts');
const { ensureDirs } = await import('../../apps/server/src/env.ts');
const { syncAllContent, content, deleteContentFile } = await import('../../apps/server/src/content/store.ts');

function write(rel: string, body: unknown): void {
  const abs = join(contentDir, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, typeof body === 'string' ? body : JSON.stringify(body, null, 2), 'utf8');
}

before(() => {
  ensureDirs();
  getDb();
  // 一份最小内容集：1 世界 / 1 角色 / 1 世界书 / 1 剧本
  write('worldbooks/book_a.json', {
    id: 'book_a',
    name: '测试世界书',
    description: '',
    entries: [
      {
        id: 'e1', comment: '门', keys: ['门'], secondaryKeys: [], selective: false, selectiveLogic: 'and',
        constant: false, caseSensitive: false, useRegex: false, matchWholeWords: false, priority: 100,
        insertionOrder: 0, position: 'before_char', depth: 0, probability: 100, useProbability: false,
        group: '', cooldown: 0, sticky: 0, content: '门后有东西。', maxChars: 0, enabled: true,
      },
    ],
    scanDepth: 6,
    tokenBudget: 4000,
    recursiveScanning: false,
    createdAt: 1,
    updatedAt: 1,
  });

  write('characters/c1.json', {
    id: 'c1', name: '测试角色', description: '一个角色。', isPlayer: true,
    createdAt: 1, updatedAt: 1,
  });

  write('scripts/s1.md', `---
id: s1
title: 测试剧本
rulePack: coc7
---

# 开篇 {id=start}

故事开始。

- [前进] -> end

# 终局 {id=end ending=落幕}

结束。
`);

  write('worlds/w1.json', {
    id: 'w1', title: '测试世界', mode: 'script', worldBookId: 'book_a',
    characterIds: ['c1'], scriptFile: 'scripts/s1.md',
    createdAt: 1, updatedAt: 1,
  });

  syncAllContent();
});

after(() => {
  closeDb();
  cleanupTempWorkspace();
});

describe('content/store · 世界读写', () => {
  test('同步后能按 id 取到世界', () => {
    const w = content.world('w1');
    assert.ok(w);
    assert.equal(w!.title, '测试世界');
  });

  test('世界列表按 sort_key 稳定', () => {
    assert.equal(content.worlds().length, 1);
  });

  test('defaultWorld 补齐缺省字段', () => {
    const w = content.world('w1')!;
    assert.equal(w.subtitle, '');
    assert.equal(w.rules.choiceCount, 3);
    assert.equal(w.coverColor, '#4f6f52');
  });

  test('未知世界返回 undefined', () => {
    assert.equal(content.world('不存在'), undefined);
  });
});

describe('content/store · 角色与剧本', () => {
  test('角色可读且补齐 ST V2 字段', () => {
    const c = content.character('c1')!;
    assert.equal(c.spec, 'chara_card_v2');
    assert.equal(c.isPlayer, true);
  });

  test('charactersMany 保持请求顺序无关（按 id 命中）', () => {
    assert.equal(content.charactersMany(['c1', '不存在']).length, 1);
  });

  test('charactersMany 空数组直接返回空', () => {
    assert.deepEqual(content.charactersMany([]), []);
  });

  test('剧本按文件取到编译结果', () => {
    const rec = content.scriptByFile('scripts/s1.md')!;
    assert.ok(rec);
    assert.equal(rec.id, 's1');
    assert.equal(rec.script!.nodes.length, 2);
    assert.deepEqual(rec.errors, []);
  });

  test('剧本节点带结局标记', () => {
    const rec = content.script('s1')!;
    const end = rec.script!.nodes.find((n) => n.id === 'end')!;
    assert.equal(end.ending, true);
    assert.equal(end.endingTitle, '落幕');
  });
});

describe('content/store · 世界书', () => {
  test('条目按原生格式读入', () => {
    const b = content.worldbook('book_a')!;
    assert.equal(b.entries.length, 1);
    assert.deepEqual(b.entries[0].keys, ['门']);
  });
});

describe('content/store · 同步健壮性', () => {
  test('坏文件只进 errors，不炸整次同步也不留半空表', () => {
    write('worlds/bad.json', '{ 这不是 JSON');
    const health = syncAllContent();
    // 坏文件被记进错误，但其它内容仍然完整同步
    assert.ok(health.errors.length >= 1);
    assert.equal(health.worlds, 1, '正常世界不应该因为一个坏文件消失');
    assert.ok(content.world('w1'), '同步后世界仍在');
    deleteContentFile('worlds/bad.json');
    syncAllContent();
  });

  test('缺 title 的世界被拒绝并记录错误', () => {
    write('worlds/notitle.json', { id: 'notitle', mode: 'story' });
    const health = syncAllContent();
    assert.ok(health.errors.some((e) => e.file.includes('notitle')));
    assert.equal(content.world('notitle'), undefined);
    deleteContentFile('worlds/notitle.json');
    syncAllContent();
  });

  test('删掉文件后重扫会让内容消失', () => {
    write('worlds/temp.json', { id: 'temp', title: '临时', createdAt: 1, updatedAt: 1 });
    syncAllContent();
    assert.ok(content.world('temp'));
    deleteContentFile('worlds/temp.json');
    syncAllContent();
    assert.equal(content.world('temp'), undefined);
  });
});

describe('db · 事务', () => {
  test('异常时回滚，不留半截写入', () => {
    const before = content.worlds().length;
    assert.throws(() =>
      transaction(() => {
        throw new Error('故意失败');
      }),
    );
    assert.equal(content.worlds().length, before);
  });

  test('正常返回提交', () => {
    const out = transaction(() => 42);
    assert.equal(out, 42);
  });
});
