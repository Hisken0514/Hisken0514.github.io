// markdown-it 擴充（1a 主題用）
// 1. 「## 一、標題」→ 中文數字變成強調色的大字
// 2. 開頭是 ✅ / ❌ 的文字 → 換成有顏色的 ✓ / ✕
// 3. 表格上方加一行「首欄固定 · 左右捲動看更多 →」
import type MarkdownIt from 'markdown-it'

const NUM = /^([一二三四五六七八九十]+)、\s*/

function escape(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function notesMarkdown(md: MarkdownIt) {
  md.core.ruler.push('notes-1a', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]

      // h2 的中文數字
      if (t.type === 'heading_open' && t.tag === 'h2') {
        const inline = tokens[i + 1]
        const first = inline?.children?.[0]
        if (first && first.type === 'text') {
          const m = first.content.match(NUM)
          if (m) {
            first.content = first.content.slice(m[0].length)
            const num = new state.Token('html_inline', '', 0)
            num.content = `<span class="h-num">${m[1]}<span class="h-sep">、</span></span>`
            inline.children!.unshift(num)
          }
        }
      }

      // ✅ / ❌
      if (t.type === 'inline' && t.children) {
        const children: typeof t.children = []
        for (const c of t.children) {
          if (c.type === 'text' && /^\s*(✅|❌)/.test(c.content)) {
            const yes = c.content.trimStart().startsWith('✅')
            const rest = c.content.trimStart().slice(1)
            const span = new state.Token('html_inline', '', 0)
            span.content = `<span class="${yes ? 'mark-yes' : 'mark-no'}">${yes ? '✓' : '✕'}</span>${escape(rest)}`
            children.push(span)
          } else {
            children.push(c)
          }
        }
        t.children = children
      }

      // 表格提示
      if (t.type === 'table_open') {
        const hint = new state.Token('html_block', '', 0)
        hint.content = '<div class="table-hint">首欄固定 · 左右捲動看更多 →</div>\n'
        tokens.splice(i, 0, hint)
        i++
      }
    }
  })
}
