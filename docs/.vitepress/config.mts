import { defineConfig } from 'vitepress'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateSidebar, categoryNames, noteTitles } from './sidebar.mts'
import { notesMarkdown } from './markdown.mts'
import { glossaryMarkdown } from './glossary.mts'
import { mermaidMarkdown } from './mermaid.mts'
import { glossary } from './theme/glossary-data'

// 名詞解釋頁的內容是元件產生的，搜尋索引抓不到；這裡另外產生一份給搜尋用
const glossarySearchText = glossary
  .map((g) =>
    [
      `## ${g.term} {#${g.id}}`,
      [g.full, g.zh, g.group, ...(g.match || [])].filter(Boolean).join(' · '),
      g.what,
      ...g.uses.map((u) => `- ${u}`),
    ].join('\n\n')
  )
  .join('\n\n')

const docsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 部署到 GitHub Pages 時，GitHub Actions 會自動帶入 BASE；本機開發時是 '/'
const base = process.env.BASE || '/'

export default defineConfig({
  lang: 'zh-Hant',
  title: '學習筆記',
  description: '學習筆記與踩坑紀錄',
  base,
  cleanUrls: true,
  lastUpdated: true,

  head: [
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    [
      'link',
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@600;700&family=JetBrains+Mono:wght@400;500&display=swap',
      },
    ],
  ],

  markdown: {
    lineNumbers: true,
    config: (md) => {
      notesMarkdown(md)
      glossaryMarkdown(md) // 名詞自動連結
      mermaidMarkdown(md) // mermaid 圖表
    },
  },

  // 預估閱讀時間：中文約每分鐘 400 字，英文約每分鐘 200 字
  async transformPageData(pageData, { siteConfig }) {
    if (!pageData.relativePath.includes('/') || pageData.relativePath.endsWith('index.md')) return
    const fs = await import('node:fs')
    const src = fs.readFileSync(path.join(siteConfig.srcDir, pageData.relativePath), 'utf-8')
    const body = src.replace(/^---[\s\S]*?---/, '').replace(/```[\s\S]*?```/g, ' ')
    const cjk = (body.match(/[一-鿿]/g) || []).length
    const words = (body.replace(/[一-鿿]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length
    pageData.frontmatter.readingTime = Math.max(1, Math.round(cjk / 400 + words / 200))
  },

  themeConfig: {
    nav: [
      { text: '首頁', link: '/' },
      { text: '前端', link: '/frontend/', activeMatch: '^/frontend/' },
      { text: '工具', link: '/tools/', activeMatch: '^/tools/' },
      { text: '部署', link: '/devops/', activeMatch: '^/devops/' },
      { text: '語言', link: '/languages/', activeMatch: '^/languages/' },
      { text: '資料庫', link: '/database/', activeMatch: '^/database/' },
      { text: 'VR', link: '/xr/', activeMatch: '^/xr/' },
      { text: 'AI', link: '/ai/', activeMatch: '^/ai/' },
      { text: '練習', link: '/practice/', activeMatch: '^/practice/' },
      { text: '踩坑紀錄', link: '/pitfalls/', activeMatch: '^/pitfalls/' },
      { text: '名詞解釋', link: '/glossary/', activeMatch: '^/glossary/' },
    ],

    // 側邊欄依資料夾自動產生，新增資料夾或 md 檔就會出現
    sidebar: generateSidebar(docsDir),
    // 給筆記頁麵包屑用的分類名稱
    categoryNames: categoryNames(docsDir),
    noteTitles: noteTitles(docsDir),

    // 內建全文搜尋（不需要任何帳號或外部服務）
    search: {
      provider: 'local',
      options: {
        _render(src, env, md) {
          let html = md.render(src, env)
          if (env.relativePath === 'glossary/index.md') html += md.render(glossarySearchText, env)
          return html
        },
        // 中文沒有空格分詞，改成「前綴比對 + 容錯」讓部分關鍵字也找得到
        miniSearch: {
          searchOptions: { prefix: true, fuzzy: 0.2, boost: { title: 4, text: 2, titles: 1 } },
        },
        locales: {
          root: {
            translations: {
              button: { buttonText: '搜尋筆記、標籤…', buttonAriaLabel: '搜尋筆記' },
              modal: {
                noResultsText: '找不到相關結果',
                resetButtonTitle: '清除',
                footer: { selectText: '選擇', navigateText: '切換', closeText: '關閉' },
              },
            },
          },
        },
      },
    },

    outline: { level: [2, 3], label: '本頁目錄' },
    docFooter: { prev: '上一篇', next: '下一篇' },
    lastUpdated: { text: '最後更新' },
    darkModeSwitchLabel: '淺色 / 深色',
    sidebarMenuLabel: '分類',
    returnToTopLabel: '回到頂端',

    socialLinks: [{ icon: 'github', link: 'https://github.com/Hisken0514/Hisken0514.github.io' }],
  } as any,
})
