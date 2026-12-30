// @vitest-environment node
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import { privacyNotice, renderPrivacyNotice } from '../../build/privacyNotice.ts'
import { renderThirdPartyNotices } from '../../build/thirdPartyNotices.ts'

const markdown = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8')
const css = readFileSync('build/thirdPartyNotices.css', 'utf8')
const privacy = readFileSync('PRIVACY.md', 'utf8')

describe('privacy links in the app', () => {
  it('maps only the notices document in both languages and keeps the Japanese anchor', async () => {
    const { en, ja } = await renderPrivacyNotice(privacy)
    for (const section of [en, ja]) {
      expect(section).toContain('href="./THIRD_PARTY_NOTICES.html"')
      expect(section).not.toContain('href="./THIRD_PARTY_NOTICES.md"')
    }
    expect(en).toContain('href="#日本語"')
  })

  it.each([
    '#other',
    './THIRD_PARTY_NOTICES.html',
    './THIRD_PARTY_NOTICES.md?x',
    '/LICENSE',
    'https://github.com/vuejs/core',
  ])('rejects %s as a source link', async (url) => {
    await expect(renderPrivacyNotice(privacy + '\n\n[other](' + url + ')')).rejects.toThrow(
      'Unsupported privacy notice link',
    )
  })
})

describe('standalone third-party notices', () => {
  it('preserves the document text, table cells, lists and every explicit link in order', async () => {
    const { document } = new JSDOM(await renderThirdPartyNotices(markdown, css)).window
    const expected = Array.from(markdown.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g), ([, label, url]) => [
      label,
      url?.replace(/^\.\/(?:public\/)?/, '/'),
    ])
    const actual = Array.from(document.querySelectorAll('article a'), (a) => [
      a.textContent,
      a.getAttribute('href'),
    ])
    expect(actual).toEqual(expected)
    const text = markdown
      .trim()
      .split(/\r?\n/)
      .flatMap((line) => {
        if (!line || /^\|[-:| ]+\|$/.test(line)) return []
        const plain = line
          .replace(/^(?:#+|-|\d+\.) /, '')
          .replace(/\*\*|`/g, '')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        return plain.startsWith('|')
          ? plain
              .split('|')
              .slice(1, -1)
              .map((cell) => cell.trim())
          : [plain]
      })
    const blocks = document.querySelectorAll(
      'h1, article h2, article h3, article p, article th, article td',
    )
    expect(Array.from(blocks, (block) => block.textContent)).toEqual(text)
    expect(document.querySelectorAll('article li')).toHaveLength(
      markdown.match(/^(?:-|\d+\.) /gm)?.length ?? 0,
    )
    expect(document.querySelector('script, img, iframe, link, a[href^="mailto:"]')).toBeNull()
    expect(document.querySelector('header a')?.getAttribute('href')).toBe('/THIRD_PARTY_NOTICES.md')
    expect(document.querySelector('#movenet')?.textContent).toContain('Google MoveNet')
    const shortcuts = Array.from(document.querySelectorAll('.resources a'), (a) =>
      a.getAttribute('href'),
    )
    expect(shortcuts).toEqual([
      '#movenet',
      ...['公式モデルカード', 'Googleの配布仕様', '配布用全文'].map(
        (label) => expected.find(([name]) => name === label)?.[1],
      ),
    ])
  })

  it('links directly to the English summary within the existing MoveNet section', async () => {
    const { document } = new JSDOM(await renderThirdPartyNotices(markdown, css)).window
    expect(document.querySelector('.intro[lang="en"] a')?.getAttribute('href')).toBe('#movenet-en')
    expect(document.querySelectorAll('#movenet-en')).toHaveLength(1)
    const summary = document.querySelector('article > section#movenet-en[lang="en"]')
    expect(summary?.querySelector('h3')?.textContent).toContain('MoveNet')
    expect(document.querySelector('#movenet ~ #movenet-en')).toBe(summary)
    expect(document.querySelector('#movenet ~ h2 ~ #movenet-en')).toBeNull()
    expect(summary?.querySelector('h2')).toBeNull()
    expect(summary?.textContent).toContain('temporary tracking IDs')
    expect(summary?.textContent).toContain('surveillance')
  })

  it('ends the English block at the next subsection and escapes text from the source', async () => {
    const source = markdown.replace(
      '### How People Flow Counter uses MoveNet',
      '### How People Flow Counter uses MoveNet\n\n`<img>`\n\n### 補足\n\n補足文',
    )
    const { document } = new JSDOM(await renderThirdPartyNotices(source, css)).window
    expect(document.querySelector('#movenet-en code')?.textContent).toBe('<img>')
    expect(document.querySelector('#movenet-en img')).toBeNull()
    expect(document.querySelector('#movenet-en + h3')?.textContent).toBe('補足')
  })

  it.each([
    'javascript:alert',
    '//github.com/vuejs/core',
    'http://github.com/vuejs/core',
    './docs/licenses/other.txt',
    '../LICENSE',
    './LICENSE#other',
    'mailto:test@example.org',
    'https://github.com.evil.invalid/vuejs/core',
    'https://user@github.com/vuejs/core',
    'https://github.com/vuejs/core/blob/../other',
    'https://storage.googleapis.com/other/file.pdf',
  ])('rejects non-approved target %s', async (url) => {
    await expect(
      renderThirdPartyNotices(markdown + '\n\n[other](' + url + ')', css),
    ).rejects.toThrow('Unsupported third-party notice link')
  })

  it.each(['<script>bad()</script>', '![image](./LICENSE)'])(
    'rejects markup %s in both documents',
    async (markup) => {
      await expect(renderThirdPartyNotices(markdown + '\n\n' + markup, css)).rejects.toThrow(
        'Unsupported Markdown element',
      )
      await expect(renderPrivacyNotice(privacy + '\n\n' + markup)).rejects.toThrow(
        'Unsupported Markdown element',
      )
    },
  )

  it('escapes code and keeps angle-bracketed attribution as literal text', async () => {
    const html = await renderThirdPartyNotices(
      markdown + '\n\n`<img src=x>` <author@example.org>',
      css,
    )
    expect(html).toContain('<code>&lt;img src=x&gt;</code> &lt;author@example.org&gt;')
  })

  it('builds from current source bytes, including the public copy and its legacy path', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'pfc-notices-'))
    try {
      await build({
        configFile: false,
        logLevel: 'silent',
        plugins: [privacyNotice()],
        build: { outDir, emptyOutDir: false, rolldownOptions: { input: resolve('PRIVACY.md') } },
      })
      const readOutput = (path: string) => readFileSync(join(outDir, path))
      for (const path of [
        'THIRD_PARTY_NOTICES.md',
        'LICENSE',
        'public/licenses/NOTICES.txt',
        'docs/licenses/npm-inventory.tsv',
        'docs/licenses/template-notices.txt',
      ]) {
        expect(readOutput(path).equals(readFileSync(path))).toBe(true)
      }
      expect(
        readOutput('licenses/NOTICES.txt').equals(readFileSync('public/licenses/NOTICES.txt')),
      ).toBe(true)
      expect(readdirSync(join(outDir, 'docs/licenses')).sort()).toEqual([
        'npm-inventory.tsv',
        'template-notices.txt',
      ])
      expect(readOutput('THIRD_PARTY_NOTICES.html').toString()).toBe(
        await renderThirdPartyNotices(markdown, css),
      )
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })
})
