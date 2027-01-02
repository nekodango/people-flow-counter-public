// Run explicitly: node --test --test-isolation=none .github/security/monitor/compare-checks.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareAudit, compareRun } from './compare.mjs'

const reviewed = JSON.parse(
  readFileSync(new URL('./fixtures/pre-abl.json', import.meta.url), 'utf8'),
)
const pose = '@tensorflow-models/pose-detection'
const utils = '@vue/test-utils'
const beautify = 'js-beautify'
const glob = 'node_modules/glob'
const prodGlob = 'node_modules/rimraf/node_modules/glob'
const mm1 = 'node_modules/editorconfig/node_modules/minimatch'
const mm2 = 'node_modules/glob/node_modules/minimatch'
const baseDate = '2026-12-14'
const due6 = '2026-12-26'
const due9 = '2027-01-11'
const levelNames = ['info', 'low', 'moderate', 'high', 'critical']

// Only the affected subgraph, with the same two nested versions as the lock.
function lockfile() {
  const node = (version, children = []) => ({
    version,
    dependencies: Object.fromEntries(children.map((k) => [k, '*'])),
  })
  return {
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { [pose]: '2.1.3' }, devDependencies: { [utils]: '2.4.11' } },
      ['node_modules/' + pose]: node('2.1.3', ['rimraf']),
      'node_modules/rimraf': node('3.0.2', ['glob']),
      [prodGlob]: node('7.2.3'),
      ['node_modules/' + utils]: node('2.4.11', [beautify]),
      'node_modules/js-beautify': node('1.15.4', ['glob', 'editorconfig']),
      'node_modules/editorconfig': node('1.0.7', ['minimatch']),
      [glob]: node('10.5.0', ['minimatch']),
      [mm1]: node('9.0.9'),
      [mm2]: node('9.0.9'),
    },
  }
}
const counts = { prod: 3, dev: 6, optional: 0, peer: 0, peerOptional: 0, total: 9 }
function recalculate(run) {
  const { vulnerabilities: v, metadata } = run.audit
  const totals = Object.fromEntries(levelNames.map((k) => [k, 0]))
  for (const w of Object.values(v)) totals[w.severity]++
  metadata.vulnerabilities = { ...totals, total: Object.keys(v).length }
  run.exitCode = Object.keys(v).length ? 1 : 0
}

function report(production) {
  function direct(id) {
    const { name, range, severity, cwe, cvss } = reviewed.advisories.find((a) => a.id === id)
    return {
      name,
      dependency: name,
      range,
      severity,
      cwe: [...cwe],
      cvss: { ...cvss },
      source: 1,
      title: 'test',
      url: 'https://github.com/advisories/' + id,
    }
  }
  const make = (name, via, effects, nodes = ['node_modules/' + name]) => ({
    name,
    isDirect: name === pose,
    ...reviewed.packages[name],
    via,
    effects,
    nodes,
  })
  const common = direct('GHSA-c6wh-w8c3-cv3g')
  const v = {
    [pose]: make(pose, ['rimraf'], []),
    rimraf: make('rimraf', ['glob'], [pose]),
    glob: make('glob', [common], ['rimraf'], [prodGlob]),
  }
  if (!production) {
    v.glob.nodes.push(glob)
    v.glob.via.push(direct('GHSA-3g3m-2fjr-6pw4'), 'minimatch')
    v.glob.effects.push(beautify)
    v[beautify] = make(beautify, ['editorconfig', 'glob'], [])
    v.editorconfig = make('editorconfig', ['minimatch'], [beautify])
    v.minimatch = make(
      'minimatch',
      [direct('GHSA-g3hv-75wg-m249'), direct('GHSA-c859-jr93-m5j4')],
      ['editorconfig', 'glob'],
      [mm1, mm2],
    )
  }
  const run = {
    audit: { auditReportVersion: 2, vulnerabilities: v, metadata: { dependencies: { ...counts } } },
  }
  recalculate(run)
  return run
}
function sample(asOf = baseDate) {
  const baseline = structuredClone(reviewed)
  const branches = {}
  for (const [branch, item] of Object.entries(baseline.branches)) {
    item.counts = { ...counts }
    branches[branch] = {
      lockBlob: item.lockBlob,
      manifestBlob: item.manifestBlob,
      lockfile: lockfile(),
      all: report(false),
      production: report(true),
    }
  }
  return { asOf, baseline, runtime: { node: '24.24.0', npm: '11.21.3' }, branches }
}
function one(s, scope = 'all') {
  const b = s.branches.main
  return compareAudit({ ...s, branch: 'main', scope, ...b, ...b[scope] })
}
const findings = (b) => b.all.audit.vulnerabilities
function extra(b, severity, id = 'GHSA-xxxx-xxxx-xxxx') {
  const g = findings(b).glob
  g.via.push({ ...g.via[1], severity, url: 'https://github.com/advisories/' + id })
  if (['high', 'critical'].includes(severity)) g.severity = severity
  recalculate(b.all)
}
function clear(run) {
  run.audit.vulnerabilities = {}
  recalculate(run)
}

