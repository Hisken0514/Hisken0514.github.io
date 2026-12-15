// 依照 docs/ 底下的資料夾自動產生側邊欄
// - 每個資料夾 = 一個分類（可以巢狀）
// - 資料夾裡的 index.md：title 當分類名稱、description 當分類說明、order 控制排序
// - 筆記標題讀 frontmatter 的 title，沒有就讀第一個 # 標題，再沒有就用檔名
// - 分類名稱旁邊會自動顯示篇數
import fs from 'node:fs'
import path from 'node:path'
import type { DefaultTheme } from 'vitepress'

const IGNORE = new Set(['.vitepress', 'public', 'node_modules'])

interface Meta {
  title: string
  order: number
  description: string
}

type Item = DefaultTheme.SidebarItem & { order: number; count: number; sortText: string }

function readMeta(file: string, fallback: string): Meta {
  const src = fs.readFileSync(file, 'utf-8')
  let title = ''
  let order = 999
  let description = ''
  const fm = src.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (fm) {
    const t = fm[1].match(/^title:\s*["']?(.+?)["']?\s*$/m)
    const o = fm[1].match(/^order:\s*(-?\d+)/m)
    const d = fm[1].match(/^description:\s*["']?(.+?)["']?\s*$/m)
    if (t) title = t[1]
    if (o) order = Number(o[1])
    if (d) description = d[1]
  }
  if (!title) {
    const h = src.match(/^#\s+(.+)$/m)
    if (h) title = h[1].trim()
  }
  return { title: title || fallback, order, description }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function sortItems(items: Item[]) {
  return items.sort((a, b) => a.order - b.order || a.sortText.localeCompare(b.sortText, 'zh-Hant'))
}

function walk(dir: string, base: string): Item[] {
  const items: Item[] = []
  for (const name of fs.readdirSync(dir)) {
    if (IGNORE.has(name) || name.startsWith('.') || name.startsWith('_')) continue
    const full = path.join(dir, name)
    const rel = path.posix.join(base, name)
    if (fs.statSync(full).isDirectory()) {
      const children = walk(full, rel)
      const indexFile = path.join(full, 'index.md')
      const hasIndex = fs.existsSync(indexFile)
      if (!children.length && !hasIndex) continue
      const meta = hasIndex ? readMeta(indexFile, name) : { title: name, order: 999, description: '' }
      const count = children.reduce((n, c) => n + c.count, 0)
      items.push({
        text:
          `<span class="cat-head"><span>${esc(meta.title)}</span>${count ? `<span class="cat-count">${count}</span>` : ''}</span>` +
          (meta.description ? `<span class="cat-desc">${esc(meta.description)}</span>` : ''),
        sortText: meta.title,
        order: meta.order,
        count,
        link: hasIndex ? `/${rel}/` : undefined,
        items: children,
      })
    } else if (name.endsWith('.md') && name !== 'index.md') {
      const meta = readMeta(full, name.replace(/\.md$/, ''))
      items.push({
        text: meta.title,
        sortText: meta.title,
        order: meta.order,
        count: 1,
        link: `/${rel.replace(/\.md$/, '')}`,
      })
    }
  }
  return sortItems(items)
}

export function generateSidebar(docsDir: string): DefaultTheme.SidebarItem[] {
  const strip = (items: Item[]): DefaultTheme.SidebarItem[] =>
    items.map(({ order, count, sortText, items: children, ...rest }) =>
      children ? { ...rest, items: strip(children as Item[]) } : rest
    )
  return strip(walk(docsDir, ''))
}

// 資料夾名稱 → 分類中文名（給麵包屑用）
export function categoryNames(docsDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of fs.readdirSync(docsDir)) {
    const indexFile = path.join(docsDir, name, 'index.md')
    if (!IGNORE.has(name) && fs.existsSync(indexFile)) out[name] = readMeta(indexFile, name).title
  }
  return out
}

// 所有筆記的路徑 → 標題（練習區顯示「出自哪篇筆記」用）
export function noteTitles(docsDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walkDir = (dir: string, base: string) => {
    for (const name of fs.readdirSync(dir)) {
      if (IGNORE.has(name) || name.startsWith('.')) continue
      const full = path.join(dir, name)
      const rel = path.posix.join(base, name)
      if (fs.statSync(full).isDirectory()) walkDir(full, rel)
      else if (name.endsWith('.md') && name !== 'index.md') out['/' + rel.replace(/\.md$/, '')] = readMeta(full, name).title
    }
  }
  walkDir(docsDir, '')
  return out
}
