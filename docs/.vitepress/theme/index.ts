// 1a「紙本筆記」主題：暖紙底、襯線標題、寬行距；側欄分類附篇數；摘要卡含「決策速查」
import DefaultTheme from 'vitepress/theme'
import { h } from 'vue'
import NoteHeader from './components/NoteHeader.vue'
import Term from './components/Term.vue'
import GlossaryList from './components/GlossaryList.vue'
import Mermaid from './components/Mermaid.vue'
import NoteQuiz from './components/NoteQuiz.vue'
import PracticeApp from './components/PracticeApp.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      'doc-before': () => h(NoteHeader),
      'doc-footer-before': () => h(NoteQuiz), // 本篇小測驗（有題目的筆記才會出現，放在上一篇 / 下一篇之前）
    })
  },
  enhanceApp({ app }) {
    // 筆記裡的名詞會自動變成 <Term>；名詞解釋頁用 <GlossaryList />
    app.component('Term', Term)
    app.component('GlossaryList', GlossaryList)
    app.component('Mermaid', Mermaid)
    app.component('PracticeApp', PracticeApp)
  },
}
