<script setup lang="ts">
// 名詞解釋頁：依分類列出所有名詞，可以即時篩選
import { computed, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { glossary, glossaryById } from '../glossary-data'

const q = ref('')
const active = ref('')

const groups = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const list = glossary.filter((g) =>
    !kw ||
    [g.term, g.full, g.zh, g.what, ...(g.match || []), ...g.uses].filter(Boolean).join(' ').toLowerCase().includes(kw)
  )
  const map = new Map<string, typeof glossary>()
  for (const g of list) {
    if (!map.has(g.group)) map.set(g.group, [])
    map.get(g.group)!.push(g)
  }
  return [...map.entries()]
})

const total = computed(() => groups.value.reduce((n, [, items]) => n + items.length, 0))

onMounted(() => {
  const hit = () => {
    active.value = decodeURIComponent(location.hash.slice(1))
  }
  hit()
  window.addEventListener('hashchange', hit)
})
</script>

<template>
  <div class="gl">
    <div class="gl-search">
      <input v-model="q" type="search" placeholder="篩選名詞，例如 jwt、攻擊、Cookie…" aria-label="篩選名詞" />
      <span class="gl-count">{{ total }} 個名詞</span>
    </div>

    <nav class="gl-index">
      <a v-for="[name] in groups" :key="name" :href="`#group-${name}`">{{ name }}</a>
    </nav>

    <section v-for="[name, items] in groups" :key="name" class="gl-group">
      <h2 :id="`group-${name}`" class="gl-group-title">{{ name }}</h2>
      <article
        v-for="g in items"
        :id="g.id"
        :key="g.id"
        class="gl-item"
        :class="{ 'is-target': active === g.id }"
      >
        <div class="gl-item-head">
          <span class="gl-item-name">{{ g.term }}</span>
          <span v-if="g.full || g.zh" class="gl-item-sub">
            {{ [g.full, g.zh].filter(Boolean).join(' · ') }}
          </span>
        </div>
        <p class="gl-item-what">{{ g.what }}</p>
        <div class="gl-item-label">應用</div>
        <ul class="gl-item-uses">
          <li v-for="u in g.uses" :key="u">{{ u }}</li>
        </ul>
        <pre v-if="g.example" class="term-card-code"><code>{{ g.example }}</code></pre>
        <div v-if="g.related?.length || g.link" class="gl-item-foot">
          <span v-if="g.related?.length" class="gl-item-related">
            <span class="gl-item-label">相關</span>
            <a v-for="r in g.related" :key="r" :href="`#${r}`">{{ glossaryById[r]?.term }}</a>
          </span>
          <a v-if="g.link" class="gl-item-link" :href="withBase(g.link)">延伸閱讀 →</a>
        </div>
      </article>
    </section>

    <p v-if="!total" class="gl-empty">找不到符合的名詞</p>
  </div>
</template>
