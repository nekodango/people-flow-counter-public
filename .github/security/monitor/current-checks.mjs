// The live runner always uses its own pin. Only the former R06 deadline cases
// replay the isolated pre-A1 runner and its matching archived input.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitor } from './run.mjs'
import { preA1Monitor } from './historical-monitor.mjs'

const raw = readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')
const previous = await preA1Monitor()
const recorded = JSON.parse(readFileSync(new URL('./fixtures/abl-brace-all.json', import.meta.url)))
const inputs = {
  main: {
    manifestBlob: 'a5b5846d2a060f8749ee4548defeac4884645f89',
    lockBlob: '78bc8234c2e59819760a95152b7472740a637bde',
  },
  staging: {
    manifestBlob: 'adcad9119935acda9417405c217db0dfb4f66b94',
    lockBlob: 'de4f73563a862bac34441235e210e566bd813cfa',
  },
}
const main = '1'.repeat(40)
const staging = '2'.repeat(40)
const deadline = '2027-01-02'
const due = Date.parse(deadline + 'T00:00:00+09:00')
const parse5 = 'GHSA-wp8c-jm64-5g84'
const synthetic = 'GHSA-xxxx-yyyy-zzzz'

// Only the relevant edges fit in sparse checkout. Keep expected inputs
// independent of baseline.json. The complete locks are replayed separately.
function source(branch, historical) {
  const item = (version, dependencies = {}) => ({ version, dependencies })
  const packages = {
    '': {
      dependencies: { vue: '~3.5.42' },
      devDependencies: { '@vue/test-utils': '^2.4.11', jsdom: '^29.1.1' },
    },
    'node_modules/vue': item('3.5.42'),
    'node_modules/jsdom': item('29.1.1', { parse5: '^8.0.1' }),
    'node_modules/parse5': item('8.1.1'),
  }
  const chain = historical
    ? {
        'node_modules/@vue/test-utils': item('2.4.11', { 'js-beautify': '^1.14.9' }),
        'node_modules/js-beautify': item('1.15.4', { glob: '^10.4.2', editorconfig: '^1.0.4' }),
        'node_modules/glob': item('10.5.0', { minimatch: '^9.0.4' }),
        'node_modules/editorconfig': item('1.0.7', { minimatch: '^9.0.1' }),
        'node_modules/glob/node_modules/minimatch': item('9.0.9'),
        'node_modules/editorconfig/node_modules/minimatch': item('9.0.9'),
      }
    : {
        'node_modules/@vue/test-utils': item('2.5.1', { 'js-beautify': '^2.0.0' }),
        'node_modules/js-beautify': item('2.1.0', { glob: '^15.0.8', editorconfig: '^4.0.3' }),
        'node_modules/glob': item('15.0.21', { minimatch: '^11.0.33' }),
        'node_modules/editorconfig': item('4.0.3', { minimatch: '~11.0.10' }),
        'node_modules/minimatch': item('11.0.33'),
      }
  Object.assign(packages, chain)
  const total = (historical ? 394 : 359) + (branch === 'staging' ? 2 : 0)
  for (let n = Object.keys(packages).length; n <= total; n++)
    packages['node_modules/pad' + n] = item('1.0.0')
  const { manifestBlob, lockBlob } = historical
    ? previous.baseline.branches[branch]
    : inputs[branch]
  return { manifestBlob, lockBlob, files: { branch }, lockfile: { lockfileVersion: 3, packages } }
}

