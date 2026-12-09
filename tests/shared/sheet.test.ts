import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustResource,
  adjustResources,
  resourceValue,
  resourceMax,
  withResource,
  normalizeSheet,
  createSheetFromSchema,
  COC_SHEET_SCHEMA,
  migrateSheet,
} from '../../packages/shared/src/sheet.ts';
import type { CocSheet } from '../../packages/shared/src/types.ts';

function sheet(overrides: Partial<CocSheet> = {}): CocSheet {
  return {
    attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, POW: 50, LUCK: 45 },
    skills: [{ name: '侦查', value: 60 }],
    hp: 10,
    hpMax: 10,
    mp: 5,
    mpMax: 5,
    san: 40,
    sanMax: 50,
    luck: 45,
    luckMax: 45,
    resources: { ac: 12, acMax: 20 },
    conditions: [],
    items: [],
    ...overrides,
  };
}

describe('sheet · 平铺资源读写', () => {
  test('hp 存在顶层字段', () => {
    assert.equal(resourceValue(sheet(), 'hp'), 10);
    assert.equal(resourceMax(sheet(), 'hp'), 10);
  });

  test('自定义资源存在 resources 里', () => {
    assert.equal(resourceValue(sheet(), 'ac'), 12);
    assert.equal(resourceMax(sheet(), 'ac'), 20);
  });

  test('luck 缺省时回落到 LUCK 属性', () => {
    const s = sheet({ luck: undefined, luckMax: undefined });
    assert.equal(resourceValue(s, 'luck'), 45);
    assert.equal(resourceMax(s, 'luck'), 45);
  });

  test('未知资源读作 0', () => {
    assert.equal(resourceValue(sheet(), 'mana'), 0);
    assert.equal(resourceMax(sheet(), 'mana'), 0);
  });

  test('空面板一律 0，不抛异常', () => {
    assert.equal(resourceValue(null, 'hp'), 0);
    assert.equal(resourceMax(undefined, 'hp'), 0);
  });
});

describe('sheet · withResource 不可变', () => {
  test('写平铺资源不改原对象', () => {
    const s = sheet();
    const next = withResource(s, 'hp', 3);
    assert.equal(s.hp, 10);
    assert.equal(next.hp, 3);
  });

  test('写自定义资源不改原对象', () => {
    const s = sheet();
    const next = withResource(s, 'ac', 5);
    assert.equal(s.resources!.ac, 12);
    assert.equal(next.resources!.ac, 5);
  });
});

describe('sheet · adjustResource 夹紧', () => {
  test('扣血不会扣到负数', () => {
    assert.equal(adjustResource(sheet(), 'hp', -99).hp, 0);
  });

  test('加血不会超过上限', () => {
    assert.equal(adjustResource(sheet(), 'hp', 99).hp, 10);
  });

  test('delta=0 原样返回同一对象（省一次拷贝）', () => {
    const s = sheet();
    assert.equal(adjustResource(s, 'hp', 0), s);
  });

  test('无上限资源只夹下界', () => {
    const s = sheet({ resources: { momentum: 3 } });
    assert.equal(adjustResource(s, 'momentum', -10).resources!.momentum, 0);
    assert.equal(adjustResource(s, 'momentum', 10).resources!.momentum, 13);
  });

  test('luck 下限为 0、上限为 luckMax', () => {
    const s = sheet();
    assert.equal(adjustResource(s, 'luck', -100).luck, 0);
    assert.equal(adjustResource(s, 'luck', 100).luck, 45);
  });
});

