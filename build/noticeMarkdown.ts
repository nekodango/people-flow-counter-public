import type { ParserOptions } from 'prettier'
import { parsers } from 'prettier/plugins/markdown'
import { h, type VNode } from 'vue'

type TableRow = { type: 'tableRow'; children: { type: 'tableCell'; children: MarkdownNode[] }[] }

export type MarkdownNode =
  | { type: 'text' | 'inlineCode'; value: string }
  | { type: 'heading'; depth: number; children: MarkdownNode[] }
  | { type: 'list'; ordered: boolean; start: number | null; children: MarkdownNode[] }
  | { type: 'link'; url: string; children: MarkdownNode[] }
  | { type: 'paragraph' | 'strong' | 'listItem'; children: MarkdownNode[] }
  | { type: 'table'; align: (string | null)[]; children: TableRow[] }

export async function parseNotice(source: string): Promise<MarkdownNode[]> {
  const doc: { children: MarkdownNode[] } = await parsers.markdown.parse(source, {
    parser: 'markdown',
  } as ParserOptions)
  return doc.children
}

type Content = VNode | string
type RenderOptions = {
  link: (url: string, children: Content[]) => Content
  headingOffset?: number
  sectionId?: (title: string) => string
  tables?: boolean
}

const tags = { paragraph: 'p', strong: 'strong', listItem: 'li' } as const

// No raw markup, image sources, or arbitrary attributes. Vue escapes every text node.
export function renderNotice(nodes: MarkdownNode[], options: RenderOptions): Content[] {
  function render(node: MarkdownNode): Content {
    switch (node.type) {
      case 'text':
        return node.value
      case 'inlineCode':
        return h('code', node.value)
      case 'heading': {
        const title = node.children.map(render)
        if (
          node.depth === 2 &&
          options.sectionId &&
          title.some((part) => typeof part !== 'string')
        ) {
          throw new Error('Expected plain text for a notice section title')
        }
        const id = node.depth === 2 ? options.sectionId?.(title.join('')) : undefined
        return h(`h${Math.min(node.depth + (options.headingOffset ?? 0), 6)}`, { id }, title)
      }
      case 'paragraph':
      case 'strong':
      case 'listItem':
        return h(tags[node.type], node.children.map(render))
      case 'list':
        return h(
          node.ordered ? 'ol' : 'ul',
          { start: node.start ?? undefined },
          node.children.map(render),
        )
      case 'link':
        return options.link(node.url, node.children.map(render))
      case 'table': {
        if (!options.tables) break
        const { align } = node
        const [head, ...rows] = node.children
        if (!head) throw new Error('Expected a table header')
        const columns = head.children.length
        function row(input: TableRow, header = false) {
          if (input.children.length !== columns) throw new Error('Uneven notice table')
          return h(
            'tr',
            input.children.map((cell, column) =>
              h(
                header ? 'th' : 'td',
                {
                  scope: header ? 'col' : undefined,
                  class: align[column] === 'right' ? 'numeric' : undefined,
                },
                cell.children.map(render),
              ),
            ),
          )
        }
        return h(
          'div',
          {
            class: 'table-scroll',
            tabindex: 0,
            role: 'region',
            'aria-label': '表（横スクロール）',
          },
          [
            h('table', [
              h('thead', [row(head, true)]),
              h(
                'tbody',
                rows.map((item) => row(item)),
              ),
            ]),
          ],
        )
      }
    }
    throw new Error(`Unsupported Markdown element: ${node.type}`)
  }
  return nodes.map(render)
}
