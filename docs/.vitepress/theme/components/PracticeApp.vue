<script setup lang="ts">
// 練習區：測驗、名詞卡、錯題本
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { quiz, type QuizQuestion } from '../quiz-data'
import { glossary } from '../glossary-data'
import { usePractice, rateCard, resetPractice, shuffle } from '../practice-store'
import QuizCard from './QuizCard.vue'

const { theme } = useData()
const store = usePractice()
const mounted = ref(false)
onMounted(() => (mounted.value = true))

const noteTitles = computed<Record<string, string>>(() => theme.value.noteTitles || {})
const catNames = computed<Record<string, string>>(() => theme.value.categoryNames || {})
const topicOf = (q: QuizQuestion) => catNames.value[q.note.split('/')[1]] || '其他'

type Tab = 'quiz' | 'cards' | 'wrong'
const tab = ref<Tab>('quiz')

// ───────── 統計 ─────────
const stats = computed(() => {
  const qs = Object.entries(store.questions).filter(([id]) => quiz.some((q) => q.id === id))
  const right = qs.reduce((n, [, s]) => n + s.right, 0)
  const total = qs.reduce((n, [, s]) => n + s.right + s.wrong, 0)
  return {
    done: qs.length,
    rate: total ? Math.round((right / total) * 100) : 0,
    wrong: qs.filter(([, s]) => s.lastWrong).length,
    mastered: Object.values(store.cards).filter((c) => c.box >= 4).length,
  }
})

// ───────── 測驗 ─────────
const topics = computed(() => {
  const m = new Map<string, number>()
  for (const q of quiz) m.set(topicOf(q), (m.get(topicOf(q)) || 0) + 1)
  return [...m.entries()]
})
const pickedTopics = ref<string[]>([])
const count = ref(10)
const session = ref<QuizQuestion[]>([])
const idx = ref(0)
const sessionRight = ref(0)
const sessionWrong = ref<QuizQuestion[]>([])
const answeredCurrent = ref(false)
const finished = ref(false)

const pool = computed(() =>
  pickedTopics.value.length ? quiz.filter((q) => pickedTopics.value.includes(topicOf(q))) : quiz
)

function toggleTopic(t: string) {
  const i = pickedTopics.value.indexOf(t)
  if (i >= 0) pickedTopics.value.splice(i, 1)
  else pickedTopics.value.push(t)
}

function start(list: QuizQuestion[]) {
  session.value = list
  idx.value = 0
  sessionRight.value = 0
  sessionWrong.value = []
  answeredCurrent.value = false
  finished.value = false
}
function startQuiz() {
  // 答錯過、沒做過的優先，其餘隨機
  const weighted = shuffle(pool.value).sort((a, b) => weight(b) - weight(a))
  start(shuffle(weighted.slice(0, count.value === 0 ? weighted.length : count.value)))
}
function weight(q: QuizQuestion) {
  const s = store.questions[q.id]
  if (!s) return 1
  return s.lastWrong ? 2 : 0
}
function onAnswered(ok: boolean) {
  answeredCurrent.value = true
  const q = session.value[idx.value]
  if (ok) sessionRight.value++
  else sessionWrong.value.push(q)
}
function next() {
  if (idx.value < session.value.length - 1) {
    idx.value++
    answeredCurrent.value = false
  } else {
    finished.value = true
  }
}
function quitQuiz() {
  session.value = []
  finished.value = false
}

// ───────── 名詞卡 ─────────
const groups = computed(() => [...new Set(glossary.map((g) => g.group))])
const cardGroup = ref('')
const flipped = ref(false)
const reviewAll = ref(false)
const sessionCards = ref<string[]>([])
const cardIdx = ref(0)

const groupTerms = computed(() => glossary.filter((g) => !cardGroup.value || g.group === cardGroup.value))
const dueCount = computed(() => groupTerms.value.filter((g) => (store.cards[g.id]?.due || 0) <= Date.now()).length)

function buildDeck() {
  const now = Date.now()
  const list = reviewAll.value ? groupTerms.value : groupTerms.value.filter((g) => (store.cards[g.id]?.due || 0) <= now)
  // 沒看過的和不熟的排前面
  sessionCards.value = shuffle(list)
    .sort((a, b) => (store.cards[a.id]?.box || 0) - (store.cards[b.id]?.box || 0))
    .map((g) => g.id)
  cardIdx.value = 0
  flipped.value = false
}
const currentCard = computed(() => glossary.find((g) => g.id === sessionCards.value[cardIdx.value]))

function rate(r: 'again' | 'hard' | 'good') {
  const id = sessionCards.value[cardIdx.value]
  if (!id) return
  rateCard(id, r)
  if (r === 'again') sessionCards.value.push(id) // 忘了的這輪稍後再出現一次
  cardIdx.value++
  flipped.value = false
}
function chooseGroup(g: string) {
  cardGroup.value = g
  reviewAll.value = false
  buildDeck()
}

