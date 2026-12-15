<script setup lang="ts">
// 單一題目：選項打亂順序，答完顯示對錯與解析
import { computed, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import type { QuizQuestion } from '../quiz-data'
import { recordAnswer, shuffle } from '../practice-store'

const props = defineProps<{
  question: QuizQuestion
  noteTitle?: string
  showSource?: boolean
  index?: number
}>()
const emit = defineEmits<{ answered: [correct: boolean] }>()

const order = ref<number[]>([])
const picked = ref<number | null>(null)

function init() {
  order.value = shuffle(props.question.options.map((_, i) => i))
  picked.value = null
}
init()
watch(() => props.question.id, init)

const done = computed(() => picked.value !== null)
const correct = computed(() => picked.value === props.question.answer)
const letters = ['A', 'B', 'C', 'D', 'E']

function pick(i: number) {
  if (done.value) return
  picked.value = i
  recordAnswer(props.question.id, i === props.question.answer)
  emit('answered', i === props.question.answer)
}

function state(i: number) {
  if (!done.value) return ''
  if (i === props.question.answer) return 'is-right'
  if (i === picked.value) return 'is-wrong'
  return 'is-dim'
}
</script>

<template>
  <div class="qz">
    <p class="qz-q">
      <span v-if="index" class="qz-n">{{ index }}</span>{{ question.q }}
    </p>
    <div class="qz-opts" role="group" :aria-label="question.q">
      <button
        v-for="(oi, k) in order"
        :key="oi"
        type="button"
        class="qz-opt"
        :class="state(oi)"
        :disabled="done"
        @click="pick(oi)"
      >
        <span class="qz-letter">{{ letters[k] }}</span>
        <span class="qz-text">{{ question.options[oi] }}</span>
        <span v-if="done && oi === question.answer" class="qz-mark">✓</span>
        <span v-else-if="done && oi === picked" class="qz-mark">✕</span>
      </button>
    </div>
    <div v-if="done" class="qz-explain" :class="correct ? 'ok' : 'ng'">
      <strong>{{ correct ? '答對了' : '答錯了' }}</strong>
      <span>{{ question.explain }}</span>
      <a v-if="showSource" class="qz-src" :href="withBase(question.note)">出自：{{ noteTitle || question.note }} →</a>
    </div>
  </div>
</template>
