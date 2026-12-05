import { ref, watch, type Ref } from 'vue'
import client, { type ApiResponse } from '@/api/client'
import type { PageResult } from '@/types'

/** Load one page at a time. Changing the endpoint starts a new list. */
export function usePagedList<T>(endpoint: () => string | null) {
  const items: Ref<T[]> = ref([])
  const loading = ref(false)
  const loadingMore = ref(false)
  const hasMore = ref(false)
  const failed = ref(false)
  let nextPage = 1
  let generation = 0

  async function loadMore() {
    const path = endpoint()
    if (!path || loading.value || loadingMore.value) return
    if (nextPage > 1 && !hasMore.value) return
    const current = generation
    const busy = nextPage === 1 ? loading : loadingMore
    busy.value = true
    failed.value = false
    try {
      const { data } = await client.get<ApiResponse<PageResult<T>>>(path, { params: { page: nextPage, pageSize: 30 } })
      if (current !== generation) return
      if (data.code !== 0) throw new Error(data.message)
      const page = data.data
      items.value = nextPage === 1 ? page.items : [...items.value, ...page.items]
      hasMore.value = page.items.length > 0 && page.page * page.pageSize < page.total
      nextPage = page.page + 1
    } catch {
      if (current === generation) failed.value = true
    } finally {
      if (current === generation) busy.value = false
    }
  }

  watch(
    endpoint,
    () => {
      generation++
      nextPage = 1
      items.value = []
      hasMore.value = false
      failed.value = false
      loading.value = loadingMore.value = false
      void loadMore()
    },
    { immediate: true },
  )

  return { items, hasMore, loading, loadingMore, failed, loadMore }
}
