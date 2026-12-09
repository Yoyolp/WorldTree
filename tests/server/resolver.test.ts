import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyScriptEffect,
  enterNode,
  applyChoice,
  initialState,
  endTurn,
  runCheck,
  parseIntent,
  resolveEvents,
} from '../../apps/server/src/engine/resolver.ts';
import { getRulePack } from '../../packages/shared/src/rulepacks.ts';
import { emptyEventState } from '../../packages/shared/src/events.ts';
import { scriptedRng, constantRng } from '../helpers/rng.ts';
import type { SessionState, StoryScript, GameEvent } from '../../packages/shared/src/types.ts';

const coc7 = getRulePack('coc7');
const lite = getRulePack('script-lite');

function baseState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    vars: {},
    flags: [],
    scene: '',
    events: emptyEventState(),
    rulePackId: 'coc7',
    seed: 1,
    sheet: {
      attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, POW: 50, LUCK: 40 },
      skills: [{ name: '侦查', value: 60 }],
      hp: 10,
      hpMax: 12,
      mp: 5,
      mpMax: 5,
      san: 40,
      sanMax: 50,
      luck: 40,
      luckMax: 40,
      resources: { ac: 12, acMax: 20 },
      conditions: [],
      items: [],
    },
    ...overrides,
  };
}

const script: StoryScript = {
  id: 'test',
  title: '测试剧本',
  rulePackId: 'coc7',
  nodes: [
    {
      id: 'start',
      title: '起点',
      content: '故事开始。',
      choices: [
        { id: 'c1', text: '向前', next: 'next' },
        { id: 'c2', text: '需要标记', next: 'next', requireFlag: '有钥匙' },
      ],
      onEnter: { sanDelta: -1 },
      events: [],
    },
    {
      id: 'next',
      title: '之后',
      content: '你向前走了。',
      choices: [{ id: 'c3', text: '结束', next: 'end' }],
      events: [],
    },
    {
      id: 'end',
      title: '终局',
      content: '一切都结束了。',
      choices: [],
      ending: true,
      endingTitle: '尘埃落定',
      events: [],
    },
  ],
  events: [],
} as StoryScript;

describe('resolver · applyScriptEffect', () => {
  test('vars 写入', () => {
    const s = applyScriptEffect(baseState(), { vars: { 地点: '酒馆' } });
    assert.equal(s.vars['地点'], '酒馆');
  });

  test('vars 传 null 表示删除', () => {
    const s = applyScriptEffect(baseState({ vars: { 地点: '酒馆' } }), { vars: { 地点: null } });
    assert.equal('地点' in s.vars, false);
  });

  test('addFlags / removeFlags', () => {
    const s = applyScriptEffect(baseState({ flags: ['旧'] }), { addFlags: ['新'], removeFlags: ['旧'] });
    assert.deepEqual(s.flags, ['新']);
  });

  test('重复标记不重复添加', () => {
    const s = applyScriptEffect(baseState({ flags: ['甲'] }), { addFlags: ['甲'] });
    assert.deepEqual(s.flags, ['甲']);
  });

  test('sanDelta 夹紧在 [0, sanMax]', () => {
    assert.equal(applyScriptEffect(baseState(), { sanDelta: -999 }).sheet!.san, 0);
    assert.equal(applyScriptEffect(baseState(), { sanDelta: 999 }).sheet!.san, 50);
  });

  test('hpDelta / mpDelta 同样夹紧', () => {
    const a = applyScriptEffect(baseState(), { hpDelta: -999, mpDelta: 999 });
    assert.equal(a.sheet!.hp, 0);
    assert.equal(a.sheet!.mp, 5);
  });

  test('自定义资源走 resources 且夹紧', () => {
    const s = applyScriptEffect(baseState(), { resourceDelta: { ac: -100 } });
    assert.equal(s.sheet!.resources!.ac, 0);
  });

  test('luckDelta 夹在 luckMax', () => {
    assert.equal(applyScriptEffect(baseState(), { luckDelta: 100 }).sheet!.luck, 40);
  });

  test('addItems / addConditions 去重', () => {
    const s = applyScriptEffect(baseState(), { addItems: ['钥匙', '钥匙'], addConditions: ['中毒'] });
    assert.deepEqual(s.sheet!.items, ['钥匙']);
    assert.deepEqual(s.sheet!.conditions, ['中毒']);
  });

  test('不可变：不改原 state', () => {
    const src = baseState();
    applyScriptEffect(src, { sanDelta: -5, addFlags: ['x'], addItems: ['y'] });
    assert.equal(src.sheet!.san, 40);
    assert.deepEqual(src.flags, []);
    assert.deepEqual(src.sheet!.items, []);
  });

  test('没有 effect 时返回原对象', () => {
    const src = baseState();
    assert.equal(applyScriptEffect(src, null), src);
    assert.equal(applyScriptEffect(src, undefined), src);
  });
});