function report(branch, scope, finding, historical) {
  // The two scopes returned identical dependency metadata per branch.
  const dependencies = {
    prod: branch === 'main' ? 60 : 62,
    dev: historical ? 331 : 296,
    optional: historical ? 53 : 52,
    peer: 4,
    peerOptional: 0,
    total: (historical ? 394 : 359) + (branch === 'staging' ? 2 : 0),
  }
  const audit = {
    auditReportVersion: 2,
    vulnerabilities: {},
    metadata: {
      dependencies,
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 },
    },
  }
  if (historical && scope === 'all') {
    audit.vulnerabilities = structuredClone(recorded.vulnerabilities)
    audit.metadata.vulnerabilities = structuredClone(recorded.metadata.vulnerabilities)
  }
  const totals = audit.metadata.vulnerabilities
  if (finding && (finding.production || scope === 'all')) {
    const { severity, production = false } = finding
    const name = finding.name ?? (production ? 'vue' : 'parse5')
    const id = finding.id ?? (production ? synthetic : parse5)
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

async function replay({ time = due - 1, hold, corrupt, finding, historical = false } = {}) {
  const calls = []
  const run = historical ? previous.monitor : monitor
  const out = await run(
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
        const src = source(branch, historical)
        if (hold === branch) src.lockBlob = '0'.repeat(40)
        if (src.manifestBlob !== approved.manifestBlob || src.lockBlob !== approved.lockBlob)
          return { changed: true }
        return src
      },
      audit: ({ branch }, scope) => {
        calls.push(branch + '/' + scope)
        return report(branch, scope, finding, historical)
      },
    },
  )
  return { out, calls }
}

test('current digest and both A1 inputs complete all four scopes offline', async () => {
  const { out, calls } = await replay()
  assert.deepEqual(calls, ['main/all', 'main/production', 'staging/all', 'staging/production'])
  assert.equal(out.exitCode, 0)
  assert.deepEqual(out.grades, ['A'])
  for (const row of out.rows) {
    assert.equal(row.status, '完了')
    assert.deepEqual(row.grades, ['A'])
    assert.deepEqual(row.counts, {
      critical: 0,
      high: 0,
      moderate: 0,
      low: 0,
      info: 0,
      total: 0,
      ghsa: 0,
    })
    assert.deepEqual(row.notices, [])
  }
  assert.match(out.summary, /監査完了 4\/4/)
  assert.match(out.summary, /自動監視の対象となる再評価期限はありません/)
  assert.doesNotMatch(out.summary, /R06/)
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

test('pre-A1 reference still notifies both development scopes one day before R06', async () => {
  const { out } = await replay({ historical: true })
  assert.equal(out.exitCode, 0)
  assert.deepEqual(out.grades, ['A'])
  for (const row of out.rows) {
    const all = row.scope === 'all'
    assert.equal(row.counts.moderate, all ? 4 : 0)
    assert.equal(row.counts.ghsa, all ? 3 : 0)
    assert.deepEqual(row.notices, all ? [{ id: 'R06', deadline, days: 1 }] : [])
  }
})

for (const offset of [0, 1, 2]) {
  test('A1 stays clean at the former R06 deadline, day +' + offset, async () => {
    const { out } = await replay({ time: due + offset * 86400000 })
    assert.equal(out.exitCode, 0)
    assert.deepEqual(out.grades, ['A'])
    assert.doesNotMatch(out.summary, /R06|本日期限|日超過/)
  })

  test('pre-A1 R06 JST deadline, day +' + offset, async () => {
    const { out } = await replay({ historical: true, time: due + offset * 86400000 })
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

// Simulate a future range change on the development path. These five IDs
// are neither accepted findings nor historical high/critical advisories.
for (const [name, id, severity] of [
  ['glob', 'GHSA-3g3m-2fjr-6pw4', 'moderate'],
  ['minimatch', 'GHSA-g3hv-75wg-m249', 'moderate'],
  ['minimatch', 'GHSA-c859-jr93-m5j4', 'moderate'],
  ['glob', 'GHSA-ph72-6qx5-m2gq', 'moderate'],
  ['glob', 'GHSA-w4g8-mp59-hhc3', 'low'],
]) {
  test('A1 flags a new development finding for ' + id, async () => {
    const { out } = await replay({ finding: { name, id, severity } })
    assert.equal(out.exitCode, 1)
    assert.deepEqual(out.grades, ['C'])
    for (const row of out.rows) {
      assert.equal(row.status, '完了')
      const all = row.scope === 'all'
      assert.deepEqual(row.grades, [all ? 'C' : 'A'])
      if (all)
        assert(
          row.findings.some((f) => f.reason === 'new-advisory' && f.id === id && f.grade === 'C'),
        )
    }
  })
}
