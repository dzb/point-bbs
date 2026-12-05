<template>
  <div class="detail-main">
    <div v-if="favorites.length">
      <div
        v-for="f in favorites"
        :key="f.id"
        class="py-3"
        style="border-bottom: 1px solid var(--paper-border); cursor: pointer"
        @click="$router.push(f.entityType === 'article' ? `/articles/${f.entityId}` : `/topics/${f.entityId}`)"
      >
        <span style="font-size: 15px; color: var(--paper-text)">{{ f.entityType === 'topic' ? '帖子' : '文章' }} #{{ f.entityId }}</span>
        <span style="font-size: 12px; color: var(--paper-text2); margin-left: 12px">{{ fmt(f.createTime) }}</span>
      </div>
    </div>
    <div v-else-if="!loading && !failed" class="text-center py-16" style="color: var(--paper-text2)">暂无收藏</div>
    <v-progress-circular v-if="loading" indeterminate class="d-block mx-auto mt-8" color="var(--paper-accent)" />
    <LoadMore :has-more="hasMore || failed" :loading="loadingMore" :label="failed ? '重试加载' : undefined" @load-more="loadMore" />
  </div>
</template>

<script setup lang="ts">
import { useAuthStore } from '@/stores/auth'
import LoadMore from '@/components/LoadMore.vue'
import { usePagedList } from '@/composables/usePagedList'
import type { Favorite } from '@/types'

import { useRouter } from 'vue-router'

const router = useRouter()
const auth = useAuthStore()
if (!auth.isLoggedIn) {
  router.replace('/login')
}

const { items: favorites, loading, hasMore, loadingMore, failed, loadMore } = usePagedList<Favorite>(
  () => auth.user?.id ? `/users/${auth.user.id}/favorites` : null,
)

function fmt(ts: number) {
  return ts ? new Date(ts).toLocaleDateString('zh-CN') : ''
}
</script>

<style scoped></style>