describe('resolver · enterNode', () => {
  test('进入节点会结算 on-enter', () => {
    const r = enterNode(script, 'start', baseState());
    assert.equal(r.state.sheet!.san, 39);
    assert.equal(r.nodeId, 'start');
    assert.equal(r.ending, false);
  });

  test('applyOnEnter=false 时不重复结算（防止坐着不动掉血）', () => {
    const r = enterNode(script, 'start', baseState(), { applyOnEnter: false });
    assert.equal(r.state.sheet!.san, 40);
  });

  test('推进到结局节点标记 ending 与标题', () => {
    const r = enterNode(script, 'end', baseState());
    assert.equal(r.ending, true);
    assert.equal(r.endingTitle, '尘埃落定');
  });

  test('按 flag 过滤不可见选项', () => {
    const r = enterNode(script, 'start', baseState());
    assert.deepEqual(r.choices.map((c) => c.id), ['c1']);
  });

  test('满足 flag 时选项出现', () => {
    const r = enterNode(script, 'start', baseState({ flags: ['有钥匙'] }));
    assert.deepEqual(r.choices.map((c) => c.id), ['c1', 'c2']);
  });

  test('节点不存在时原样返回', () => {
    const s = baseState();
    const r = enterNode(script, '不存在', s);
    assert.equal(r.state, s);
    assert.deepEqual(r.choices, []);
    assert.equal(r.ending, false);
  });

  test('scene 跟随节点标题', () => {
    assert.equal(enterNode(script, 'next', baseState()).state.scene, '之后');
  });
});

describe('resolver · applyChoice', () => {
  test('点击选项推进到 next 并结算 on-enter', () => {
    const s = baseState({ nodeId: 'start' });
    const r = applyChoice(script, s, script.nodes[0].choices[0]);
    assert.equal(r.nodeId, 'next');
  });

  test('选项自带 effects 先于跳转生效', () => {
    const withEffect = { id: 'c9', text: '拿钥匙', next: 'next', effects: { addItems: ['钥匙'] } };
    const r = applyChoice(script, baseState(), withEffect);
    assert.deepEqual(r.state.sheet!.items, ['钥匙']);
  });

  test('没有 next 时不跳转', () => {
    const r = applyChoice(script, baseState(), { id: 'c0', text: '原地', effects: { addFlags: ['停'] } });
    assert.equal(r.nodeId, undefined);
    assert.deepEqual(r.state.flags, ['停']);
  });
});

describe('resolver · initialState / endTurn', () => {
  test('无剧本时得到空状态', () => {
    const s = initialState(null, 'narrative', 42);
    assert.equal(s.nodeId, undefined);
    assert.equal(s.seed, 42);
    assert.deepEqual(s.flags, []);
  });

  test('有剧本时进入起始节点并结算 on-enter', () => {
    const s = initialState(script, 'coc7', 1);
    assert.equal(s.nodeId, 'start');
    assert.equal(s.sheet, undefined);
  });

  test('endTurn 推进回合数与冷却', () => {
    const s = baseState({ events: { fired: [], cooldowns: { a: 3, b: 1 }, counters: {}, turns: 0 } });
    const next = endTurn(s);
    assert.equal(next.events.turns, 1);
    assert.equal(next.events.cooldowns.a, 2);
    assert.equal('b' in next.events.cooldowns, false, '冷却到 1 就该清掉');
  });
});

