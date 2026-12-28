// Offline preflight for the deployment reference. Import the real entry point
// with its own pinned digest. The historical runner is never used here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitor } from './run.mjs'

const raw = readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')
const current = JSON.parse(raw)
const recorded = JSON.parse(readFileSync(new URL('./fixtures/abl-brace-all.json', import.meta.url)))
const inputs = {
  main: {
    manifestBlob: 'a5b5846d2a060f8749ee4548defeac4884645f89',
    lockBlob: '5a3996f21cc60295442462472c67daa360b6a9b4',
  },
  staging: {
    manifestBlob: 'adcad9119935acda9417405c217db0dfb4f66b94',
    lockBlob: '21bc990cabce1705603349ce6d0a4b9557ee18bc',
  },
}
const main = '1'.repeat(40)
const staging = '2'.repeat(40)
const deadline = current.reviews.find((r) => r.id === 'R06').deadline
const due = Date.parse(deadline + 'T00:00:00+09:00')
const parse5 = 'GHSA-wp8c-jm64-5g84'
const synthetic = 'GHSA-xxxx-yyyy-zzzz'

// Only the relevant edges fit in sparse checkout. Keep expected inputs
// independent of baseline.json. The complete locks are replayed separately.
function source(branch) {
  const item = (version, dependencies = {}) => ({ version, dependencies })
  const packages = {
    '': {
      dependencies: { vue: '~3.5.42' },
      devDependencies: { '@vue/test-utils': '^2.4.11', jsdom: '^29.1.1' },
    },
    'node_modules/vue': item('3.5.42'),
    'node_modules/jsdom': item('29.1.1', { parse5: '^8.0.1' }),
    'node_modules/parse5': item('8.1.1'),
    'node_modules/@vue/test-utils': item('2.4.11', { 'js-beautify': '^1.14.9' }),
    'node_modules/js-beautify': item('1.15.4', { glob: '^10.4.2', editorconfig: '^1.0.4' }),
    'node_modules/glob': item('10.5.0', { minimatch: '^9.0.4' }),
    'node_modules/editorconfig': item('1.0.7', { minimatch: '^9.0.1' }),
    'node_modules/glob/node_modules/minimatch': item('9.0.9'),
    'node_modules/editorconfig/node_modules/minimatch': item('9.0.9'),
  }
  const total = branch === 'main' ? 394 : 396
  for (let n = Object.keys(packages).length; n <= total; n++)
    packages['node_modules/pad' + n] = item('1.0.0')
  return { ...inputs[branch], files: { branch }, lockfile: { lockfileVersion: 3, packages } }
}

function report(branch, scope, finding) {
  const audit = structuredClone(recorded)
  // Replay the saved findings after removing 84 development paths from both locks.
  audit.metadata.dependencies.dev -= 84
  audit.metadata.dependencies.total -= 84
  if (branch === 'staging') {
    audit.metadata.dependencies.prod += 2
    audit.metadata.dependencies.total += 2
  }
  const totals = audit.metadata.vulnerabilities
  if (scope === 'production') {
    audit.vulnerabilities = {}
    totals.moderate = totals.total = 0
  }
  if (finding && (finding.production || scope === 'all')) {
    const { severity, production } = finding
    const name = production ? 'vue' : 'parse5'
    const id = production ? synthetic : parse5
    audit.vulnerabilities[name] = {
      name,
      severity,
      isDirect: production,
      range: '>=0.0.0',
      fixAvailable: false,
      effects: [],
      nodes: ['node_modules/' + name],
      via: [
        {
          source: 1,
          name,
          dependency: name,
          title: 'synthetic regression',
          severity,
          url: 'https://github.com/advisories/' + id,
          range: '>=0.0.0',
          cwe: [],
          cvss: { score: 0, vectorString: null },
        },
      ],
    }
    totals[severity]++
    totals.total++
  }
  return { audit, exitCode: totals.total ? 1 : 0 }
}

