// 練習進度：存在瀏覽器的 localStorage（只在這台電腦、這個瀏覽器）
// 讀寫都包 try/catch：無痕模式或儲存被停用時，進度只在這次瀏覽中有效
import { reactive, watch } from 'vue'

const KEY = 'notes-practice:v1'

export interface QuestionStat {
  right: number
  wrong: number
  lastWrong: boolean // 最後一次答錯 → 在錯題本裡
  at: number
}

export interface CardStat {
  box: number // 1～5，越高代表越熟
  due: number // 下次該複習的時間（毫秒）
}

interface State {
  questions: Record<string, QuestionStat>
  cards: Record<string, CardStat>
}

function load(): State {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    if (raw) {
      const s = JSON.parse(raw)
      return { questions: s.questions || {}, cards: s.cards || {} }
    }
  } catch {}
  return { questions: {}, cards: {} }
}

let state: State | null = null

export function usePractice() {
  if (!state) {
    state = reactive(load()) as State
    if (typeof window !== 'undefined') {
      watch(
        state,
        (s) => {
          try {
            localStorage.setItem(KEY, JSON.stringify(s))
          } catch {}
        },
        { deep: true }
      )
    }
  }
  return state
}

export function recordAnswer(id: string, correct: boolean) {
  const s = usePractice()
  const q = (s.questions[id] ||= { right: 0, wrong: 0, lastWrong: false, at: 0 })
  if (correct) q.right++
  else q.wrong++
  q.lastWrong = !correct
  q.at = Date.now()
}

// 間隔重複：答對就升一格，間隔拉長；忘了就回第一格
const DAY = 24 * 60 * 60 * 1000
const INTERVAL = [0, 0, 1, 3, 7, 21] // box 1～5 對應的天數

export function rateCard(id: string, rating: 'again' | 'hard' | 'good') {
  const s = usePractice()
  const c = (s.cards[id] ||= { box: 1, due: 0 })
  if (rating === 'again') c.box = 1
  else if (rating === 'good') c.box = Math.min(5, c.box + 1)
  c.due = Date.now() + (rating === 'again' ? 0 : (INTERVAL[c.box] || 1) * DAY)
}

export function resetPractice() {
  const s = usePractice()
  s.questions = {}
  s.cards = {}
}

export function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
