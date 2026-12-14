// 1a「紙本筆記」主題：暖紙底、襯線標題、寬行距；側欄分類附篇數；摘要卡含「決策速查」
import DefaultTheme from 'vitepress/theme'
import { h } from 'vue'
import NoteHeader from './components/NoteHeader.vue'
import Term from './components/Term.vue'
import GlossaryList from './components/GlossaryList.vue'
import Mermaid from './components/Mermaid.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      'doc-before': () => h(NoteHeader),
    })
  },
  enhanceApp({ app }) {
    // 筆記裡的名詞會自動變成 <Term>；名詞解釋頁用 <GlossaryList />
    app.component('Term', Term)
    app.component('GlossaryList', GlossaryList)
    app.component('Mermaid', Mermaid)
  },
}
