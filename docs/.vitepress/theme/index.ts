// 1a「紙本筆記」主題：暖紙底、襯線標題、寬行距；側欄分類附篇數；摘要卡含「決策速查」
import DefaultTheme from 'vitepress/theme'
import { h } from 'vue'
import NoteHeader from './components/NoteHeader.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      'doc-before': () => h(NoteHeader),
    })
  },
}