// Numbers map to the original offline simulation. Assert all grades, not just
// the highest one, so dropped secondary findings fail these tests.
function scenario(number, title, expect, change = () => {}, reason) {
  test(String(number).padStart(2, '0') + ' ' + title, () => {
    const s = sample()
    change(s.branches.main, s)
    const result = compareRun(s)
    assert.deepEqual(result.grades, expect.split('+'), JSON.stringify(result))
    assert.equal(result.grade, expect[0])
    assert.equal(result.failed, /[CDE]/.test(expect))
    assert.equal(result.baselineReviewRequired, expect.includes('B'))
    if (reason)
      assert.ok(
        result.branches
          .flatMap((b) => b.scopes.flatMap((o) => o.findings))
          .some((f) => f.reason === reason),
      )
  })
}
scenario(1, 'approved scopes', 'A')
for (const [i, level] of ['critical', 'high', 'moderate', 'low'].entries()) {
  scenario(i + 2, 'new ' + level, i < 2 ? 'D' : 'C', (b) => extra(b, level), 'new-advisory')
}
scenario(6, 'ID substitution without count change', 'C+B', (b) => {
  findings(b).glob.via[1].url = 'https://github.com/advisories/GHSA-yyyy-yyyy-yyyy'
})
scenario(7, 'severity raised', 'D', (b) => {
  findings(b).glob.via[1].severity = findings(b).glob.severity = 'high'
  recalculate(b.all)
})
scenario(8, 'severity lowered', 'B', (b) => {
  findings(b).glob.via[1].severity = 'low'
})
function addPath(b) {
  const path = 'node_modules/@vue/test-utils/node_modules/glob'
  const p = b.lockfile.packages
  p[path] = { version: '10.5.0' }
  p['node_modules/' + utils].dependencies.glob = '10.5.0'
  findings(b).glob.nodes.push(path)
  for (const run of [b.all, b.production]) run.audit.metadata.dependencies.total++
}
scenario(9, 'same ID on another physical path', 'C', addPath, 'affected-added')
scenario(
  10,
  'development exposure reaches production',
  'C',
  (b) => {
    b.lockfile.packages[''].dependencies[utils] = '2.4.11'
    b.production = structuredClone(b.all)
  },
  'new-advisory',
)
scenario(
  11,
  'resolved high returns even if now low',
  'D',
  (b) => extra(b, 'low', 'GHSA-587h-7wmj-h5pm'),
  'recurrence',
)
scenario(12, 'one direct finding resolved', 'B', (b) => {
  findings(b).glob.via.splice(1, 1)
})
scenario(13, 'all clear', 'B', (b, s) => {
  for (const x of Object.values(s.branches)) {
    clear(x.all)
    clear(x.production)
  }
})
scenario(
  14,
  'fix candidate',
  'C',
  (b) => {
    findings(b).glob.fixAvailable = { name: 'glob', version: '15.0.0', isSemVerMajor: true }
  },
  'package-fixAvailable',
)
scenario(15, 'list order', 'A', (b) => {
  for (const p of Object.values(findings(b))) {
    p.nodes.reverse()
    p.via.reverse()
    p.effects.reverse()
    for (const v of p.via) v.cwe?.reverse()
  }
})
scenario(16, 'no result', 'E', (b) => {
  delete b.all.audit
})
scenario(17, 'truncated JSON', 'E', (b) => {
  b.all.audit = '{"auditReportVersion":'
})
scenario(18, 'network error with exit 1', 'E', (b) => {
  b.all.audit = { message: 'request failed', error: {} }
})
scenario(19, 'missing branch', 'E', (_, s) => {
  delete s.branches.staging
})
scenario(20, 'missing reference', 'E', (_, s) => {
  delete s.baseline
})
scenario(
  21,
  'first automated deadline',
  'C',
  (_, s) => {
    s.asOf = due6
  },
  'deadline',
)
scenario(22, 'staging only', 'C', (_, s) => extra(s.branches.staging, 'moderate'))
scenario(23, 'main unavailable and staging critical', 'D+E', (b, s) => {
  b.error = 'network'
  extra(s.branches.staging, 'critical')
})
scenario(24, 'unknown schema', 'E', (b) => {
  b.all.audit.auditReportVersion = 3
})
scenario(25, 'inconsistent totals', 'E', (b) => {
  b.all.audit.metadata.vulnerabilities.total++
})
scenario(
  26,
  'wider direct range',
  'C',
  (b) => {
    const wider = findings(b).glob.via[1]
    wider.range = '>=7.0.0 <13.0.7'
    b.production.audit.vulnerabilities.glob.via.push(structuredClone(wider))
  },
  'affected-added',
)
scenario(27, 'display text and internal number', 'A', (b) => {
  findings(b).glob.via[1].source++
  findings(b).glob.via[1].title = 'reworded'
})
scenario(
  28,
  'unexpected baseline digest',
  'E',
  (_, s) => {
    s.expectedDigest = 'f'.repeat(64)
    s.baseline = JSON.stringify(s.baseline)
  },
  'digest',
)
scenario(
  29,
  'another parent of a hoisted dependency',
  'C',
  (b) => {
    b.lockfile.packages['node_modules/' + utils].dependencies.glob = '10.5.0'
  },
  'route-added',
)
scenario(30, 'definition change', 'C', (b) => {
  b.lockBlob = 'e'.repeat(40)
})
scenario(31, 'runtime change', 'C', (_, s) => {
  s.runtime.npm = '11.21.4'
})
scenario(32, 'inconsistent exit', 'E', (b) => {
  b.production.exitCode = 0
})
scenario(33, 'production missing and all high', 'D+E', (b) => {
  delete b.production
  extra(b, 'high')
})
scenario(
  34,
  'physical version change',
  'C',
  (b) => {
    b.lockfile.packages[glob].version = '10.5.1'
  },
  'version',
)
scenario(35, 'unsupported range with high signal', 'D+E', (b) => {
  const v = findings(b).glob.via[1]
  v.severity = 'high'
  v.range = '^10.0.0'
})
scenario(
  36,
  'fewer affected development paths',
  'B',
  (b) => {
    b.lockfile.packages[mm1].version = '11.0.8'
    const v = findings(b)
    v.minimatch.nodes.shift()
    v.minimatch.effects.shift()
    delete v.editorconfig
    v[beautify].via.shift()
    recalculate(b.all)
  },
  'affected-removed',
)
scenario(37, 'new info', 'C', (b) => extra(b, 'info'))
scenario(
  38,
  'contradictory scopes cannot prove a resolution',
  'E',
  (b) => clear(b.all),
  'scope-conflict',
)
scenario(39, 'important, missing, due and improved', 'D+E+C+B', (b, s) => {
  b.all.error = 'network'
  s.asOf = due6
  const stage = s.branches.staging
  extra(stage, 'critical')
  findings(stage).glob.via.splice(1, 1)
})
scenario(
  40,
  'new indirect link',
  'C',
  (b) => {
    const path = 'node_modules/js-beautify/node_modules/minimatch'
    b.lockfile.packages['node_modules/js-beautify'].dependencies.minimatch = '9.0.9'
    b.lockfile.packages[path] = { version: '9.0.9' }
    for (const run of [b.all, b.production]) run.audit.metadata.dependencies.total++
    findings(b).minimatch.nodes.push(path)
    findings(b)[beautify].via.push('minimatch')
    findings(b).minimatch.effects.push(beautify)
  },
  'via-added',
)
scenario(41, 'deadline remains overdue', 'C', (_, s) => {
  s.asOf = '2026-12-27'
})
scenario(42, 'unexpected property', 'E', (b) => {
  findings(b).glob.unknown = true
})
scenario(43, 'unavailable policy plus high', 'D+E', (b, s) => {
  delete s.baseline
  extra(b, 'high')
})
scenario(44, 'unrelated commit', 'A', (b) => {
  b.commit = 'a'.repeat(40)
})

