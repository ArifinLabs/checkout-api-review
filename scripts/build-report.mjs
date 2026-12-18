// Renders REVIEW.md to report/REVIEW.pdf with a headless Chromium browser (Chrome or Edge).
// Usage: pnpm report   (set CHROME_PATH to override the browser)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Marked } from 'marked'

const root = path.resolve(import.meta.dirname, '..')
const out = path.join(root, 'report', 'REVIEW.pdf')

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const marked = new Marked({
  renderer: {
    code({ text, lang }) {
      if (lang === 'diff') {
        const lines = text.split('\n').map((l) => {
          const cls = l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''
          return `<span class="${cls}">${escape(l) || ' '}</span>`
        })
        return `<pre class="diff"><code>${lines.join('\n')}</code></pre>`
      }
      return `<pre><code>${escape(text)}</code></pre>`
    },
  },
})

let body = marked.parse(readFileSync(path.join(root, 'REVIEW.md'), 'utf8'))
body = body
  .replace(/<h3>(F-\d+: .*?)\. (Critical|High|Medium)<\/h3>/g, (_m, title, sev) =>
    `<h3>${title} <span class="sev ${sev.toLowerCase()}">${sev}</span></h3>`)
  .replace(/<td>(Critical|High|Medium)<\/td>/g, (_m, sev) => `<td><span class="sev ${sev.toLowerCase()}">${sev}</span></td>`)
  .replace(/<hr>/g, '')
  .replace(/(<h2[^>]*>3\. Findings<\/h2>\s*)<table>/, '$1<table class="findings">')

const css = `
@page { size: A4; margin: 15mm 15mm 16mm; }
* { box-sizing: border-box; }
body { font: 9.3pt/1.42 "Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif; color: #1b1f24; margin: 0; }
h1 { font-size: 19pt; margin: 0 0 8pt; letter-spacing: -0.2pt; }
h2 { font-size: 13pt; margin: 14pt 0 6pt; padding-bottom: 3pt; border-bottom: 1.5pt solid #1b1f24; }
h3 { font-size: 11.5pt; margin: 0 0 6pt; break-before: page; display: flex; align-items: center; gap: 8pt; }
h2 + p + h3, h2 + h3 { break-before: avoid; }
p { margin: 0 0 6pt; }
ul { margin: 0 0 6pt; padding-left: 16pt; }
li { margin-bottom: 2pt; }
a { color: #0b57d0; text-decoration: none; }
table { border-collapse: collapse; width: 100%; margin: 4pt 0 8pt; font-size: 8.8pt; break-inside: avoid; }
th, td { border: 0.6pt solid #c9ced6; padding: 3pt 5pt; text-align: left; vertical-align: top; }
th { background: #f1f3f6; }
table.findings td:nth-child(1) { white-space: nowrap; }
table.findings td:nth-child(2) { width: 34%; }
table.findings td:nth-child(4) { width: 40%; }
table:first-of-type td:first-child { width: 22%; font-weight: 600; }
table:first-of-type th { display: none; }
code { font: 8.4pt/1.4 "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace; }
:not(pre) > code { background: #f1f3f6; padding: 0 2pt; border-radius: 2pt; }
pre { background: #f6f8fa; border: 0.6pt solid #dde1e6; border-radius: 3pt; padding: 5pt 7pt; margin: 0 0 7pt;
      white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
pre.diff .add { color: #116329; background: #dafbe1; display: inline-block; width: 100%; }
pre.diff .del { color: #82071e; background: #ffebe9; display: inline-block; width: 100%; }
.sev { display: inline-block; font-size: 7.6pt; font-weight: 700; letter-spacing: 0.3pt; text-transform: uppercase;
       padding: 1pt 5pt; border-radius: 8pt; color: #fff; white-space: nowrap; }
.sev.critical { background: #b42318; } .sev.high { background: #c4320a; } .sev.medium { background: #b54708; }
strong { font-weight: 650; }
`

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>checkout-api review</title><style>${css}</style></head><body>${body}</body></html>`
const htmlPath = path.join(tmpdir(), `checkout-api-review-${process.pid}.html`)
writeFileSync(htmlPath, html)

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean)
const browser = candidates.find((p) => existsSync(p))
if (!browser) throw new Error('No Chrome/Edge found; set CHROME_PATH')

mkdirSync(path.dirname(out), { recursive: true })
execFileSync(browser, [
  '--headless=new',
  '--disable-gpu',
  '--no-pdf-header-footer',
  `--print-to-pdf=${out}`,
  pathToFileURL(htmlPath).href,
], { stdio: 'ignore' })

console.log(`wrote ${path.relative(root, out)} (${(statSync(out).size / 1024).toFixed(0)} KB)`)
