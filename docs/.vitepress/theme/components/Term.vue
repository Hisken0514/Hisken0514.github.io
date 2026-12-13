<script setup lang="ts">
// 可點的名詞：點一下跳出解釋卡（桌機在名詞旁邊、手機從下方滑出）
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { glossaryById } from '../glossary-data'

const props = defineProps<{ id: string }>()
const term = computed(() => glossaryById[props.id])
const related = computed(() => (term.value?.related || []).map((r) => glossaryById[r]).filter(Boolean))

const open = ref(false)
const mounted = ref(false)
const anchor = ref<HTMLElement | null>(null)
const card = ref<HTMLElement | null>(null)
const pos = ref<{ top: number; left: number; above: boolean }>({ top: 0, left: 0, above: false })
const isMobile = ref(false)

// 同一時間只開一張卡
const bus = typeof window !== 'undefined' ? ((window as any).__termBus ||= new EventTarget()) : null

function place() {
  if (!anchor.value) return
  isMobile.value = window.innerWidth < 640
  if (isMobile.value) return
  const r = anchor.value.getBoundingClientRect()
  const w = 380
  const h = card.value?.offsetHeight || 320
  const left = Math.min(Math.max(12, r.left), window.innerWidth - w - 12)
  const above = r.bottom + h + 12 > window.innerHeight && r.top - h - 12 > 0
  pos.value = { left, top: above ? r.top - h - 8 : r.bottom + 8, above }
}

async function toggle(e: Event) {
  e.preventDefault()
  e.stopPropagation()
  if (open.value) return close()
  bus?.dispatchEvent(new CustomEvent('open', { detail: anchor.value }))
  open.value = true
  place()
  await nextTick()
  place()
  card.value?.focus()
}

function close() {
  open.value = false
}

function onDoc(e: Event) {
  if (!open.value) return
  const t = e.target as Node
  if (card.value?.contains(t) || anchor.value?.contains(t)) return
  close()
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}
function onOther(e: Event) {
  if ((e as CustomEvent).detail !== anchor.value) close()
}
function onScroll() {
  if (open.value && !isMobile.value) place()
}

onMounted(() => {
  mounted.value = true
  document.addEventListener('click', onDoc)
  document.addEventListener('keydown', onKey)
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll)
  bus?.addEventListener('open', onOther)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDoc)
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('resize', onScroll)
  bus?.removeEventListener('open', onOther)
})
</script>

<template>
  <button
    v-if="term"
    ref="anchor"
    type="button"
    class="term"
    :class="{ 'is-open': open }"
    :aria-expanded="open"
    :aria-label="`查看「${term.term}」的解釋`"
    @click="toggle"
  ><slot /></button>
  <span v-else><slot /></span>

  <Teleport v-if="mounted && term" to="body">
    <Transition name="term-pop">
      <div v-if="open" class="term-layer" :class="{ mobile: isMobile }">
        <div v-if="isMobile" class="term-backdrop" @click="close" />
        <div
          ref="card"
          class="term-card"
          role="dialog"
          tabindex="-1"
          :aria-label="term.term"
          :style="isMobile ? undefined : { top: pos.top + 'px', left: pos.left + 'px' }"
        >
          <div class="term-card-head">
            <div>
              <div class="term-card-name">{{ term.term }}</div>
              <div v-if="term.full || term.zh" class="term-card-sub">
                <span v-if="term.full">{{ term.full }}</span>
                <span v-if="term.full && term.zh"> · </span>
                <span v-if="term.zh">{{ term.zh }}</span>
              </div>
            </div>
            <button type="button" class="term-card-close" aria-label="關閉" @click="close">✕</button>
          </div>

          <p class="term-card-what">{{ term.what }}</p>

          <div class="term-card-label">應用</div>
          <ul class="term-card-uses">
            <li v-for="u in term.uses" :key="u">{{ u }}</li>
          </ul>

          <pre v-if="term.example" class="term-card-code"><code>{{ term.example }}</code></pre>

          <div v-if="related.length" class="term-card-related">
            <span class="term-card-label">相關</span>
            <a v-for="r in related" :key="r.id" :href="withBase(`/glossary/#${r.id}`)">{{ r.term }}</a>
          </div>

          <div class="term-card-foot">
            <a :href="withBase(`/glossary/#${term.id}`)">在名詞解釋頁查看</a>
            <a v-if="term.link" :href="withBase(term.link)">延伸閱讀 →</a>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