for (const [id, due, scope] of [
  ['R06', due6, 'all'],
  ['R09', due9, 'production'],
]) {
  for (const days of [8, 7, 1, 0, -1]) {
    const date = new Date(Date.parse(due + 'T00:00:00Z') - days * 86400000)
      .toISOString()
      .slice(0, 10)
    test(id + ' ' + date + ' JST', () => {
      const out = one(sample(date), scope)
      assert.equal(out.grade, days <= 0 ? 'C' : 'A')
      assert.equal(out.failed, days <= 0)
      const detail = { id, deadline: due, days }
      assert.deepEqual(out.notices, days > 0 && days <= 7 ? [detail] : [])
      assert.deepEqual(
        out.findings,
        days <= 0 ? [{ grade: 'C', reason: 'deadline', ...detail }] : [],
      )
    })
  }
  test(id + ' JST midnight', () => {
    const instant = Date.parse(due + 'T00:00:00+09:00')
    const at = (ms) => one(sample(new Date(ms).toISOString()), scope)
    assert.equal(at(instant - 1).grade, 'A')
    assert.equal(at(instant - 1).notices[0].days, 1)
    assert.equal(at(instant).grade, 'C')
    assert.equal(one(sample(due + 'T00:00:00+09:00'), scope).grade, 'C')
  })
}

