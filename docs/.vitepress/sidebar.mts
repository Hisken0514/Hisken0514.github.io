// 依照 docs/ 底下的資料夾自動產生側邊欄
// - 每個資料夾 = 一個分類（可以巢狀）
// - 資料夾裡的 index.md 的 title 會當作分類名稱，沒有的話就用資料夾名稱
// - 筆記標題讀 frontmatter 的 title，沒有就讀第一個 # 標題，再沒有就用檔名
// - frontmatter 的 order 可以控制排序（數字小的在前），沒設就照標題排
import fs from 'node:fs'
import path from 'node:path'
import type { DefaultTheme } from 'vitepress'

const IGNORE = new Set(['.vitepress', 'public', 'node_modules'])

interface Meta {
  title: string
  order: number
}

function readMeta(file: string, fallback: string): Meta {
  const src = fs.readFileSync(file, 'utf-8')
  let title = ''
  let order = 999
  const fm = src.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (fm) {
    const t = fm[1].match(/^title:\s*["']?(.+?)["']?\s*$/m)
    const o = fm[1].match(/^order:\s*(-?\d+)/m)
    if (t) title = t[1]
    if (o) order = Number(o[1])
  }
  if (!title) {
    const h = src.match(/^#\s+(.+)$/m)
    if (h) title = h[1].trim()
  }
  return { title: title || fallback, order }
}

function sortItems<T extends { order: number; text: string }>(items: T[]) {
  return items.sort((a, b) => a.order - b.order || a.text.localeCompare(b.text, 'zh-Hant'))
}

function walk(dir: string, base: string): (DefaultTheme.SidebarItem & { order: number })[] {
  const items: (DefaultTheme.SidebarItem & { order: number })[] = []
  for (const name of fs.readdirSync(dir)) {
    if (IGNORE.has(name) || name.startsWith('.') || name.startsWith('_')) continue
    const full = path.join(dir, name)
    const rel = path.posix.join(base, name)
    if (fs.statSync(full).isDirectory()) {
      const children = walk(full, rel)
      const indexFile = path.join(full, 'index.md')
      const meta = fs.existsSync(indexFile) ? readMeta(indexFile, name) : { title: name, order: 999 }
      if (!children.length && !fs.existsSync(indexFile)) continue
      items.push({
        text: meta.title,
        order: meta.order,
        link: fs.existsSync(indexFile) ? `/${rel}/` : undefined,
        collapsed: false,
        items: children,
      })
    } else if (name.endsWith('.md') && name !== 'index.md') {
      const meta = readMeta(full, name.replace(/\.md$/, ''))
      items.push({ text: meta.title, order: meta.order, link: `/${rel.replace(/\.md$/, '')}` })
    }
  }
  return sortItems(items)
}

export function generateSidebar(docsDir: string): DefaultTheme.SidebarItem[] {
  return walk(docsDir, '')
}
