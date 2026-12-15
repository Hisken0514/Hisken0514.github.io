<script setup lang="ts">
// 筆記最下面的「本篇小測驗」：這篇有題目才出現
import { computed, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { quizByNote } from '../quiz-data'
import QuizCard from './QuizCard.vue'

const { page } = useData()
const path = computed(() => '/' + page.value.relativePath.replace(/(index)?\.md$/, ''))
const questions = computed(() => quizByNote(path.value))

const open = ref(false)
const round = ref(0)
const answered = ref(0)
const right = ref(0)

function onAnswered(ok: boolean) {
  answered.value++
  if (ok) right.value++
}
function retry() {
  round.value++
  answered.value = 0
  right.value = 0
}
</script>

<template>
  <section v-if="questions.length" class="nq">
    <button type="button" class="nq-head" :aria-expanded="open" @click="open = !open">
      <span class="nq-label">本篇小測驗</span>
      <span class="nq-title">讀完了嗎？用 {{ questions.length }} 題確認一下</span>
      <span class="nq-toggle">{{ open ? '收起' : '開始' }}</span>
    </button>
    <div v-if="open" class="nq-body">
      <QuizCard
        v-for="(q, i) in questions"
        :key="q.id + '-' + round"
        :question="q"
        :index="i + 1"
        @answered="onAnswered"
      />
      <div v-if="answered === questions.length" class="nq-result">
        <span>答對 <strong>{{ right }}</strong> / {{ questions.length }} 題</span>
        <span class="nq-actions">
          <button type="button" class="pr-btn" @click="retry">再做一次</button>
          <a class="pr-btn pr-btn-ghost" :href="withBase('/practice/')">去練習區 →</a>
        </span>
      </div>
    </div>
  </section>
</template>