test('manual review date gives only a development reminder', () => {
  const out = compareRun(sample('2026-12-19'))
  assert.equal(out.failed, false)
  for (const b of out.branches) {
    const [all, prod] = b.scopes
    assert.deepEqual(all.notices, [{ id: 'R06', deadline: due6, days: 7 }])
    assert.deepEqual(prod.notices, [])
    assert.equal(all.grade, 'A')
    assert.equal(prod.grade, 'A')
  }
})

test('only production remains on the development deadline', () => {
  const s = sample(due6)
  s.branches.main.lockfile.packages[glob].version = '14.0.6'
  s.branches.main.all = report(true)
  const out = one(s)
  assert.equal(out.grade, 'B')
  assert.equal(out.failed, false)
  assert.equal(out.baselineReviewRequired, true)
  assert.deepEqual(out.notices, [])
})

test('no stale reminders or deadline for a resolved scope', () => {
  for (const date of ['2026-12-19', due6, due9]) {
    const s = sample(date)
    clear(s.branches.main.all)
    clear(s.branches.main.production)
    for (const output of compareRun(s).branches[0].scopes) {
      assert.equal(output.grade, 'B')
      assert.deepEqual(output.notices, [])
      assert.equal(output.baselineReviewRequired, true)
    }
  }
})

test('overdue scope missing is unknown, other scope still due', () => {
  const s = sample(due9)
  s.branches.main.production.signal = 'SIGTERM'
  const [all, prod] = compareRun(s).branches[0].scopes
  assert.deepEqual(
    all.findings.map((f) => f.id),
    ['R06', 'R09'],
  )
  assert.deepEqual(prod.grades, ['E'])
  assert.equal(prod.baselineReviewRequired, false)
})

test('no automatic promotion of 4 → 3 → 4; reviewed removal detects a return', () => {
  const s = sample()
  const initial = structuredClone(s)
  assert.equal(one(s).grade, 'A')
  const [removed] = findings(s.branches.main).glob.via.splice(1, 1)
  assert.equal(one(s).baselineReviewRequired, true)
  assert.deepEqual(s.baseline, initial.baseline)
  assert.equal(one(initial).grade, 'A')
  const id = removed.url.split('/').at(-1)
  initial.baseline.advisories = initial.baseline.advisories.filter((v) => v.id !== id)
  const result = one(initial)
  assert.equal(result.grade, 'C')
  assert.ok(result.findings.some((f) => f.id === id && f.reason === 'new-advisory'))
})

test('preserve independent branch and command outcomes', () => {
  const s = sample()
  delete s.branches.staging.production
  const matrix = () => compareRun(s).branches.map((b) => b.scopes.map((r) => r.grade))
  assert.deepEqual(matrix(), [
    ['A', 'A'],
    ['A', 'E'],
  ])
  s.branches.staging.production = report(true)
  s.branches.main.error = 'fetch failed'
  extra(s.branches.staging, 'high')
  assert.deepEqual(matrix(), [
    ['E', 'E'],
    ['D', 'A'],
  ])
})

test('same GHSA count, path replaced', () => {
  const s = sample()
  const b = s.branches.main
  const packages = b.lockfile.packages
  for (const [key, old] of [
    ['glob', glob],
    ['minimatch', mm2],
  ]) {
    const path = 'node_modules/js-beautify/' + old
    packages[path] = packages[old]
    delete packages[old]
    findings(b)[key].nodes[1] = path
  }
  const output = one(s)
  assert.deepEqual(output.grades, ['C', 'B'])
  assert.ok(output.findings.some((f) => f.reason === 'affected-added'))
  assert.ok(output.findings.some((f) => f.reason === 'affected-removed'))
})