describe('sheet · adjustResources 批量', () => {
  test('一次扣理智与生命', () => {
    const next = adjustResources(sheet(), { san: -3, hp: -2 });
    assert.equal(next.san, 37);
    assert.equal(next.hp, 8);
  });

  test('混合内置与自定义资源', () => {
    const next = adjustResources(sheet(), { hp: -1, ac: -2 });
    assert.equal(next.hp, 9);
    assert.equal(next.resources!.ac, 10);
  });

  test('忽略 0 与空表', () => {
    const s = sheet();
    assert.equal(adjustResources(s, { hp: 0 }), s);
    assert.equal(adjustResources(s, {}), s);
    assert.equal(adjustResources(s, null), s);
  });

  test('自定义资源不会覆盖未提及的资源', () => {
    const next = adjustResources(sheet(), { mana: 3 });
    assert.equal(next.resources!.mana, 3);
    assert.equal(next.resources!.ac, 12);
  });
});

describe('sheet · createSheetFromSchema', () => {
  test('按 schema 补齐属性与技能', () => {
    const s = createSheetFromSchema(COC_SHEET_SCHEMA, { rulePackId: 'coc7' });
    assert.equal(s.rulePackId, 'coc7');
    assert.ok(Object.keys(s.attributes).length >= 9);
    assert.ok(s.skills.length > 0);
  });

  test('资源上限按公式算：SAN 上限 = POW', () => {
    const s = createSheetFromSchema(COC_SHEET_SCHEMA, {});
    assert.equal(s.sanMax, s.attributes.POW);
  });

  test('HP 上限按 (CON+SIZ)/10', () => {
    const s = createSheetFromSchema(COC_SHEET_SCHEMA, {});
    assert.equal(s.hpMax, Math.floor((s.attributes.CON + s.attributes.SIZ) / 10));
  });

  test('初始值等于上限', () => {
    const s = createSheetFromSchema(COC_SHEET_SCHEMA, {});
    assert.equal(s.hp, s.hpMax);
    assert.equal(s.san, s.sanMax);
  });
});

describe('sheet · migrateSheet', () => {
  test('已有属性不被覆盖', () => {
    const src = sheet({ attributes: { STR: 77, CON: 50, SIZ: 50, DEX: 50, POW: 50, LUCK: 45 } });
    const next = migrateSheet(src, COC_SHEET_SCHEMA, { rulePackId: 'coc7' });
    assert.equal(next.attributes.STR, 77);
  });

  test('缺失属性按 schema 补上', () => {
    const src = sheet({ attributes: {} });
    const next = migrateSheet(src, COC_SHEET_SCHEMA, {});
    assert.ok(typeof next.attributes.STR === 'number');
  });

  test('不删除面板里 schema 没有的键', () => {
    const src = sheet({ attributes: { STR: 50, HOME: 999 } });
    const next = migrateSheet(src, COC_SHEET_SCHEMA, {});
    assert.equal(next.attributes.HOME, 999);
  });

  test('资源上限按新公式重算，当前值等比缩放', () => {
    const src = sheet({ hp: 5, hpMax: 10, attributes: { CON: 80, SIZ: 80, STR: 50, DEX: 50, POW: 50, LUCK: 45 } });
    const next = migrateSheet(src, COC_SHEET_SCHEMA, {});
    assert.equal(next.hpMax, 16);
    assert.equal(next.hp, 8); // 5/10 等比
  });

  test('不改动原面板', () => {
    const src = sheet();
    migrateSheet(src, COC_SHEET_SCHEMA, {});
    assert.equal(src.hp, 10);
  });
});

describe('sheet · normalizeSheet', () => {
  test('老存档缺字段被补齐', () => {
    const legacy = { attributes: { LUCK: 45 }, skills: [] } as unknown as CocSheet;
    const s = normalizeSheet(legacy)!;
    assert.equal(s.hp, 0);
    assert.equal(s.hpMax, 0);
    assert.deepEqual(s.conditions, []);
    assert.equal(s.luck, 45);
  });

  test('空输入返回 undefined', () => {
    assert.equal(normalizeSheet(undefined), undefined);
    assert.equal(normalizeSheet(null), undefined);
  });

  test('不共享引用', () => {
    const src = sheet();
    const s = normalizeSheet(src)!;
    s.items.push('钥匙');
    assert.deepEqual(src.items, []);
  });
});
