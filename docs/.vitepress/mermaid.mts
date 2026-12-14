// ```mermaid 程式碼區塊 → <Mermaid> 元件（瀏覽器端才畫圖）
import type MarkdownIt from 'markdown-it'

export function mermaidMarkdown(md: MarkdownIt) {
  const fence = md.renderer.rules.fence!
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    if (token.info.trim().split(/\s+/)[0] === 'mermaid') {
      // 用 encodeURIComponent 避免換行與引號破壞屬性
      return `<Mermaid code="${encodeURIComponent(token.content)}" />\n`
    }
    return fence(tokens, idx, options, env, self)
  }
}