for (const [title, mutate] of [
  ['duplicate advisory', (b) => b.advisories.push(b.advisories[0])],
  ['duplicate review', (b) => b.reviews.push(b.reviews[0])],
  ['duplicate route', (b) => b.reviews[0].routes.push(b.reviews[0].routes[0])],
  ['duplicate history', (b) => b.resolvedSevere.push(b.resolvedSevere[0])],
  ['conflicting history', (b) => b.resolvedSevere.push(b.advisories[0].id)],
  [
    'invalid deadline',
    (b) => {
      b.reviews[0].deadline = '2026-02-29'
    },
  ],
  [
    'wrong review scope',
    (b) => {
      b.reviews[0].scope = 'production'
    },
  ],
  [
    'unassigned manual review',
    (b) => {
      b.reviews[0].id = 'R01'
    },
  ],
  [
    'unknown severity',
    (b) => {
      b.advisories[0].severity = 'other'
    },
  ],
  [
    'missing branch',
    (b) => {
      delete b.branches.main
    },
  ],
  [
    'missing rules',
    (b) => {
      delete b.advisories
    },
  ],
  [
    'unsupported baseline',
    (b) => {
      b.schemaVersion = 2
    },
  ],
  [
    'unrecognized path version',
    (b) => {
      b.reviews[0].routes[0][0] = 'node_modules/a@next'
    },
  ],
]) {
  test('reject reference: ' + title, () => {
    const s = sample()
    mutate(s.baseline)
    assert.deepEqual(one(s).grades, ['E'])
  })
}

for (const [title, mutate] of [
  [
    'missing time',
    (s) => {
      delete s.asOf
    },
  ],
  [
    'invalid calendar date',
    (s) => {
      s.asOf = '2026-04-31'
    },
  ],
  [
    'ambiguous local timestamp',
    (s) => {
      s.asOf = '2026-12-26T00:00:00'
    },
  ],
  [
    'missing lockfile',
    (_, b) => {
      delete b.lockfile
    },
  ],
  [
    'signal with valid JSON',
    (_, b) => {
      b.all.signal = 'SIGKILL'
    },
  ],
  [
    'abnormal exit',
    (_, b) => {
      b.all.exitCode = 2
    },
  ],
  [
    'empty report exit 1',
    (_, b) => {
      clear(b.all)
      b.all.exitCode = 1
    },
  ],
  [
    'unknown severity',
    (_, b) => {
      findings(b).glob.severity = 'other'
    },
  ],
  [
    'unknown path',
    (_, b) => {
      findings(b).glob.nodes.push('node_modules/unknown')
    },
  ],
  [
    'bad type',
    (_, b) => {
      findings(b).glob.isDirect = 0
    },
  ],
  [
    'unexpected fix metadata',
    (_, b) => {
      findings(b).glob.fixAvailable = {}
    },
  ],
  [
    'unsupported range',
    (_, b) => {
      findings(b).glob.via[1].range = '>=9.0.0 || ^12'
    },
  ],
  [
    'duplicate via',
    (_, b) => {
      findings(b).rimraf.via.push('glob')
    },
  ],
  [
    'duplicate node',
    (_, b) => {
      findings(b).glob.nodes.push(glob)
    },
  ],
]) {
  test('reject input: ' + title, () => {
    const s = sample()
    mutate(s, s.branches.main)
    assert.deepEqual(one(s).grades, ['E'])
  })
}

test('independent severe evidence survives a bad sibling', () => {
  const s = sample()
  const v = findings(s.branches.main)
  v.glob.via[1].range = 'unrecognized'
  v.minimatch.via[0].severity = 'critical'
  const out = one(s)
  assert.deepEqual(out.grades, ['D', 'E'])
  assert.ok(out.findings.some((x) => x.id === 'GHSA-g3hv-75wg-m249'))
})

test('no external prose in structured findings', () => {
  const s = sample()
  const label = 'private diagnostic text'
  s.branches.staging.error = label
  findings(s.branches.main).glob.via[1].title = label
  assert.equal(JSON.stringify(compareRun(s)).includes(label), false)
})

test('deterministic, no input mutations, no dependence on array order', () => {
  const s = sample(due6)
  extra(s.branches.main, 'critical')
  const before = structuredClone(s)
  const expected = compareRun(s)
  assert.deepEqual(compareRun(s), expected)
  assert.deepEqual(s, before)
  findings(s.branches.main).glob.via.reverse()
  s.baseline.reviews.reverse()
  s.baseline.advisories.reverse()
  assert.deepEqual(compareRun(s), expected)
})

