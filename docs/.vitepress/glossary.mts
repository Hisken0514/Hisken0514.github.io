// 名詞自動連結：每一頁裡，每個名詞「第一次出現」的地方會變成 <Term>，點了跳出解釋卡
// - 不處理：標題、連結文字、程式碼、名詞解釋頁本身
// - 英文名詞要前後不是英數字或「-」才算（避免 Cookie 配到 Set-Cookie）
import type MarkdownIt from 'markdown-it'
import { glossary } from './theme/glossary-data'

interface Matcher {
  id: string
  text: string
  ascii: boolean
}

const matchers: Matcher[] = glossary
  .flatMap((g) => (g.match?.length ? g.match : [g.term]).map((text) => ({ id: g.id, text, ascii: /^[\x00-\x7f]+$/.test(text) })))
  .sort((a, b) => b.text.length - a.text.length)

const WORD = /[A-Za-z0-9_-]/

function findFirst(content: string, seen: Set<string>) {
  let best: { m: Matcher; index: number } | null = null
  for (const m of matchers) {
    if (seen.has(m.id)) continue
    let from = 0
    while (true) {
      const i = content.indexOf(m.text, from)
      if (i < 0) break
      const before = content[i - 1]
      const after = content[i + m.text.length]
      const ok = !m.ascii || ((!before || !WORD.test(before)) && (!after || !WORD.test(after)))
      if (ok) {
        if (!best || i < best.index) best = { m, index: i }
        break
      }
      from = i + 1
    }
  }
  return best
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function glossaryMarkdown(md: MarkdownIt) {
  md.core.ruler.push('glossary-terms', (state) => {
    // parseInline（例如 VitePress 推算頁面標題時）不處理
    if ((state as any).inlineMode) return
    const rel: string = (state.env as any)?.relativePath || ''
    if (rel.startsWith('glossary/') || rel === 'index.md') return
    const seen: Set<string> = ((state.env as any).__glossarySeen ||= new Set())

    let inHeading = false
    for (const block of state.tokens) {
      if (block.type === 'heading_open') inHeading = true
      if (block.type === 'heading_close') inHeading = false
      if (block.type !== 'inline' || inHeading || !block.children) continue

      const out: typeof block.children = []
      let linkDepth = 0
      for (const tok of block.children) {
        if (tok.type === 'link_open') linkDepth++
        if (tok.type === 'link_close') linkDepth--
        if (tok.type !== 'text' || linkDepth > 0) {
          out.push(tok)
          continue
        }
        // 一個 text token 裡可能有好幾個名詞，逐一切開
        let rest = tok.content
        while (rest) {
          const hit = findFirst(rest, seen)
          if (!hit) break
          seen.add(hit.m.id)
          if (hit.index > 0) {
            const t = new state.Token('text', '', 0)
            t.content = rest.slice(0, hit.index)
            out.push(t)
          }
          const word = rest.slice(hit.index, hit.index + hit.m.text.length)
          const h = new state.Token('html_inline', '', 0)
          h.content = `<Term id="${hit.m.id}">${esc(word)}</Term>`
          out.push(h)
          rest = rest.slice(hit.index + hit.m.text.length)
        }
        if (rest) {
          const t = new state.Token('text', '', 0)
          t.content = rest
          out.push(t)
        }
      }
      block.children = out
    }
  })
}
