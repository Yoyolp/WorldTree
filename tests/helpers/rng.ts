/**
 * 测试用随机源。
 *
 * 引擎所有随机都走注入的 rng，所以测试里给一个「按队列出数」的 rng
 * 就能把掷骰结果钉死，不需要 mock 整个 Math.random。
 */

/** 依次返回给定值，用完后返回最后一个值 */
export function scriptedRng(values: number[]): () => number {
  let i = 0;
  return () => {
    const v = values[Math.min(i, values.length - 1)] ?? 0;
    i++;
    return v;
  };
}

/** 恒定 rng：用来算「掷出 0.5 时」的确定性结果 */
export function constantRng(value = 0.5): () => number {
  return () => value;
}
