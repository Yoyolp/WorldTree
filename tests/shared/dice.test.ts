import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { rollFormula, rollDelta, cocOutcome, performCheck, spendLuckToSucceed, resolveSkillValue, OUTCOME_LABELS } from '../../packages/shared/src/dice.ts';
import { getRulePack } from '../../packages/shared/src/rulepacks.ts';
import { constantRng, scriptedRng } from '../helpers/rng.ts';

const coc7 = getRulePack('coc7');
const narrative = getRulePack('narrative');
const lite = getRulePack('script-lite');

describe('dice · rollFormula', () => {
  test('2d6+3 求和并保留修正', () => {
    const r = rollFormula('2d6+3', '投骰', constantRng(0.5));
    assert.equal(r.rolls.length, 2);
    assert.equal(r.modifier, 3);
    assert.equal(r.total, r.rolls[0] + r.rolls[1] + 3);
  });

  test('非骰式表达式按常量处理', () => {
    assert.equal(rollFormula('42').total, 42);
    assert.equal(rollFormula('abc').total, 0);
  });

  test('骰子个数上限 50', () => {
    const r = rollFormula('100d6', 'x', constantRng(0.5));
    assert.equal(r.rolls.length, 50);
  });

  test('同一 seed 可复现', () => {
    const make = () => {
      let a = 12345 >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    };
    assert.deepEqual(rollFormula('3d6', 'x', make()).rolls, rollFormula('3d6', 'x', make()).rolls);
  });
});

describe('dice · rollDelta', () => {
  test('数字直接返回', () => {
    assert.equal(rollDelta(-3, constantRng(0.5)), -3);
  });
  test('带负号的骰式取负', () => {
    assert.equal(rollDelta('-1d6', constantRng(0)), -1);
  });
  test('正骰式取正', () => {
    assert.equal(rollDelta('1d6', constantRng(0)), 1);
  });
});

describe('dice · cocOutcome', () => {
  test('大成功固定为 1', () => {
    assert.equal(cocOutcome(1, 50, coc7), 'critical');
  });
  test('大失败为 100', () => {
    assert.equal(cocOutcome(100, 50, coc7), 'fumble');
  });
  test('≤ target/5 为极难成功', () => {
    assert.equal(cocOutcome(10, 50, coc7), 'extreme');
  });
  test('≤ target/2 为困难成功', () => {
    assert.equal(cocOutcome(25, 50, coc7), 'hard');
  });
  test('≤ target 为常规成功', () => {
    assert.equal(cocOutcome(45, 50, coc7), 'regular');
  });
  test('大于 target 为失败', () => {
    assert.equal(cocOutcome(60, 50, coc7), 'fail');
  });
  test('低技能时 96+ 是大失败', () => {
    assert.equal(cocOutcome(97, 20, coc7), 'fumble');
  });
  test('高技能时 97 只是失败', () => {
    assert.equal(cocOutcome(97, 60, coc7), 'fail');
  });
  test('simpleOutcome 只留两档', () => {
    assert.equal(cocOutcome(10, 50, lite), 'regular');
    assert.equal(cocOutcome(60, 50, lite), 'fail');
  });
  test('outcomeBands 优先于数值判定', () => {
    const pack = { ...coc7, outcomeBands: [{ outcome: 'hard' as const, min: 0, max: 3 }] };
    assert.equal(cocOutcome(2, 50, pack), 'hard');
    assert.equal(cocOutcome(50, 50, pack), 'fail');
  });
});