// ───────── 錯題本 ─────────
const wrongList = computed(() =>
  quiz
    .filter((q) => store.questions[q.id]?.lastWrong)
    .sort((a, b) => (store.questions[b.id]?.at || 0) - (store.questions[a.id]?.at || 0))
)
function practiceWrong() {
  tab.value = 'quiz'
  start(shuffle(wrongList.value))
}
function practiceSessionWrong() {
  start(shuffle(sessionWrong.value))
}

// ───────── 重設 ─────────
const confirmReset = ref(false)
function doReset() {
  if (!confirmReset.value) {
    confirmReset.value = true
    setTimeout(() => (confirmReset.value = false), 4000)
    return
  }
  resetPractice()
  confirmReset.value = false
  buildDeck()
}

// ───────── 鍵盤 ─────────
function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement)?.closest('input, textarea')) return
  if (tab.value === 'cards' && currentCard.value) {
    if (e.key === ' ') {
      e.preventDefault()
      flipped.value = !flipped.value
    } else if (flipped.value && e.key === '1') rate('again')
    else if (flipped.value && e.key === '2') rate('hard')
    else if (flipped.value && e.key === '3') rate('good')
  }
  if (tab.value === 'quiz' && session.value.length && answeredCurrent.value && e.key === 'Enter') next()
}
onMounted(() => {
  buildDeck()
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

function switchTab(t: Tab) {
  tab.value = t
  if (t === 'cards' && !currentCard.value) buildDeck()
}
</script>

<template>
  <div class="pr">
    <!-- 統計 -->
    <div class="pr-stats">
      <div><span class="v">{{ quiz.length }}</span><span class="l">題庫題數</span></div>
      <div><span class="v">{{ mounted ? stats.done : 0 }}</span><span class="l">做過的題目</span></div>
      <div><span class="v">{{ mounted ? stats.rate : 0 }}<small>%</small></span><span class="l">正確率</span></div>
      <div><span class="v">{{ mounted ? stats.mastered : 0 }}<small> / {{ glossary.length }}</small></span><span class="l">熟記的名詞</span></div>
    </div>

    <!-- 分頁 -->
    <div class="pr-tabs" role="tablist">
      <button role="tab" :aria-selected="tab === 'quiz'" :class="{ on: tab === 'quiz' }" @click="switchTab('quiz')">測驗</button>
      <button role="tab" :aria-selected="tab === 'cards'" :class="{ on: tab === 'cards' }" @click="switchTab('cards')">名詞卡</button>
      <button role="tab" :aria-selected="tab === 'wrong'" :class="{ on: tab === 'wrong' }" @click="switchTab('wrong')">
        錯題本<span v-if="mounted && stats.wrong" class="pr-badge">{{ stats.wrong }}</span>
      </button>
    </div>

    <!-- ═════════ 測驗 ═════════ -->
    <section v-if="tab === 'quiz'" class="pr-panel">
      <!-- 設定 -->
      <template v-if="!session.length">
        <div class="pr-label">選擇主題（不選就是全部）</div>
        <div class="pr-chips">
          <button
            v-for="[t, n] in topics"
            :key="t"
            type="button"
            class="pr-chip"
            :class="{ on: pickedTopics.includes(t) }"
            @click="toggleTopic(t)"
          >{{ t }} <span>{{ n }}</span></button>
        </div>
        <div class="pr-label">題數</div>
        <div class="pr-chips">
          <button v-for="n in [5, 10, 20, 0]" :key="n" type="button" class="pr-chip" :class="{ on: count === n }" @click="count = n">
            {{ n === 0 ? `全部（${pool.length}）` : `${n} 題` }}
          </button>
        </div>
        <p class="pr-hint">答錯過和還沒做過的題目會優先出現。</p>
        <button type="button" class="pr-btn pr-btn-lg" :disabled="!pool.length" @click="startQuiz">開始測驗</button>
      </template>

      <!-- 作答中 -->
      <template v-else-if="!finished">
        <div class="pr-progress">
          <span>第 {{ idx + 1 }} / {{ session.length }} 題 · {{ topicOf(session[idx]) }}</span>
          <button type="button" class="pr-link" @click="quitQuiz">結束</button>
        </div>
        <div class="pr-bar"><i :style="{ width: ((idx + (answeredCurrent ? 1 : 0)) / session.length) * 100 + '%' }" /></div>
        <QuizCard
          :key="session[idx].id + '-' + idx"
          :question="session[idx]"
          :note-title="noteTitles[session[idx].note]"
          show-source
          @answered="onAnswered"
        />
        <div class="pr-next">
          <button v-if="answeredCurrent" type="button" class="pr-btn" @click="next">
            {{ idx < session.length - 1 ? '下一題' : '看結果' }} <kbd>Enter</kbd>
          </button>
        </div>
      </template>

      <!-- 結果 -->
      <template v-else>
        <div class="pr-result">
          <div class="pr-score">{{ sessionRight }}<small> / {{ session.length }}</small></div>
          <p>
            {{ sessionRight === session.length ? '全對！' : sessionRight / session.length >= 0.7 ? '不錯，再把錯的看一次就更穩了。' : '多複習幾次，錯的題目都已經放進錯題本。' }}
          </p>
          <div v-if="sessionWrong.length" class="pr-wronglist">
            <div class="pr-label">這次答錯的題目</div>
            <a v-for="q in sessionWrong" :key="q.id" :href="withBase(q.note)">{{ q.q }}<span>{{ noteTitles[q.note] }} →</span></a>
          </div>
          <div class="pr-actions">
            <button v-if="sessionWrong.length" type="button" class="pr-btn" @click="practiceSessionWrong">只練答錯的 {{ sessionWrong.length }} 題</button>
            <button type="button" class="pr-btn pr-btn-ghost" @click="startQuiz">再來一輪</button>
            <button type="button" class="pr-btn pr-btn-ghost" @click="quitQuiz">換主題</button>
          </div>
        </div>
      </template>
    </section>

    <!-- ═════════ 名詞卡 ═════════ -->
    <section v-else-if="tab === 'cards'" class="pr-panel">
      <div class="pr-chips">
        <button type="button" class="pr-chip" :class="{ on: !cardGroup }" @click="chooseGroup('')">全部</button>
        <button v-for="g in groups" :key="g" type="button" class="pr-chip" :class="{ on: cardGroup === g }" @click="chooseGroup(g)">{{ g }}</button>
      </div>

      <template v-if="mounted && currentCard">
        <div class="pr-progress">
          <span>{{ cardIdx + 1 }} / {{ sessionCards.length }}</span>
          <span class="pr-boxes" :title="`熟悉度 ${store.cards[currentCard.id]?.box || 0} / 5`">
            <i v-for="n in 5" :key="n" :class="{ on: n <= (store.cards[currentCard.id]?.box || 0) }" />
          </span>
        </div>
        <button type="button" class="fc" :class="{ flipped }" :aria-label="flipped ? '翻回正面' : '翻到背面看解釋'" @click="flipped = !flipped">
          <div v-if="!flipped" class="fc-front">
            <span class="fc-group">{{ currentCard.group }}</span>
            <span class="fc-term">{{ currentCard.term }}</span>
            <span v-if="currentCard.full || currentCard.zh" class="fc-sub">{{ [currentCard.full, currentCard.zh].filter(Boolean).join(' · ') }}</span>
            <span class="fc-hint">先想想它是什麼、用在哪，再點一下翻面 <kbd>空白鍵</kbd></span>
          </div>
          <div v-else class="fc-back">
            <span class="fc-term sm">{{ currentCard.term }}</span>
            <p class="fc-what">{{ currentCard.what }}</p>
            <div class="pr-label">應用</div>
            <ul><li v-for="u in currentCard.uses" :key="u">{{ u }}</li></ul>
            <pre v-if="currentCard.example" class="term-card-code"><code>{{ currentCard.example }}</code></pre>
          </div>
        </button>
        <div v-if="flipped" class="fc-rate">
          <button type="button" class="r again" @click="rate('again')">忘了<kbd>1</kbd></button>
          <button type="button" class="r hard" @click="rate('hard')">有點模糊<kbd>2</kbd></button>
          <button type="button" class="r good" @click="rate('good')">記得<kbd>3</kbd></button>
        </div>
        <p v-else class="pr-hint center">
          <a v-if="currentCard.link" :href="withBase(currentCard.link)">相關筆記 →</a>
        </p>
      </template>

      <div v-else-if="mounted" class="pr-empty">
        <p class="big">這一組今天都複習完了 🎉</p>
        <p>記得的卡片會隔幾天再出現，越熟間隔越長。</p>
        <button type="button" class="pr-btn pr-btn-ghost" @click="reviewAll = true; buildDeck()">全部再看一次（{{ groupTerms.length }} 張）</button>
      </div>
      <p v-if="mounted" class="pr-hint">這一組還有 {{ dueCount }} 張待複習 · 熟悉度 5 格滿代表很熟</p>
    </section>

    <!-- ═════════ 錯題本 ═════════ -->
    <section v-else class="pr-panel">
      <template v-if="mounted && wrongList.length">
        <div class="pr-progress">
          <span>{{ wrongList.length }} 題答錯，答對就會從這裡移除</span>
          <button type="button" class="pr-btn" @click="practiceWrong">全部重練</button>
        </div>
        <div class="pr-wronglist">
          <a v-for="q in wrongList" :key="q.id" :href="withBase(q.note)">
            {{ q.q }}
            <span>{{ topicOf(q) }} · {{ noteTitles[q.note] }} →</span>
          </a>
        </div>
      </template>
      <div v-else class="pr-empty">
        <p class="big">錯題本是空的</p>
        <p>做測驗時答錯的題目會自動收進來。</p>
        <button type="button" class="pr-btn" @click="switchTab('quiz')">去做測驗</button>
      </div>
    </section>

    <div class="pr-foot">
      <span>進度只存在這個瀏覽器（localStorage），換電腦或清除瀏覽資料就會重來。</span>
      <button type="button" class="pr-link" @click="doReset">{{ confirmReset ? '確定要清除？再按一次' : '清除練習紀錄' }}</button>
    </div>
  </div>
</template>