test('branch-specific definitions and counts', () => {
  const s = sample()
  s.branches.main.lockBlob = s.branches.staging.lockBlob
  s.baseline.branches.staging.counts.total++
  const [main, staging] = compareRun(s).branches
  assert.equal(main.scopes[0].findings[0].reason, 'dependency-input')
  assert.equal(staging.scopes[0].findings[0].reason, 'dependency-counts')
})

test('same shared parent cannot have two approved versions', () => {
  const s = sample()
  s.baseline.reviews[0].routes[0][0] = 'node_modules/@vue/test-utils@2.4.10'
  assert.deepEqual(one(s).grades, ['E'])
})

test('advance notice does not hide a different overdue review', () => {
  const s = sample('2027-01-04')
  const out = one(s)
  assert.deepEqual(out.notices, [{ id: 'R09', deadline: due9, days: 7 }])
  assert.deepEqual(out.findings, [
    { grade: 'C', reason: 'deadline', id: 'R06', deadline: due6, days: -9 },
  ])
})

test('a serious count in a truncated report is provisional, never clean', () => {
  const s = sample()
  const v = s.branches.main.all.audit.metadata.vulnerabilities
  v.high = 1
  assert.deepEqual(one(s).grades, ['D', 'E'])
})

test('new direct finding is attributed only to versions in range', () => {
  const s = sample()
  extra(s.branches.main, 'high')
  const detail = one(s).findings.find((x) => x.reason === 'new-advisory')
  assert.deepEqual(detail.paths, [{ path: glob, version: '10.5.0' }])
})

test('working with JSON text returns the same data as parsed objects', () => {
  const s = sample()
  const initial = compareRun(s)
  s.baseline = JSON.stringify(s.baseline)
  s.branches.main.all.audit = JSON.stringify(s.branches.main.all.audit)
  assert.deepEqual(compareRun(s), initial)
})

test('missing caller context is never accepted', () => {
  assert.equal(compareAudit().grade, 'E')
  assert.equal(compareRun().grade, 'E')
  const s = sample()
  delete s.branches.main.lockBlob
  assert.equal(one(s).grade, 'E')
})

function assertAnomaly(output, reason) {
  assert.deepEqual(output.grades, ['E'])
  assert.equal(output.failed, true)
  assert.equal(output.baselineReviewRequired, false)
  assert.ok(output.findings.some((f) => f.reason === reason))
}

for (const branch of ['main', 'staging']) {
  for (const scope of ['all', 'production']) {
    test(branch + ' missing shared advisory in ' + scope, () => {
      const s = sample()
      clear(s.branches[branch][scope])
      const result = compareRun(s)
      assert.deepEqual(result.grades, ['E'])
      assert.equal(result.failed, true)
      assert.equal(result.baselineReviewRequired, false)
      for (const part of result.branches) {
        if (part.branch === branch) {
          for (const out of part.scopes) assertAnomaly(out, 'scope-conflict')
        } else assert.equal(part.grade, 'A')
      }
    })
  }
}

test('production resolution leaves the same advisory on the development glob only', () => {
  const s = sample()
  const b = s.branches.main
  const v = findings(b)
  b.lockfile.packages[prodGlob].version = '14.0.6'
  v.glob.nodes.shift()
  v.glob.effects.shift()
  delete v.rimraf
  delete v[pose]
  recalculate(b.all)
  clear(b.production)
  const result = compareRun(s)
  assert.deepEqual(result.grades, ['B'])
  assert.equal(result.baselineReviewRequired, true)
  assert.ok(
    result.branches[0].scopes[0].findings.some(
      (f) =>
        f.reason === 'affected-removed' && f.item === prodGlob && f.id === 'GHSA-c6wh-w8c3-cv3g',
    ),
  )
})

test('omit dev preserves devOptional and allows development-only hits', () => {
  const s = sample()
  const p = s.branches.main.lockfile.packages
  p[prodGlob].devOptional = true
  p[glob].dev = true
  assert.deepEqual(compareRun(s).grades, ['A'])
})

test('production cannot substitute a development path for the nested glob', () => {
  const s = sample()
  s.branches.main.production.audit.vulnerabilities.glob.nodes = [glob]
  assertAnomaly(one(s, 'production'), 'node')
})

