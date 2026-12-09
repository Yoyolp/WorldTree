/**
 * 列表页的通用骨架。
 *
 * 五个 ListView（角色 / 世界书 / 剧本 / 继承 / 世界线）原本各自写了一份
 * 完全相同的这一套：
 *
 *   const items = ref([]);
 *   const loading = ref(true);
 *   async function load() {
 *     loading.value = true;
 *     try { items.value = (await api.xxx()).items; }
 *     catch (err) { toast((err as Error).message); }
 *     finally { loading.value = false; }
 *   }
 *   onMounted(load);
 *
 * 抽出来后每个页面只声明「怎么取数」和「怎么过滤」，出错提示与
 * loading 收尾只有一处实现 —— 改一次全局生效。
 */
import { computed, onMounted, ref, type Ref } from 'vue';
import { toast } from '@/utils/ui';

export interface UseListOptions<T> {
  /** 取数：返回值里的 items 会被放进列表 */
  fetch: () => Promise<{ items: T[] }>;
  /** 客户端关键词过滤：给定条目返回用于匹配的文本 */
  searchText?: (item: T) => string;
  /** 是否在挂载时自动加载（默认 true） */
  immediate?: boolean;
}

export function useList<T>(options: UseListOptions<T>) {
  const items = ref<T[]>([]) as Ref<T[]>;
  const loading = ref(false);
  const keyword = ref('');
  /** 最近一次加载的错误信息（页面上可以显示，不只是弹 toast） */
  const error = ref<string | null>(null);

  async function load(): Promise<void> {
    loading.value = true;
    error.value = null;
    try {
      const res = await options.fetch();
      items.value = res.items ?? [];
    } catch (err) {
      const message = (err as Error).message;
      error.value = message;
      toast(message);
    } finally {
      loading.value = false;
    }
  }

  /** 按关键词过滤；没配 searchText 时关键词查询返回原列表 */
  const filtered = computed<T[]>(() => {
    const kw = keyword.value.trim().toLowerCase();
    if (!kw) return items.value;
    const pick = options.searchText;
    if (!pick) return items.value;
    return items.value.filter((item) => pick(item).toLowerCase().includes(kw));
  });

  if (options.immediate !== false) onMounted(load);

  return { items, loading, keyword, filtered, error, load };
}
