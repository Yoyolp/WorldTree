/**
 * tools/ 下验收脚本共用的断言与汇总器。
 *
 * 这些脚本原本各自复制了一份一模一样的
 * `let pass / let fail / const ok = ... / console.log(结果)`，
 * 13 份逐字重复。改成从这里 import，只保留每个脚本自己的断言内容。
 *
 * 用法：
 *   import { ok, section, summary } from './_assert.mjs';
 *   section('1. 内容层');
 *   ok('世界已加载', cond, '3 个');
 *   summary();   // 打印汇总并按失败数设置退出码
 */

let pass = 0;
let fail = 0;
const failures = [];

/** 记录一条断言 */
export function ok(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`);
  } else {
    fail++;
    failures.push(name);
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

/** 分组标题 */
export function section(title) {
  console.log(`\n[${title}]`);
}

/** 打印汇总；有失败就 process.exit(1) */
export function summary(label = '结果') {
  console.log(`\n${label}：${pass} 通过 / ${fail} 失败\n`);
  if (failures.length) {
    console.log('失败项：');
    for (const f of failures) console.log(`  - ${f}`);
    console.log('');
  }
  process.exit(fail ? 1 : 0);
}

/** 当前计数（少数脚本要自己算比例时用） */
export function counts() {
  return { pass, fail, failures: [...failures] };
}