test('one missing instance among two affected production paths', () => {
  const s = sample()
  const b = s.branches.main
  const path = 'node_modules/' + pose + '/node_modules/glob'
  b.lockfile.packages['node_modules/' + pose].dependencies.glob = '7.2.3'
  b.lockfile.packages[path] = { version: '7.2.3' }
  for (const run of [b.all, b.production]) run.audit.metadata.dependencies.total++
  findings(b).glob.nodes.push(path)
  assertAnomaly(one(s, 'production'), 'missing-affected-node')
  const incomplete = compareRun(s)
  assert.equal(incomplete.grade, 'E')
  assert.equal(incomplete.baselineReviewRequired, false)
  b.production.audit.vulnerabilities.glob.nodes.push(path)
  assert.deepEqual(compareRun(s).grades, ['C'])
})

for (const key of ['severity', 'range']) {
  test('shared advisory disagrees on ' + key, () => {
    const s = sample()
    const run = s.branches.main.production
    const g = run.audit.vulnerabilities.glob
    if (key === 'severity') g.via[0].severity = g.severity = 'low'
    else g.via[0].range = '<=14.0.4'
    recalculate(run)
    const out = compareRun(s)
    assert.equal(out.grade, 'E')
    assert.equal(out.baselineReviewRequired, false)
    for (const o of out.branches[0].scopes)
      assert.ok(o.findings.some((f) => f.reason === 'scope-conflict'))
  })
}

test('a scope conflict preserves a separate critical signal and a valid improvement', () => {
  const s = sample()
  clear(s.branches.main.production)
  const b = s.branches.staging
  extra(b, 'critical')
  findings(b).glob.via.splice(1, 1)
  const out = compareRun(s)
  assert.deepEqual(out.grades, ['D', 'E', 'B'])
  assert.equal(out.grade, 'D')
  assert.deepEqual(
    out.branches.map((b) => b.grades),
    [['E'], ['D', 'B']],
  )
  assert.equal(out.branches[0].baselineReviewRequired, false)
  assert.equal(out.branches[1].baselineReviewRequired, true)
})

for (const [label, change, reason] of [
  ['missing via', (v) => v[beautify].via.pop(), 'missing-via'],
  ['missing effect', (v) => v.glob.effects.pop(), 'missing-effect'],
  ['unknown via', (v) => v[beautify].via.push('unknown'), 'indirect'],
  ['unknown effect', (v) => v.glob.effects.push('unknown'), 'schema'],
  ['self via', (v) => v.glob.via.push('glob'), 'indirect'],
  ['self effect', (v) => v.glob.effects.push('glob'), 'missing-via'],
  ['missing matching node', (v) => v.minimatch.nodes.shift(), 'missing-affected-node'],
  [
    'aggregate below direct',
    (v) => {
      v.minimatch.severity = 'low'
    },
    'severity-conflict',
  ],
]) {
  test('inconsistent report: ' + label, () => {
    const s = sample()
    const b = s.branches.main
    change(findings(b))
    recalculate(b.all)
    assertAnomaly(one(s), reason)
    const out = compareRun(s)
    assert.deepEqual(out.grades, ['E'])
    assert.equal(out.baselineReviewRequired, false)
  })
}

test('a node without a direct match or indirect cause is inconsistent', () => {
  const s = sample()
  s.branches.main.lockfile.packages[mm1].version = '11.0.8'
  assertAnomaly(one(s), 'unexplained-node')
})

test('both halves of a removed link are an improvement', () => {
  const s = sample()
  const v = findings(s.branches.main)
  v[beautify].via.pop()
  v.glob.effects.pop()
  const result = one(s)
  assert.deepEqual(result.grades, ['B'])
  assert.deepEqual(result.findings.map((f) => f.reason).sort(), ['effects-removed', 'via-removed'])
})

test('consistent reduction in direct and package severity', () => {
  const s = sample()
  const b = s.branches.main
  const w = findings(b).minimatch
  for (const item of w.via) item.severity = 'low'
  w.severity = 'low'
  recalculate(b.all)
  assert.deepEqual(compareRun(s).grades, ['B'])
})

test('aggregate may exceed all direct severities when there is an indirect cause', () => {
  const s = sample()
  const v = findings(s.branches.main)
  v.glob.via[0].severity = v.glob.via[1].severity = 'low'
  assert.deepEqual(one(s).grades, ['B'])
})

