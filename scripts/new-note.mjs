// 用法：npm run new -- <分類資料夾> <檔名> [標題]
// 例如：npm run new -- frontend react-useeffect "useEffect 的依賴陣列"
//       npm run new -- pitfalls cors-credentials "CORS 帶 Cookie 失敗" --pitfall
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const isPitfall = args.includes('--pitfall')
const [folder, slug, ...titleParts] = args.filter((a) => a !== '--pitfall')

if (!folder || !slug) {
  console.log('用法：npm run new -- <分類資料夾> <檔名> [標題] [--pitfall]')
  process.exit(1)
}

const title = titleParts.join(' ') || slug
const today = new Date().toISOString().slice(0, 10)
const tpl = fs.readFileSync(
  path.join('templates', isPitfall || folder.startsWith('pitfalls') ? 'pitfall.md' : 'note.md'),
  'utf-8'
)
const content = tpl.replaceAll('{{title}}', title).replaceAll('{{date}}', today)

const dir = path.join('docs', folder)
const file = path.join(dir, `${slug}.md`)
if (fs.existsSync(file)) {
  console.log(`已經有這個檔案了：${file}`)
  process.exit(1)
}
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(file, content)
console.log(`✅ 已建立 ${file}`)
