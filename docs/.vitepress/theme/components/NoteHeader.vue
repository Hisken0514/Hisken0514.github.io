<script setup lang="ts">
// 筆記頁頂部：麵包屑、日期 · 預估閱讀時間 · 標籤，以及「重點摘要」卡（含決策速查）
import { computed } from 'vue'
import { useData } from 'vitepress'

const { frontmatter, page, site } = useData()

const crumbs = computed(() => {
  const parts = page.value.relativePath.split('/')
  if (parts.length < 2) return []
  const cat = frontmatter.value.category || (site.value.themeConfig.categoryNames || {})[parts[0]] || parts[0]
  const kind = parts[0] === 'pitfalls' ? '踩坑' : '筆記'
  return [cat, kind]
})

const isIndex = computed(() => page.value.relativePath.endsWith('index.md'))

const date = computed(() => {
  const d = frontmatter.value.date
  if (!d) return ''
  return typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)
})

const tags = computed<string[]>(() => frontmatter.value.tags || [])
const minutes = computed(() => frontmatter.value.readingTime as number | undefined)
const summary = computed(() => frontmatter.value.summary as string | undefined)
const decide = computed(() => (frontmatter.value.decide || []) as { q: string; a: string }[])
const decideTitle = computed(() => frontmatter.value.decideTitle || '決策速查')
</script>

<template>
  <header v-if="!isIndex && page.relativePath.includes('/')" class="note-head">
    <div v-if="crumbs.length" class="note-crumbs">
      <span>{{ crumbs[0] }}</span><span>/</span><span>{{ crumbs[1] }}</span>
    </div>
    <h1 class="note-title">{{ page.title }}</h1>
    <div class="note-meta">
      <span v-if="date">{{ date }}</span>
      <template v-if="minutes">
        <span class="dot">·</span>
        <span class="note-time">約 {{ minutes }} 分鐘讀完</span>
      </template>
      <template v-if="tags.length">
        <span class="dot">·</span>
        <span class="note-tags"><span v-for="t in tags" :key="t" class="note-tag">{{ t }}</span></span>
      </template>
    </div>

    <section v-if="summary || decide.length" class="note-summary">
      <div class="note-summary-label">重點摘要</div>
      <p v-if="summary" class="note-summary-text">{{ summary }}</p>
      <template v-if="decide.length">
        <div class="note-decide-title">{{ decideTitle }}</div>
        <div v-for="(d, i) in decide" :key="i" class="note-decide-row">
          <span class="n">{{ i + 1 }}</span>
          <span class="q">{{ d.q }}</span>
          <span class="a">{{ d.a }}</span>
        </div>
      </template>
    </section>
  </header>
</template>
