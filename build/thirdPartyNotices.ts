import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { parseNotice, renderNotice } from './noticeMarkdown.ts'

export const noticesFile = 'THIRD_PARTY_NOTICES.md'
export const noticesPage = 'THIRD_PARTY_NOTICES.html'

// Only these repository-relative sources are published alongside the Markdown.
export const documentPaths: ReadonlyMap<string, string> = new Map([
  ['./LICENSE', '/LICENSE'],
  ['./public/licenses/NOTICES.txt', '/licenses/NOTICES.txt'],
  ['./docs/licenses/npm-inventory.tsv', '/docs/licenses/npm-inventory.tsv'],
  ['./docs/licenses/template-notices.txt', '/docs/licenses/template-notices.txt'],
])

// Restrict links to repository pages, the Apache license and MoveNet model cards.
// Check the original spelling as well, rejecting aliases, traversal and credentials.
function resolveLink(url: string): string {
  const local = documentPaths.get(url)
  if (local) return local
  if (
    (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/(?:blob|tree)\/[\w./-]+)?(?:#[\w-]+)?$/.test(
      url,
    ) ||
      url === 'https://www.apache.org/licenses/LICENSE-2.0' ||
      /^https:\/\/storage\.googleapis\.com\/movenet\/(?:[\w.-]|%20)+\.pdf$/.test(url)) &&
    new URL(url).href === url
  )
    return url
  throw new Error(`Unsupported third-party notice link: ${url}`)
}

function shortcut(url: string, ja: string, en: string, symbol: string) {
  return h('a', { href: url }, [
    h('span', ja),
    h('small', { lang: 'en' }, en),
    h('span', { class: 'arrow', 'aria-hidden': 'true' }, symbol),
  ])
}

export async function renderThirdPartyNotices(source: string, css: string): Promise<string> {
  const [title, ...nodes] = await parseNotice(source)
  if (title?.type !== 'heading' || title.depth !== 1) throw new Error('Expected a notice title')

  const sections = new Map<string, string>()
  const links = new Map<string, string>()
  const content = renderNotice([title, ...nodes], {
    tables: true,
    sectionId(text) {
      const id = text.startsWith('Google MoveNet ') ? 'movenet' : `section-${sections.size + 1}`
      if (sections.has(id)) throw new Error(`Duplicate section: ${id}`)
      sections.set(id, text)
      return id
    },
    link(url, label) {
      // The parser recognizes <address> as a mailto link. Preserve the attribution
      // and brackets as escaped, non-interactive text, without allowing mailto URLs.
      if (
        label.length === 1 &&
        typeof label[0] === 'string' &&
        /^[\w.+-]+@[\w.-]+$/.test(label[0]) &&
        url === `mailto:${label[0]}`
      ) {
        return `<${label[0]}>`
      }
      const href = resolveLink(url)
      if (label.every((part) => typeof part === 'string')) links.set(label.join(''), href)
      return h('a', { href }, label)
    },
  })

  // Reuse the reviewed URLs from the source, including when their versions change.
  function requiredLink(label: string) {
    const href = links.get(label)
    if (!href) throw new Error(`Missing notice link: ${label}`)
    return href
  }
  if (!sections.has('movenet')) throw new Error('Missing MoveNet section')

  // Keep the English text in the Markdown. Each top-level node produces one item.
  const article = content.slice(1)
  const start = nodes.findIndex(
    (node) =>
      node.type === 'heading' &&
      node.depth === 3 &&
      node.children[0]?.type === 'text' &&
      node.children[0].value === 'How People Flow Counter uses MoveNet',
  )
  if (start < 0) throw new Error('Missing English MoveNet summary')
  const next = nodes.findIndex((node, i) => i > start && node.type === 'heading' && node.depth <= 3)
  const end = next < 0 ? nodes.length : next
  const summary = h('section', { id: 'movenet-en', lang: 'en' }, article.slice(start, end))

  const body = h('body', [
    h('header', [
      h('div', { class: 'wrap bar' }, [
        h('span', { class: 'brand', lang: 'en' }, 'People Flow Counter'),
        h('a', { href: `/${noticesFile}` }, '原文 / Markdown'),
      ]),
    ]),
    h('main', { class: 'wrap' }, [
      h('div', { lang: 'en' }, [content[0]]),
      h('p', { class: 'lead' }, '使用しているソフトウェアとモデルのライセンス・帰属表示です。'),
      h('p', { class: 'intro', lang: 'en' }, [
        'These notices are in Japanese, with an ',
        h('a', { href: '#movenet-en' }, 'English summary of how we use MoveNet'),
        '. The full license texts are available in English.',
      ]),
      h('nav', { class: 'resources', 'aria-label': '主要資料 / Key resources' }, [
        shortcut('#movenet', 'MoveNet の概要', 'MoveNet section', '↓'),
        shortcut(requiredLink('公式モデルカード'), '公式モデルカード', 'Model card · PDF', '↗'),
        shortcut(requiredLink('Googleの配布仕様'), 'モデルの出典', 'Model source', '↗'),
        shortcut(requiredLink('配布用全文'), 'ライセンス全文', 'License texts · TXT', '→'),
      ]),
      h('div', { class: 'layout' }, [
        h('nav', { class: 'contents', 'aria-label': '目次 / Contents' }, [
          h('strong', '目次 / Contents'),
          ...Array.from(sections, ([id, text]) => h('a', { href: `#${id}` }, text)),
        ]),
        h('article', [...article.slice(0, start), summary, ...article.slice(end)]),
      ]),
      h('footer', [h('a', { href: '#top' }, 'ページの先頭へ / Back to top ↑')]),
    ]),
  ])

  // The stylesheet is a local build input. All Markdown passes through the Vue renderer.
  return `<!doctype html>
<html lang="ja" id="top">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>第三者ライセンス / Third-party notices · People Flow Counter</title>
<style>${css}</style>
</head>
${await renderToString(body)}
</html>\n`
}