describe('resolver · runCheck', () => {
  test('技能值来自面板', () => {
    const r = runCheck(baseState(), { skill: '侦查' }, coc7, constantRng(0.5));
    assert.equal(r.check!.target, 60);
  });

  test('面板没有该技能时回落到规则包难度预设', () => {
    const r = runCheck(baseState(), { skill: '不存在' }, lite, constantRng(0.5));
    assert.equal(r.check!.target, 50);
  });

  test('困难难度用预设对应值', () => {
    const r = runCheck(baseState(), { skill: '不存在', difficulty: 'hard' }, lite, constantRng(0.5));
    assert.equal(r.check!.target, 30);
  });

  test('失败且不允许失败推进 → blocked', () => {
    // d100 一次检定消耗两个随机数：[个位, 十位]。0.8 → 十位 8，掷出 80，目标 60 → 失败
    const r = runCheck(baseState(), { skill: '侦查' }, coc7, scriptedRng([0, 0.8]));
    assert.equal(r.check!.roll, 80);
    assert.equal(r.check!.success, false);
    assert.equal(r.blocked, true);
  });

  test('failForward 规则包不 blocked', () => {
    const r = runCheck(baseState(), { skill: '侦查' }, lite, scriptedRng([0.99]));
    assert.equal(r.blocked, false);
  });

  test('消耗幸运改判会扣掉面板幸运', () => {
    // d100 一次检定消耗两个随机数：[个位, 十位]。0.8 → 十位 8，掷出 80，目标 60 → 失败。
    // 差额 20，花 20 点幸运把骰值压到 60。
    const state = baseState();
    const r = runCheck(state, { skill: '侦查' }, coc7, scriptedRng([0, 0.8]), { spendLuck: 20 });
    assert.equal(r.check!.roll, 60, '改判后骰值正好压到目标值');
    assert.equal(r.check!.success, true);
    assert.equal(r.check!.luckSpent, 20);
    assert.equal(r.state.sheet!.luck, 20);
  });

  test('孤注一掷标记 pushed', () => {
    // 第一次掷 70 失败，重掷一次 10（成功）
    const r = runCheck(baseState(), { skill: '侦查' }, coc7, scriptedRng([0, 0.8, 0, 0.2]), { push: true });
    assert.equal(r.check!.pushed, true);
    assert.equal(r.check!.success, true);
  });
});

describe('resolver · parseIntent', () => {
  test('观察类关键词命中侦查', () => {
    assert.equal(parseIntent('我仔细观察四周').skill, '侦查');
  });

  test('没有技能关键词时不硬塞技能', () => {
    const r = parseIntent('我掏出铅哨，尝试吹响');
    assert.equal(r.skill, undefined);
    assert.equal(r.risky, true, '「尝试」算风险词，但不应给技能');
  });

  test('普通动作既不危险也无技能', () => {
    const r = parseIntent('我坐下来喝口水');
    assert.equal(r.risky, false);
    assert.equal(r.skill, undefined);
  });
});

describe('resolver · resolveEvents', () => {
  const event: GameEvent = {
    id: 'e1', name: '响动', trigger: 'turn_start', enabled: true, priority: 0,
    chance: 1, cooldown: 0, once: false, scope: 'global',
    narrative: '远处传来响动。', state: { sanDelta: -2 },
  } as GameEvent;

  test('命中概率后应用状态效果', () => {
    const r = resolveEvents({ events: [event], trigger: 'turn_start', state: baseState(), rng: constantRng(0) });
    assert.equal(r.records.length, 1);
    assert.equal(r.state.sheet!.san, 38);
  });

  test('trigger 不匹配则不触发', () => {
    const r = resolveEvents({ events: [event], trigger: 'turn_end', state: baseState(), rng: constantRng(0) });
    assert.equal(r.records.length, 0);
  });

  test('goto 会改 nodeId', () => {
    const jump = { ...event, goto: 'next' } as GameEvent;
    const r = resolveEvents({ events: [jump], trigger: 'turn_start', state: baseState(), rng: constantRng(0) });
    assert.equal(r.state.nodeId, 'next');
  });

  test('同一事件 once 只触发一次', () => {
    const once = { ...event, once: true } as GameEvent;
    const first = resolveEvents({ events: [once], trigger: 'turn_start', state: baseState(), rng: constantRng(0) });
    const second = resolveEvents({ events: [once], trigger: 'turn_start', state: first.state, rng: constantRng(0) });
    assert.equal(first.records.length, 1);
    assert.equal(second.records.length, 0);
  });
});
