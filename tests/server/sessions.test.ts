import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { useTempWorkspace, cleanupTempWorkspace } from '../helpers/workspace.ts';

const { contentDir } = useTempWorkspace();

const { getDb, closeDb } = await import('../../apps/server/src/db.ts');
const { ensureDirs } = await import('../../apps/server/src/env.ts');
const { syncAllContent, content } = await import('../../apps/server/src/content/store.ts');
const { sessions, messages } = await import('../../apps/server/src/repo.ts');
const {
  createSession,
  forkSession,
  rewindSession,
  deleteSession,
  collectDescendants,
  sessionTree,
} = await import('../../apps/server/src/services/sessions.ts');

function write(rel: string, body: unknown): void {
  const abs = join(contentDir, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, typeof body === 'string' ? body : JSON.stringify(body, null, 2), 'utf8');
}

before(() => {
  ensureDirs();
  getDb();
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
    id: 'w1', title: '测试世界', mode: 'script', scriptFile: 'scripts/s1.md',
    characterIds: [], createdAt: 1, updatedAt: 1,
  });
  write('worlds/w2.json', {
    id: 'w2', title: '叙事世界', mode: 'story', characterIds: [], opening: '你醒了过来。',
    createdAt: 1, updatedAt: 1,
  });
  syncAllContent();
});

after(() => {
  closeDb();
  cleanupTempWorkspace();
});

describe('sessions · createSession', () => {
  test('剧本世界开局写入起始节点消息', () => {
    const { session, messages } = createSession({ worldId: 'w1', ownerId: 'u1' });
    assert.equal(messages.length, 1);
    assert.equal(messages[0].role, 'assistant');
    assert.equal(session.state.nodeId, 'start');
  });

  test('玩家名缺省用世界角色卡名或「旅人」', () => {
    const { session } = createSession({ worldId: 'w1' });
    assert.equal(session.playerName, '旅人');
  });

  test('标题按世界线序数自增', () => {
    const a = createSession({ worldId: 'w2' });
    assert.match(a.session.title, /世界线 \d+/);
  });

  test('归属账号写进 session', () => {
    const { session } = createSession({ worldId: 'w1', ownerId: 'u-own' });
    assert.equal(session.ownerId, 'u-own');
  });

  test('叙事世界把 opening 写成开场消息', () => {
    const { messages } = createSession({ worldId: 'w2' });
    assert.ok(messages.length >= 1);
    assert.match(messages[0].content, /你醒了过来/);
  });

  test('世界不存在时抛错', () => {
    assert.throws(() => createSession({ worldId: '不存在' }), /世界不存在/);
  });

  test('指定不存在的角色卡时抛错', () => {
    assert.throws(
      () => createSession({ worldId: 'w1', playerCharacterId: 'char-nope' }),
      /角色卡不存在/,
    );
  });
});

describe('sessions · forkSession 状态隔离', () => {
  test('分叉后子线与父线状态互不影响', () => {
    const parent = createSession({ worldId: 'w1' }).session;
    const fork = forkSession({ sessionId: parent.id, messageId: firstMessageId(parent.id) }).session;

    // 改子线状态不该污染父线
    sessions.updateState(fork.id, { ...fork.state, scene: '子线场景' });
    assert.notEqual(sessions.get(parent.id)!.state.scene, '子线场景');
  });

  test('分叉点上父线与子线持有不同的对象引用', () => {
    const parent = createSession({ worldId: 'w1' }).session;
    const fork = forkSession({ sessionId: parent.id, messageId: firstMessageId(parent.id) }).session;
    assert.notEqual(fork.state, parent.state);
    assert.notEqual(fork.snapshot, fork.state, '快照与当前状态也必须是两份');
  });

  test('子线记录父节点与分叉点', () => {
    const parent = createSession({ worldId: 'w1' }).session;
    const msgId = firstMessageId(parent.id);
    const fork = forkSession({ sessionId: parent.id, messageId: msgId, label: '我的分支' }).session;
    assert.equal(fork.parentId, parent.id);
    assert.equal(fork.branchPointMessageId, msgId);
    assert.equal(fork.branchLabel, '我的分支');
  });

  test('分叉复制历史消息', () => {
    const parent = createSession({ worldId: 'w1' }).session;
    const fork = forkSession({ sessionId: parent.id, messageId: firstMessageId(parent.id) });
    assert.equal(fork.messages.length, 1);
  });

  test('父线不存在时抛错', () => {
    assert.throws(() => forkSession({ sessionId: 'nope', messageId: 'x' }), /世界线不存在/);
  });
});

describe('sessions · rewindSession', () => {
  test('回退删除之后的消息并恢复状态', () => {
    const { session } = createSession({ worldId: 'w1' });
    const msgId = firstMessageId(session.id);

    // 手工制造「未来的状态」
    sessions.updateState(session.id, { ...session.state, scene: '未来场景', flags: ['后来的'] });

    const out = rewindSession(session.id, msgId);
    assert.equal(out.session.state.scene, session.state.scene);
    assert.deepEqual(out.session.state.flags, session.state.flags);
  });

  test('回退后消息数按实际数量更新', () => {
    const { session } = createSession({ worldId: 'w1' });
    const out = rewindSession(session.id, firstMessageId(session.id));
    assert.equal(out.messages.length, 1);
  });
});

describe('sessions · 删除与树', () => {
  test('删除父线会连带删除所有后代', () => {
    const root = createSession({ worldId: 'w1' }).session;
    const child = forkSession({ sessionId: root.id, messageId: firstMessageId(root.id) }).session;
    const grand = forkSession({ sessionId: child.id, messageId: firstMessageId(child.id) }).session;

    const res = deleteSession(root.id);
    assert.equal(res.deleted, 3);
    assert.equal(sessions.get(root.id), undefined);
    assert.equal(sessions.get(child.id), undefined);
    assert.equal(sessions.get(grand.id), undefined);
  });

  test('collectDescendants 含自身且带全部后代', () => {
    const root = createSession({ worldId: 'w1' }).session;
    const child = forkSession({ sessionId: root.id, messageId: firstMessageId(root.id) }).session;
    const ids = collectDescendants(root.id);
    assert.ok(ids.includes(root.id));
    assert.ok(ids.includes(child.id));
    assert.equal(ids.length, 2);
  });

  test('删除单条无分叉的世界线', () => {
    const s = createSession({ worldId: 'w2' }).session;
    assert.equal(deleteSession(s.id).deleted, 1);
  });

  test('sessionTree 把子线挂到父节点下', () => {
    const root = createSession({ worldId: 'w2' }).session;
    forkSession({ sessionId: root.id, messageId: firstMessageId(root.id) });
    const tree = sessionTree('w2');
    const node = tree.find((n) => n.session.id === root.id);
    assert.ok(node);
    assert.equal(node!.children.length, 1);
  });

  test('世界线按 owner 隔离', () => {
    const a = createSession({ worldId: 'w2', ownerId: 'alice' }).session;
    createSession({ worldId: 'w2', ownerId: 'bob' });
    const aliceList = sessions.listByWorldOwned('w2', 'alice');
    assert.ok(aliceList.every((s) => s.ownerId === 'alice'));
    assert.ok(aliceList.some((s) => s.id === a.id));
  });

  test('无 owner 时查不到任何世界线', () => {
    assert.deepEqual(sessions.listByWorldOwned('w2', null), []);
  });
});

/** 取某条世界线的第一条消息 id（开局消息带状态快照，适合做分叉/回退点） */
function firstMessageId(sessionId: string): string {
  return messages.list(sessionId)[0].id;
}