describe('dice · performCheck', () => {
  test('COC 常规检定：目标值不被难度折减', () => {
    const check = performCheck({ skill: '侦查', target: 60, rng: constantRng(0.5), pack: coc7 });
    assert.equal(check.target, 60);
    assert.equal(check.difficulty, 'regular');
  });

  test('困难难度靠成功等级秩比较，不改目标值', () => {
    // rng=0.5 → 掷出 50；目标 60 → 常规成功；困难难度需 hard(≤30)
    const check = performCheck({ skill: '侦查', target: 60, difficulty: 'hard', rng: constantRng(0.5), pack: coc7 });
    assert.equal(check.target, 60);
    assert.equal(check.outcome, 'regular');
    assert.equal(check.success, false, '困难检定需要困难成功才算过');
  });

  test('不支持难度的规则包强制 regular', () => {
    const check = performCheck({ skill: '侦查', target: 15, difficulty: 'hard', rng: constantRng(0), pack: narrative });
    assert.equal(check.difficulty, 'regular');
  });

  test('COC 奖励骰：个位固定、十位取最小', () => {
    // 个位 = floor(0*10)=0；十位两次 0.9 → 9*10+0 = 90，0.1 → 1*10+0=10
    const rng = scriptedRng([0, 0.9, 0.1]);
    const check = performCheck({ skill: '侦查', target: 60, bonus: 1, rng, pack: coc7 });
    assert.deepEqual(check.candidates, [90, 10]);
    assert.equal(check.roll, 10);
  });

  test('COC 惩罚骰取最大', () => {
    const rng = scriptedRng([0, 0.1, 0.9]);
    const check = performCheck({ skill: '侦查', target: 60, bonus: -1, rng, pack: coc7 });
    assert.equal(check.roll, 90);
  });

  test('奖励骰只为 COC 类规则包启用', () => {
    const check = performCheck({ skill: '侦查', target: 60, bonus: 2, rng: constantRng(0.5), pack: narrative });
    assert.equal(check.bonus, 0);
  });

  test('叙事包真的掷 d20 而不是 d100', () => {
    const check = performCheck({ skill: '观察', target: 15, rng: constantRng(0.99), pack: narrative });
    assert.ok(check.roll <= 20, `掷出 ${check.roll} 应 ≤ 20`);
  });

  test('label 与 outcome 对应', () => {
    const check = performCheck({ skill: '侦查', target: 60, rng: constantRng(0), pack: coc7 });
    assert.equal(check.label, OUTCOME_LABELS[check.outcome]);
  });
});

describe('dice · spendLuckToSucceed', () => {
  const base = {
    skill: '侦查', target: 50, difficulty: 'regular' as const, bonus: 0,
    candidates: [60], roll: 60, outcome: 'fail' as const, success: false, label: '失败',
  };

  test('成功的检定不该再花幸运', () => {
    assert.equal(spendLuckToSucceed({ ...base, success: true, outcome: 'regular' }, 50), null);
  });

  test('差额在幸运内即可改判', () => {
    const r = spendLuckToSucceed(base, 20);
    assert.ok(r);
    assert.equal(r.spent, 10);
    assert.equal(r.check.success, true);
    assert.equal(r.check.roll, 50);
  });

  test('差额超出幸运则失败', () => {
    assert.equal(spendLuckToSucceed(base, 5), null);
  });

  // 注：改判把骰值正好压到 target，所以结果恒为 regular。
  // 源码里那个 extreme/hard 分支实际不可达，重构时会去掉。
  test('改判后的骰值正好等于目标值', () => {
    const r = spendLuckToSucceed({ ...base, roll: 63, target: 50 }, 20);
    assert.ok(r);
    assert.equal(r.spent, 13);
    assert.equal(r.check.roll, 50);
    assert.equal(r.check.outcome, 'regular');
  });
});

describe('dice · resolveSkillValue', () => {
  const sheet = {
    attributes: { STR: 60, DEX: 70, LUCK: 45 },
    skills: [{ name: '侦查', value: 65 }, { name: '图书馆使用', value: 40 }],
    hp: 10, hpMax: 10, mp: 5, mpMax: 5, san: 50, sanMax: 50, conditions: [], items: [],
  } as never;

  test('精确命中技能', () => {
    assert.equal(resolveSkillValue(sheet, '侦查'), 65);
  });
  test('模糊命中技能', () => {
    assert.equal(resolveSkillValue(sheet, '图书馆'), 40);
  });
  test('属性名命中', () => {
    assert.equal(resolveSkillValue(sheet, 'STR'), 60);
  });
  test('属性名大小写不敏感', () => {
    assert.equal(resolveSkillValue(sheet, 'str'), 60);
  });
  test('查不到返回 null', () => {
    assert.equal(resolveSkillValue(sheet, '开飞机'), null);
  });
  test('没有面板返回 null', () => {
    assert.equal(resolveSkillValue(undefined, '侦查'), null);
  });
});