const historical = 'GHSA-587h-7wmj-h5pm'
for (const [label, fail] of [
  [
    'SIGTERM',
    (b) => {
      b.all.signal = 'SIGTERM'
    },
  ],
  [
    'SIGKILL',
    (b) => {
      b.all.signal = 'SIGKILL'
    },
  ],
  [
    'process error',
    (b) => {
      b.all.error = 'timeout'
    },
  ],
  [
    'exit code',
    (b) => {
      b.all.exitCode = 2
    },
  ],
  [
    'invalid date',
    (_, s) => {
      s.asOf = '2026-12-32'
    },
  ],
]) {
  test('provisional severe recurrence with ' + label, () => {
    const s = sample()
    const b = s.branches.main
    extra(b, 'low', historical)
    fail(b, s)
    const out = compareRun(s)
    assert.deepEqual(out.grades, ['D', 'E'])
    assert.equal(out.grade, 'D')
    assert.equal(out.failed, true)
    assert.equal(out.baselineReviewRequired, false)
    const signals = out.branches[0].scopes[0].findings.filter((f) => f.grade === 'D')
    assert.deepEqual(signals, [{ grade: 'D', reason: 'unverified-advisory', id: historical }])
  })
}

for (const [label, change, reason] of [
  [
    'missing baseline',
    (s) => {
      delete s.baseline
    },
    'missing-baseline',
  ],
  ['invalid history', (s) => s.baseline.resolvedSevere.push(historical), 'schema'],
  ['invalid reference', (s) => s.baseline.reviews.push(s.baseline.reviews[0]), 'review'],
  [
    'digest mismatch',
    (s) => {
      s.baseline = JSON.stringify(s.baseline)
      s.expectedDigest = '0'.repeat(64)
    },
    'digest',
  ],
  [
    'broken JSON',
    (s) => {
      s.branches.main.all.audit = '{"vulnerabilities":'
    },
    'invalid-json',
  ],
]) {
  test('no trusted recurrence on SIGTERM with ' + label, () => {
    const s = sample()
    const b = s.branches.main
    extra(b, 'low', historical)
    b.all.signal = 'SIGTERM'
    change(s)
    assertAnomaly(one(s), reason)
  })
}

test('high severity survives SIGTERM even without trusted history', () => {
  const s = sample()
  const b = s.branches.main
  extra(b, 'high')
  b.all.signal = 'SIGTERM'
  delete s.baseline
  const out = one(s)
  assert.deepEqual(out.grades, ['D', 'E'])
  assert.ok(out.findings.some((f) => f.reason === 'unverified-advisory'))
  assert.equal(out.baselineReviewRequired, false)
})

test('a direct-only package cannot invent a higher aggregate severity', () => {
  const s = sample()
  const b = s.branches.main
  for (const item of findings(b).minimatch.via) item.severity = 'low'
  assertAnomaly(one(s), 'severity-conflict')
})

// The comparison scenarios above deliberately model the previous exposure.
// Test the migrated reference separately, using the recorded all-scope report.
test('pre-A1 reference retains R06, all prior severe IDs and the confirmed parse5 fix', () => {
  const current = JSON.parse(readFileSync(new URL('./fixtures/pre-a1.json', import.meta.url)))
  const { vulnerabilities } = JSON.parse(
    readFileSync(new URL('./fixtures/abl-brace-all.json', import.meta.url)),
  )
  const [review] = current.reviews
  assert.equal(current.reviews.length, 1)
  assert.equal(review.id, 'R06')
  assert.equal(review.scope, 'development')
  assert.deepEqual(review.routes, reviewed.reviews.find((r) => r.id === 'R06').routes)
  assert.deepEqual(
    current.resolvedSevere.toSorted(),
    [...reviewed.resolvedSevere, 'GHSA-wp8c-jm64-5g84'].sort(),
  )
  assert.deepEqual(Object.keys(current.packages).sort(), Object.keys(vulnerabilities).sort())
  const ids = []
  for (const [name, item] of Object.entries(vulnerabilities)) {
    const { range, severity, fixAvailable } = item
    assert.deepEqual(current.packages[name], { range, severity, fixAvailable })
    for (const v of item.via) if (typeof v === 'object') ids.push(v.url.split('/').at(-1))
  }
  assert.deepEqual(current.advisories.map((v) => v.id).sort(), ids.sort())
  assert(!ids.includes('GHSA-6jwq-xf8q-xcwh'))
})

test('current reference has no accepted findings or pending deadlines and keeps all 12 severe IDs', () => {
  const current = JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url)))
  assert.deepEqual(current.reviews, [])
  assert.deepEqual(current.packages, {})
  assert.deepEqual(current.advisories, [])
  assert.equal(current.resolvedSevere.length, 12)
  assert.deepEqual(
    current.resolvedSevere.toSorted(),
    [...reviewed.resolvedSevere, 'GHSA-wp8c-jm64-5g84'].sort(),
  )
})
