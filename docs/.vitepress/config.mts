import { defineConfig } from 'vitepress'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateSidebar } from './sidebar.mts'

const docsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 部署到 GitHub Pages 時，網址會是 https://帳號.github.io/repo名稱/
// GitHub Actions 會自動帶入 BASE；本機開發時是 '/'
const base = process.env.BASE || '/'

export default defineConfig({
  lang: 'zh-Hant',
  title: '我的開發筆記',
  description: '學習筆記與踩坑紀錄',
  base,
  cleanUrls: true,
  lastUpdated: true,

  markdown: {
    lineNumbers: true,
  },

  themeConfig: {
    nav: [
      { text: '首頁', link: '/' },
      { text: '前端', link: '/frontend/' },
      { text: '踩坑紀錄', link: '/pitfalls/' },
      { text: '工具', link: '/tools/' },
    ],

    // 側邊欄依資料夾自動產生，新增資料夾或 md 檔就會出現
    sidebar: generateSidebar(docsDir),

    // 內建全文搜尋（不需要任何帳號或外部服務）
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: '搜尋筆記', buttonAriaLabel: '搜尋筆記' },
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
    darkModeSwitchLabel: '外觀',
    sidebarMenuLabel: '選單',
    returnToTopLabel: '回到頂端',

    // 建好 repo 後把網址改成你的
    socialLinks: [{ icon: 'github', link: 'https://github.com/Hisken0514/Hisken0514.github.io' }],
  },
})
