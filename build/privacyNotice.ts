import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ParserOptions } from 'prettier'
import { parsers } from 'prettier/plugins/markdown'
import { normalizePath, type Plugin } from 'vite'
import { Fragment, h, type VNode } from 'vue'
import { renderToString } from 'vue/server-renderer'

type MarkdownNode =
  | { type: 'text'; value: string }
  | { type: 'inlineCode'; value: string }
  | { type: 'heading'; depth: number; children: MarkdownNode[] }
  | { type: 'list'; ordered: boolean; children: MarkdownNode[] }
  | { type: 'link'; url: string; children: MarkdownNode[] }
  | { type: 'paragraph' | 'strong' | 'listItem'; children: MarkdownNode[] }

const noticesFile = 'THIRD_PARTY_NOTICES.md'
const tags = { paragraph: 'p', strong: 'strong', listItem: 'li' } as const

// Only these Markdown elements and the two document links can become HTML.
// Vue's server renderer escapes all text, including inline code.
function renderNode(node: MarkdownNode, headingOffset: number): VNode | string {
  if (node.type === 'text') return node.value
  if (node.type === 'inlineCode') return h('code', node.value)

  const children = () => node.children.map((child) => renderNode(child, headingOffset))
  switch (node.type) {
    case 'heading':
      return h(`h${Math.min(node.depth + headingOffset, 6)}`, children())
    case 'paragraph':
    case 'strong':
    case 'listItem':
      return h(tags[node.type], children())
    case 'list':
      return h(node.ordered ? 'ol' : 'ul', children())
    case 'link':
      if (node.url !== '#日本語' && node.url !== `./${noticesFile}`) {
        throw new Error(`Unsupported privacy notice link: ${node.url}`)
      }
      return h('a', { href: node.url }, children())
    default:
      throw new Error('Unsupported Markdown element in PRIVACY.md')
  }
}

export function privacyNotice(): Plugin {
  const sourcePath = normalizePath(fileURLToPath(new URL('../PRIVACY.md', import.meta.url)))
  return {
    name: 'privacy-notice',
    async transform(source, id) {
      if (id !== sourcePath) return
      const doc: { children: MarkdownNode[] } = await parsers.markdown.parse(source, {
        parser: 'markdown',
      } as ParserOptions)
      const boundary = doc.children.findIndex((node) => {
        if (node.type !== 'heading' || node.depth !== 2) return false
        const [title] = node.children
        return node.children.length === 1 && title?.type === 'text' && title.value === '日本語'
      })
      if (boundary < 1) throw new Error('Expected the "## 日本語" section in PRIVACY.md')

      // Both language titles are h2 under the app's h1. English starts at #, Japanese at ##.
      const render = (nodes: MarkdownNode[], offset: number) => {
        const children = nodes.map((node) => renderNode(node, offset))
        return renderToString(h(Fragment, children))
      }
      const en = await render(doc.children.slice(0, boundary), 1)
      const ja = await render(doc.children.slice(boundary), 0)
      return { code: `export default ${JSON.stringify({ en, ja })}`, map: null }
    },
    generateBundle() {
      // Vite serves this relative link from the repo root in development.
      const path = fileURLToPath(new URL('../THIRD_PARTY_NOTICES.md', import.meta.url))
      this.addWatchFile(path)
      this.emitFile({ type: 'asset', fileName: noticesFile, source: readFileSync(path) })
    },
  }
}
