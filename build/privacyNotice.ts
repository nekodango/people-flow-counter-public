import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath, type Connect, type Plugin } from 'vite'
import { Fragment, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { parseNotice, renderNotice, type MarkdownNode } from './noticeMarkdown.ts'
import {
  documentPaths,
  noticesFile,
  noticesPage,
  renderThirdPartyNotices,
} from './thirdPartyNotices.ts'

const root = fileURLToPath(new URL('../', import.meta.url))

// Vite can omit charset (or the entire MIME type for LICENSE). Only label the
// known documents locally. Preview must still serve the actual files in dist/.
const localDocumentHeaders: Connect.NextHandleFunction = (req, res, next) => {
  const path = req.url?.split('?')[0]
  if (path && (req.method === 'GET' || req.method === 'HEAD')) {
    if (path === `/${noticesFile}`) {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
    } else if (documentPaths.has(`.${path}`) || path === '/licenses/NOTICES.txt') {
      const type = path.endsWith('.tsv') ? 'text/tab-separated-values' : 'text/plain'
      res.setHeader('Content-Type', `${type}; charset=utf-8`)
    }
  }
  next()
}

export async function renderPrivacyNotice(source: string) {
  const nodes = await parseNotice(source)
  const boundary = nodes.findIndex((node) => {
    if (node.type !== 'heading' || node.depth !== 2) return false
    const [title] = node.children
    return node.children.length === 1 && title?.type === 'text' && title.value === '日本語'
  })
  if (boundary < 1) throw new Error('Expected the "## 日本語" section in PRIVACY.md')

  // Both language titles are h2 under the app's h1. Only the original two URLs are valid inputs.
  const render = (section: MarkdownNode[], headingOffset: number) => {
    const children = renderNotice(section, {
      headingOffset,
      link(url, label) {
        if (url === '#日本語') return h('a', { href: url }, label)
        if (url === `./${noticesFile}`) return h('a', { href: `./${noticesPage}` }, label)
        throw new Error(`Unsupported privacy notice link: ${url}`)
      },
    })
    return renderToString(h(Fragment, children))
  }
  return {
    en: await render(nodes.slice(0, boundary), 1),
    ja: await render(nodes.slice(boundary), 0),
  }
}

export function privacyNotice(): Plugin {
  const sourcePath = normalizePath(resolve(root, 'PRIVACY.md'))
  const markdownPath = resolve(root, noticesFile)
  const cssPath = resolve(root, 'build/thirdPartyNotices.css')
  const renderPage = (markdown: Buffer) =>
    renderThirdPartyNotices(markdown.toString('utf8'), readFileSync(cssPath, 'utf8'))

  return {
    name: 'privacy-notice',
    async transform(source, id) {
      if (id !== sourcePath) return
      const sections = await renderPrivacyNotice(source)
      return { code: `export default ${JSON.stringify(sections)}`, map: null }
    },
    configureServer(server) {
      server.middlewares.use(localDocumentHeaders)
      // Serve the same standalone page without Vite's HTML transforms or client scripts.
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0]
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        try {
          if (path === `/${noticesPage}`) {
            const html = await renderPage(readFileSync(markdownPath))
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(html)
          } else if (path === '/LICENSE' || path === '/public/licenses/NOTICES.txt') {
            // Vite treats extensionless paths as modules and remaps public/ to /.
            res.end(readFileSync(resolve(root, path.slice(1))))
          } else next()
        } catch (error) {
          next(error)
        }
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use(localDocumentHeaders)
    },
    async generateBundle() {
      this.addWatchFile(cssPath)
      this.addWatchFile(markdownPath)
      const markdown = readFileSync(markdownPath)
      this.emitFile({ type: 'asset', fileName: noticesFile, source: markdown })
      this.emitFile({ type: 'asset', fileName: noticesPage, source: await renderPage(markdown) })

      // Vite already copies public/ to the site root. Emit the legacy public/ URL
      // from the same bytes, along with only the three other source documents.
      for (const relative of documentPaths.keys()) {
        const path = resolve(root, relative)
        this.addWatchFile(path)
        this.emitFile({ type: 'asset', fileName: relative.slice(2), source: readFileSync(path) })
      }
    },
  }
}
