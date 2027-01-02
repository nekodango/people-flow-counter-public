// Run the original R06/R09 cases with their own immutable reference. Never
// accept a digest from a caller or add a second trusted pin to the real runner.
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const historicalPin = 'b10b4dd1602a69218fe72235834b0438b064fba52e97f54312033a868b81af2b'

export function historicalMonitor() {
  return pinnedFixture('pre-abl.json', historicalPin)
}

export function preA1Monitor() {
  return pinnedFixture(
    'pre-a1.json',
    '19a8322079fe3d133793b2e20a93f91414c2ed170a3d209e275365180f7e2716',
  )
}

async function pinnedFixture(fileName, pin) {
  const data = readFileSync(new URL('./fixtures/' + fileName, import.meta.url))
  assert.equal(createHash('sha256').update(data).digest('hex'), pin)

  // Only substitute the literal pin in an isolated test copy. The on-disk
  // reference, the digest guard and the runner's failure paths stay in use.
  const source = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8')
  const pins = source.match(/^const expectedDigest = '[a-f0-9]{64}'$/gm)
  assert.equal(pins?.length, 1)
  const dir = mkdtempSync(join(tmpdir(), 'monitor-history-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  copyFileSync(new URL('./compare.mjs', import.meta.url), join(dir, 'compare.mjs'))
  writeFileSync(join(dir, 'baseline.json'), data)
  const file = join(dir, 'run.mjs')
  writeFileSync(file, source.replace(pins[0], `const expectedDigest = '${pin}'`))
  const { monitor } = await import(pathToFileURL(file).href)
  return { baseline: JSON.parse(data), monitor }
}