async function replay({ time = due - 1, hold, corrupt, finding } = {}) {
  const calls = []
  const out = await monitor(
    {
      repository: 'nekodango/people-flow-counter-public',
      event: 'schedule',
      ref: 'refs/heads/main',
      sha: main,
    },
    {
      now: new Date(time),
      nodeVersion: '24.24.0',
      getNpm: () => '11.21.3',
      api: async () => ({ ref: 'refs/heads/staging', object: { type: 'commit', sha: staging } }),
      ...(corrupt ? { readBaseline: () => raw + ' ' } : {}),
      load: async (_, sha, approved) => {
        const branch = sha === main ? 'main' : 'staging'
        const src = source(branch)
        if (hold === branch) src.lockBlob = '0'.repeat(40)
        if (src.manifestBlob !== approved.manifestBlob || src.lockBlob !== approved.lockBlob)
          return { changed: true }
        return src
      },
      audit: ({ branch }, scope) => {
        calls.push(branch + '/' + scope)
        return report(branch, scope, finding)
      },
    },
  )
  return { out, calls }
}

test('current digest and both post-removal inputs complete all four scopes offline', async () => {
  const { out, calls } = await replay()
  assert.deepEqual(calls, ['main/all', 'main/production', 'staging/all', 'staging/production'])
  assert.equal(out.exitCode, 0)
  assert.deepEqual(out.grades, ['A'])
  for (const row of out.rows) {
    assert.equal(row.status, '完了')
    assert.deepEqual(row.grades, ['A'])
    const all = row.scope === 'all'
    assert.deepEqual(row.counts, {
      critical: 0,
      high: 0,
      moderate: all ? 4 : 0,
      low: 0,
      info: 0,
      total: all ? 4 : 0,
      ghsa: all ? 3 : 0,
    })
    assert.deepEqual(row.notices, all ? [{ id: 'R06', deadline, days: 1 }] : [])
  }
  assert.match(out.summary, /監査完了 4\/4/)
  assert.match(out.summary, /R07～R08、R09（2027年1月11日 JSTに手動再確認）/)
})

test('current digest mismatch blocks every submission', async () => {
  const { out, calls } = await replay({ corrupt: true })
  assert.deepEqual(calls, [])
  assert.equal(out.exitCode, 1)
  assert.deepEqual(out.grades, ['E'])
  assert.match(out.summary, /ハッシュ不一致/)
  assert.match(out.summary, /監査完了 0\/4/)
})

for (const hold of Object.keys(inputs)) {
  test('current input mismatch holds only ' + hold, async () => {
    const { out, calls } = await replay({ hold })
    const other = hold === 'main' ? 'staging' : 'main'
    assert.deepEqual(calls, [other + '/all', other + '/production'])
    assert.deepEqual(out.grades, ['E', 'C'])
    assert.equal(out.exitCode, 1)
    assert.match(out.summary, /監査完了 2\/4/)
    for (const row of out.rows)
      assert.deepEqual(row.grades, row.branch === hold ? ['E', 'C'] : ['A'])
  })
}

for (const offset of [0, 1, 2]) {
  test('current R06 JST deadline, day +' + offset, async () => {
    const { out } = await replay({ time: due + offset * 86400000 })
    assert.equal(out.exitCode, 1)
    assert.deepEqual(out.grades, ['C'])
    assert.equal(out.rows.length, 4)
    for (const row of out.rows) {
      const all = row.scope === 'all'
      assert.deepEqual(row.grades, [all ? 'C' : 'A'])
      assert.deepEqual(
        row.findings,
        all ? [{ grade: 'C', reason: 'deadline', id: 'R06', deadline, days: 0 - offset }] : [],
      )
    }
  })
}

for (const [severity, grade] of [
  ['moderate', 'C'],
  ['high', 'D'],
  ['low', 'D'],
]) {
  const production = severity !== 'low'
  test('current ' + (production ? 'Production ' + severity : 'parse5 low recurrence'), async () => {
    const { out } = await replay({ finding: { severity, production } })
    assert.equal(out.exitCode, 1)
    assert.equal(out.rows.length, 4)
    assert.equal(out.grades[0], grade)
    for (const row of out.rows) {
      assert.equal(row.status, '完了')
      if (!production && row.scope === 'production') {
        assert.deepEqual(row.grades, ['A'])
        continue
      }
      assert.equal(row.grades[0], grade)
      assert(
        row.findings.some(
          (f) =>
            f.grade === grade &&
            f.severity === severity &&
            f.id === (production ? synthetic : parse5) &&
            f.reason === (production ? 'new-advisory' : 'recurrence'),
        ),
      )
    }
  })
}
