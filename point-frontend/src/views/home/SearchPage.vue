<template>
  <div>
    <h1 class="text-h5 mb-4">搜索结果: {{ query }}</h1>
    <v-card v-for="t in topics" :key="t.id" class="mb-3" @click="$router.push(`/topics/${t.id}`)">
      <v-card-item>
        <v-card-title class="text-body-1">{{ t.title }}</v-card-title>
        <v-card-subtitle>
          {{ t.user?.nickname
          }}<span style="font-size: 11px; color: var(--paper-text2)">@{{ t.user?.username }}</span> ·
          {{ formatTime(t.createTime) }}
          <span class="ml-2">评论 {{ t.commentCount }}</span>
        </v-card-subtitle>
      </v-card-item>
    </v-card>
    <div v-if="topics.length === 0 && !loading && !failed" class="text-center py-8 text-grey">没有找到相关帖子</div>
    <v-progress-circular v-if="loading" indeterminate class="d-block mx-auto mt-8" />
    <LoadMore :has-more="hasMore || failed" :loading="loadingMore" :label="failed ? '重试加载' : undefined" @load-more="loadMore" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import LoadMore from '@/components/LoadMore.vue'
import { usePagedList } from '@/composables/usePagedList'
import type { Topic } from '@/types'

const route = useRoute()
const query = computed(() => typeof route.query.q === 'string' ? route.query.q : '')
const { items: topics, loading, hasMore, loadingMore, failed, loadMore } = usePagedList<Topic>(
  () => query.value ? `/topics/search?q=${encodeURIComponent(query.value)}` : null,
)

function formatTime(ts: number) {
  return ts ? new Date(ts).toLocaleDateString('zh-CN') : ''
}
</script>
