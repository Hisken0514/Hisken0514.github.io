<script setup lang="ts">
// 在瀏覽器端用 mermaid 畫圖；跟著網站的淺色 / 深色切換重畫
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ code: string }>()
const svg = ref('')
const failed = ref('')
const id = 'mmd-' + Math.random().toString(36).slice(2)
let observer: MutationObserver | null = null

async function render() {
  try {
    const mermaid = (await import('mermaid')).default
    const dark = document.documentElement.classList.contains('dark')
    mermaid.initialize({
      startOnLoad: false,
      theme: dark ? 'dark' : 'neutral',
      securityLevel: 'strict',
      fontFamily: 'inherit',
    })
    const out = await mermaid.render(id, decodeURIComponent(props.code))
    svg.value = out.svg
    failed.value = ''
  } catch (e: any) {
    failed.value = String(e?.message || e)
  }
}

onMounted(() => {
  render()
  observer = new MutationObserver(render)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="mermaid-box">
    <div v-if="svg" v-html="svg" />
    <pre v-else-if="failed" class="mermaid-err">{{ failed }}</pre>
    <div v-else class="mermaid-loading">圖表載入中…</div>
  </div>
</template>

<style scoped>
.mermaid-box {
  margin: 1.2em 0;
  padding: 16px;
  overflow-x: auto;
  text-align: center;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
}
.mermaid-box :deep(svg) {
  max-width: 100%;
  height: auto;
}
.mermaid-loading {
  color: var(--vp-c-text-3);
  font-size: 0.9em;
}
.mermaid-err {
  text-align: left;
  white-space: pre-wrap;
  color: var(--vp-c-danger-1);
}
</style>
