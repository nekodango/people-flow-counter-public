// Offline checks. Neither npm nor the GitHub API is called.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { auditScope, definitions, github, validateDefinitions } from './run.mjs'
import { historicalMonitor } from './historical-monitor.mjs'
import './current-checks.mjs'

const { baseline, monitor } = await historicalMonitor()
const context = {
  repository: 'nekodango/people-flow-counter-public',
  ref: 'refs/heads/main',
  event: 'workflow_dispatch',
  mode: 'audit',
  sha: '1'.repeat(40),
}
const stage = '2'.repeat(40)
const ref = { ref: 'refs/heads/staging', object: { type: 'commit', sha: stage } }
const registry = 'https://registry.npmjs.org/'
const poison =
  '\n## [link](https://invalid.example/)\u0001\n::error::SYNTHETIC_SECRET\n' + 'z'.repeat(2000)
const branchOf = (sha) => (sha === stage ? 'staging' : 'main')
const now = new Date('2026-12-14T00:00:00Z')

// Project only the reviewed chains. Pad the physical count with inert
// entries so the real digest and counts can be checked without a checkout.
function fixture(branch, production = false) {
  const { counts, ...ids } = baseline.branches[branch]
  const packages = { '': { dependencies: {}, devDependencies: {} } }
  const vulnerabilities = {}
  for (const review of baseline.reviews) {
    if (production && review.scope === 'development') continue
    for (const route of review.routes) {
      let parent = '',
        previous
      for (const entry of route) {
        const cut = entry.lastIndexOf('@')
        const path = entry.slice(0, cut)
        const name = path.split('node_modules/').at(-1)
        const group = !parent && review.scope === 'development' ? 'devDependencies' : 'dependencies'
        packages[parent][group][name] = '*'
        packages[path] ??= { version: entry.slice(cut + 1), dependencies: {} }
        const info = baseline.packages[name]
        if (info) {
          const item = (vulnerabilities[name] ??= {
            ...info,
            name,
            isDirect: !parent,
            via: [],
            effects: [],
            nodes: [],
          })
          if (!item.nodes.includes(path)) item.nodes.push(path)
          if (previous && !previous.via.includes(name)) {
            previous.via.push(name)
            item.effects.push(previous.name)
          }
          previous = item
        }
        parent = path
      }
    }
  }
  for (const { id, ...entry } of baseline.advisories) {
    if (production && id !== 'GHSA-c6wh-w8c3-cv3g') continue
    vulnerabilities[entry.name].via.push({
      ...entry,
      dependency: entry.name,
      url: 'https://github.com/advisories/' + id,
      title: 'fixture',
      source: 1,
    })
  }
  for (let n = Object.keys(packages).length; n <= counts.total; n++)
    packages['node_modules/pad' + n] = { version: '1.0.0' }
  const total = Object.keys(vulnerabilities).length
  const metadata = {
    dependencies: counts,
    vulnerabilities: { info: 0, low: 0, moderate: total, high: 0, critical: 0, total },
  }
  return {
    source: { ...ids, files: { branch }, lockfile: { lockfileVersion: 3, packages } },
    run: { exitCode: 1, audit: { auditReportVersion: 2, vulnerabilities, metadata } },
  }
}
function clear(run) {
  run.exitCode = 0
  run.audit.vulnerabilities = {}
  run.audit.metadata.vulnerabilities.moderate = run.audit.metadata.vulnerabilities.total = 0
}
function high(run) {
  const w = run.audit.vulnerabilities.minimatch
  w.severity = w.via[0].severity = 'high'
  run.audit.metadata.vulnerabilities.moderate--
  run.audit.metadata.vulnerabilities.high++
}
function fewer(run) {
  run.audit.vulnerabilities.minimatch.via.pop()
}
function simulate(change = () => {}, options = {}, ctx = {}) {
  return monitor(
    { ...context, ...ctx },
    {
      now,
      api: async () => ref,
      getNpm: () => baseline.runtime.npm,
      nodeVersion: baseline.runtime.node,
      load: async (_, sha) => fixture(branchOf(sha)).source,
      audit: ({ branch }, scope) => {
        const { run } = fixture(branch, scope === 'production')
        change(run, branch, scope)
        return run
      },
      ...options,
    },
  )
}
function expect(out, ...grades) {
  assert.deepEqual(out.grades, grades)
  assert.equal(out.exitCode, grades.some((g) => 'CDE'.includes(g)) ? 1 : 0)
  assert.equal(out.rows.length, 4)
}

test('approved reports pass and distinguish package counts from IDs', async () => {
  const out = await simulate()
  expect(out, 'A')
  assert.deepEqual(
    out.rows.map((r) => [r.status, r.counts.moderate, r.counts.ghsa]),
    [
      ['完了', 6, 4],
      ['完了', 3, 1],
      ['完了', 6, 4],
      ['完了', 3, 1],
    ],
  )
  assert.match(out.summary, /4\/4/)
  assert.match(out.summary, /R01～R05/)
  assert.doesNotMatch(out.summary, /通知テスト/)
})
test('exit zero and all clear are improvements, partial improvement also passes', async () => {
  const out = await simulate(clear)
  expect(out, 'B')
  assert.match(out.summary, /0\/0\/0\/0\/0\|0/)
  assert.match(out.summary, /基準更新の要否/)
  expect(
    await simulate((r, b, s) => {
      if (s === 'all') fewer(r)
    }),
    'B',
  )
})
test('only development remains when production is legitimately resolved', async () => {
  const out = await simulate(
    (r, b, s) => {
      if (s === 'production') return clear(r)
      const v = r.audit.vulnerabilities
      delete v.rimraf
      delete v['@tensorflow-models/pose-detection']
      v.glob.nodes = v.glob.nodes.filter((p) => !p.includes('rimraf'))
      v.glob.effects = v.glob.effects.filter((p) => p !== 'rimraf')
      r.audit.metadata.vulnerabilities.total = r.audit.metadata.vulnerabilities.moderate = 4
    },
    {
      load: async (_, sha) => {
        const { source } = fixture(branchOf(sha))
        source.lockfile.packages['node_modules/rimraf/node_modules/glob'].version = '14.0.6'
        return source
      },
    },
  )
  expect(out, 'B')
  assert.equal(out.rows[0].counts.ghsa, 4)
})
test('JST seven-day reminder passes, due and overdue fail', async () => {
  const on = (date) => simulate(undefined, { now: new Date(date + 'T15:00:00Z') })
  const soon = await on('2026-12-18')
  expect(soon, 'A')
  assert.match(soon.summary, /あと7日/)
  const due = await on('2026-12-25')
  expect(due, 'C')
  assert.match(due.summary, /本日期限/)
  const late = await on('2027-01-11')
  expect(late, 'C')
  assert.match(late.summary, /1日超過/)
})
test('severe finding fails and is identified', async () => {
  const out = await simulate((r, b, s) => {
    if (s === 'all') high(r)
  })
  expect(out, 'D')
  assert.match(out.summary, /moderate → high/)
})
test('runtime drift and improvement are both visible', async () => {
  const node = await simulate(undefined, { nodeVersion: '26.0.0' })
  expect(node, 'C')
  const out = await simulate(clear, { getNpm: () => '99.0.0' })
  expect(out, 'C', 'B')
  assert.match(out.summary, /実行版の変更/)
})
test('unavailable main does not hide staging severity', async () => {
  const out = await simulate(
    (r, b, s) => {
      if (s === 'all') high(r)
    },
    {
      load: async (_, sha) => {
        if (sha === context.sha) throw Error(poison)
        return fixture('staging').source
      },
    },
  )
  expect(out, 'D', 'E')
  assert.deepEqual(
    out.rows.map((r) => r.grade),
    ['E', 'E', 'D', 'A'],
  )
  assert.match(out.summary, /重大指摘/)
  assert.match(out.summary, /監査不完全/)
  assert.doesNotMatch(out.summary, /SYNTHETIC/)
})
test('incomplete audit prioritizes retry over provisional improvement', async () => {
  const out = await simulate((r, b, s) => {
    if (b === 'staging') clear(r)
    else if (s === 'all') r.signal = 'SIGTERM'
  })
  expect(out, 'E', 'B')
  assert.match(out.summary, /3\/4/)
  assert.match(out.summary, /改善は参考/)
  assert.doesNotMatch(out.summary, /基準更新の要否/)
})
test('failed staging ref is not counted as a clean report', async () => {
  const out = await simulate(undefined, {
    api: async () => {
      throw Error(poison)
    },
  })
  expect(out, 'E')
  assert.match(out.summary, /2\/4/)
  assert.match(out.summary, /staging 全依存\|未実施\|E\|—\|—/)
  assert.equal(out.rows[0].grade, 'A')
})
test('baseline digest mismatch blocks both branches before sending data', async () => {
  let sent = 0
  const out = await simulate(undefined, {
    readBaseline: () => JSON.stringify(baseline),
    audit: () => sent++,
  })
  expect(out, 'E')
  assert.match(out.summary, /ハッシュ不一致/)
  assert.equal(sent, 0)
})
test('notification test intentionally fails without reading inputs or auditing', async () => {
  let calls = 0
  const forbidden = () => calls++
  const out = await simulate(
    undefined,
    { api: forbidden, getNpm: forbidden, readBaseline: forbidden, audit: forbidden },
    { mode: 'notification-test' },
  )
  assert.equal(calls, 0)
  assert.equal(out.exitCode, 1)
  assert.match(out.summary, /通知テスト/)
  assert.match(out.summary, /意図的な失敗/)
  assert.doesNotMatch(out.summary, /GHSA|総合判定/)
})
test('untrusted dispatch contexts cannot run either mode', async () => {
  let calls = 0
  for (const input of [
    { repository: 'someone/fork' },
    { event: 'push' },
    { ref: 'refs/heads/staging' },
    { sha: 'main' },
    { mode: poison },
    { mode: 'notification-test', ref: 'refs/tags/main' },
  ]) {
    const out = await simulate(undefined, { api: () => calls++ }, input)
    assert.equal(out.exitCode, 1)
    assert.match(out.summary, /実行条件/)
    assert.doesNotMatch(out.summary, /通知テスト|SYNTHETIC/)
  }
  assert.equal(calls, 0)
})

function inputs(change = () => {}) {
  const manifest = { name: 'demo', version: '1.0.0', dependencies: { demo: '^1.0.0' } }
  const item = {
    version: '1.0.0',
    resolved: registry + 'demo/-/demo-1.0.0.tgz',
    integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
  }
  const lock = {
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    packages: { '': structuredClone(manifest), 'node_modules/demo': item },
  }
  change(manifest, lock, item)
  return {
    'package.json': Buffer.from(JSON.stringify(manifest)),
    'package-lock.json': Buffer.from(JSON.stringify(lock)),
  }
}
function gitFixture() {
  const files = inputs()
  const tree = '3'.repeat(40)
  const entries = []
  const data = {
    'ref/heads/staging': ref,
    ['commits/' + context.sha]: { sha: context.sha, tree: { sha: tree } },
    ['trees/' + tree]: { sha: tree, truncated: false, tree: entries },
  }
  for (const [path, bytes] of Object.entries(files)) {
    const sha = createHash('sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex')
    entries.push({ path, sha, mode: '100644', type: 'blob', size: bytes.length })
    data['blobs/' + sha] = {
      sha,
      size: bytes.length,
      content: bytes.toString('base64'),
      encoding: 'base64',
    }
  }
  return {
    files,
    data,
    entries,
    api: async (k) => data[k],
    approved: { manifestBlob: entries[0].sha, lockBlob: entries[1].sha },
  }
}

test('fixed GitHub endpoints fetch only the commit, root tree and two exact blobs', async () => {
  const { files, data, approved, entries } = gitFixture()
  const seen = []
  const api = github('', async (url, options) => {
    const prefix = 'https://api.github.com/repos/' + context.repository + '/git/'
    assert.ok(url.startsWith(prefix))
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    const key = url.slice(prefix.length)
    seen.push(key)
    return Response.json(data[key])
  })
  const src = await definitions(api, context.sha, approved)
  assert.deepEqual(src.files, files)
  assert.deepEqual(seen, [
    'commits/' + context.sha,
    'trees/' + '3'.repeat(40),
    ...entries.map((e) => 'blobs/' + e.sha),
  ])
})
test('a changed manifest or lock holds just that branch without sending it', async () => {
  const { api, approved } = gitFixture()
  for (const k of Object.keys(approved)) {
    const held = await definitions(api, context.sha, { ...approved, [k]: '0'.repeat(40) })
    assert.equal(held.changed, true)
    const sent = []
    const out = await simulate((_, b) => sent.push(b), {
      load: async (_, sha) => (sha === stage ? held : fixture('main').source),
    })
    expect(out, 'E', 'C')
    assert.deepEqual(sent, ['main', 'main'])
    assert.match(out.summary, /依存定義変更・送信保留/)
    assert.match(out.summary, /未実施\|E＋C\|—/)
  }
})
for (const [label, change] of [
  [
    'wrong commit',
    ({ data }) => {
      data['commits/' + context.sha].sha = stage
    },
  ],
  ['missing file', ({ entries }) => entries.pop()],
  [
    'symlink',
    ({ entries }) => {
      entries[0].mode = '120000'
    },
  ],
  [
    'excessive size',
    ({ entries }) => {
      entries[0].size = 2 ** 21
    },
  ],
  [
    'blob ID mismatch',
    ({ data, entries }) => {
      data['blobs/' + entries[1].sha].sha = stage
    },
  ],
  [
    'blob content mismatch',
    ({ data, entries, files }) => {
      const bytes = Buffer.from(files['package.json'])
      bytes[0]++
      data['blobs/' + entries[0].sha].content = bytes.toString('base64')
    },
  ],
]) {
  test('no submission on ' + label, async () => {
    const git = gitFixture()
    change(git)
    let sent = 0
    const out = await simulate(undefined, {
      load: () => definitions(git.api, context.sha, git.approved),
      audit: () => sent++,
    })
    expect(out, 'E')
    assert.equal(sent, 0)
    assert.match(out.summary, /0\/4/)
  })
}
test('reject malformed definitions, unsupported locks, workspaces and integrity', () => {
  assert.throws(() => validateDefinitions({ ...inputs(), 'package.json': Buffer.from('{') }))
  for (const change of [
    (_, lock) => {
      lock.lockfileVersion = 2
    },
    (m) => {
      m.dependencies.demo = '2.0.0'
    },
    (m) => {
      m.workspaces = ['*']
    },
    (_, lock, item) => {
      item.link = true
    },
    (_, lock, item) => {
      delete item.integrity
    },
    (_, lock, item) => {
      item.integrity = 'sha512-invalid'
    },
    (_, lock, item) => {
      item.resolved = 'https://invalid.example/demo.tgz'
    },
  ])
    assert.throws(() => validateDefinitions(inputs(change)))
})
test('reject Git, local, remote, and unapproved alias sources before audit', async () => {
  for (const spec of [
    'git+https://invalid.example/repo',
    'file:../local',
    'user/repo',
    'https://invalid.example/a',
    'npm:pkg@file:./pkg',
  ]) {
    let calls = 0
    const files = inputs((m, l) => {
      m.dependencies.demo = l.packages[''].dependencies.demo = spec
    })
    const result = await simulate(undefined, {
      load: () => ({ lockfile: validateDefinitions(files) }),
      audit: () => calls++,
    })
    expect(result, 'E')
    assert.equal(calls, 0)
  }
})

const success = { status: 0, stdout: Buffer.from('{}'), stderr: Buffer.alloc(0) }
test('fixed CLI, no shell or inherited secrets, fresh two-file folders on both scopes', () => {
  const dirs = []
  for (const scope of ['all', 'production']) {
    const result = auditScope(inputs(), scope, (cmd, args, opts) => {
      assert.equal(cmd, process.execPath)
      assert.equal(opts.shell, false)
      assert.ok(opts.timeout <= 65000 && opts.maxBuffer <= 1024 * 1024)
      assert.equal(args[1], 'audit')
      for (const arg of [
        '--json',
        '--ignore-scripts',
        '--package-lock-only',
        '--registry=' + registry,
        '--fetch-retries=1',
      ])
        assert.ok(args.includes(arg))
      assert.equal(args.includes('--omit=dev'), scope === 'production')
      assert.deepEqual(Object.keys(opts.env).sort(), [
        'HOME',
        'NPM_CONFIG_CACHE',
        'NPM_CONFIG_GLOBALCONFIG',
        'NPM_CONFIG_IGNORE_SCRIPTS',
        'NPM_CONFIG_UPDATE_NOTIFIER',
        'NPM_CONFIG_USERCONFIG',
        'PATH',
        'TMPDIR',
      ])
      assert.deepEqual(readdirSync(opts.cwd).sort(), ['package-lock.json', 'package.json'])
      dirs.push(opts.cwd)
      return success
    })
    assert.equal(result.exitCode, 0)
    assert.ok(!existsSync(dirname(dirs.at(-1))))
  }
  assert.notEqual(dirs[0], dirs[1])
})
test('exit 1 requires a matching report and never proves success by itself', async () => {
  for (const status of [0, 1]) {
    const out = await simulate((r) => {
      if (status === 1) clear(r)
      r.exitCode = status
    })
    expect(out, 'E')
    assert.match(out.summary, /終了コード/)
  }
})
for (const [label, proc, issue] of [
  [
    'registry failure',
    {
      status: 1,
      stdout: Buffer.from(JSON.stringify({ error: { code: 'ENOTFOUND', message: poison } })),
    },
    /通信/,
  ],
  ['timeout', { error: { code: 'ETIMEDOUT' }, signal: 'SIGKILL' }, /タイムアウト/],
  ['SIGTERM', { signal: 'SIGTERM' }, /シグナル/],
  ['SIGKILL', { signal: 'SIGKILL' }, /シグナル/],
  ['unexpected status', { status: 2 }, /終了コード/],
  ['invalid JSON', { stdout: Buffer.from('{"audit":') }, /JSON/],
  ['new protocol', { stdout: Buffer.from('{"auditReportVersion":3}') }, /形式/],
  ['stdout limit', { stdout: Buffer.alloc(2 ** 20 + 1) }, /上限/],
  ['stderr limit', { stderr: Buffer.alloc(2 ** 20 + 1) }, /上限/],
]) {
  test('process anomaly and cleanup: ' + label, async () => {
    let dir
    const outcome = auditScope(inputs(), 'all', (_, args, opts) => {
      dir = dirname(opts.cwd)
      return { ...success, ...proc }
    })
    assert.match(outcome.error, issue)
    assert.ok(!existsSync(dir))
    const out = await simulate(undefined, { audit: () => outcome })
    expect(out, 'E')
    assert.doesNotMatch(out.summary, /SYNTHETIC/)
  })
}
test('post-audit mutation and node_modules invalidate results, cleanup also runs on throw', () => {
  for (const mutate of [
    (cwd) => writeFileSync(join(cwd, 'package.json'), '{}'),
    (cwd) => mkdirSync(join(cwd, 'node_modules')),
    () => {
      throw Error('spawn')
    },
  ]) {
    let dir
    const call = () =>
      auditScope(inputs(), 'all', (_, args, opts) => {
        dir = dirname(opts.cwd)
        mutate(opts.cwd)
        return success
      })
    try {
      assert.match(call().error, /監査後/)
    } catch (e) {
      assert.equal(e.message, 'spawn')
    }
    assert.ok(!existsSync(dir))
  }
})
test('untrusted text and malformed URLs do not enter Markdown or Actions commands', async () => {
  for (const field of ['title', 'url']) {
    const out = await simulate((r, b, s) => {
      if (s === 'all') r.audit.vulnerabilities.minimatch.via[0][field] = poison
    })
    expect(out, field === 'title' ? 'A' : 'E')
    assert.doesNotMatch(out.summary, /SYNTHETIC|::|invalid\.example|zzz/)
    assert.ok(!out.summary.includes('\u0001'))
  }
})
test('a large finding list is bounded, severe findings precede ordinary changes', async () => {
  const out = await simulate((r, b, s) => {
    if (s === 'production') return
    high(r)
    const via = r.audit.vulnerabilities.minimatch.via
    for (let i = 1000; i < 1100; i++)
      via.push({
        ...via[0],
        severity: 'low',
        url: 'https://github.com/advisories/GHSA-abcd-efgh-' + i,
      })
  })
  expect(out, 'D', 'C')
  assert.match(out.summary, /ほか \d+ 件/)
  assert.match(out.summary, /moderate → high/)
  assert.ok(Buffer.byteLength(out.summary) <= 64 * 1024)
})

test('GitHub failures are bounded and do not reveal response bodies', async () => {
  for (const reply of [
    () => new Response(poison, { status: 403 }),
    () => new Response('x'.repeat(2 * 1024 * 1024 + 1)),
    () => new Response('{'),
  ]) {
    const api = github('', async () => reply())
    await assert.rejects(api('ref/heads/staging'))
    const out = await simulate(undefined, { api })
    expect(out, 'E')
    assert.doesNotMatch(out.summary, /SYNTHETIC/)
  }
})

test('one terminated command retains provisional severe evidence and the other three results', async () => {
  const out = await simulate(undefined, {
    audit: ({ branch }, scope) => {
      const { run } = fixture(branch, scope === 'production')
      if (branch !== 'main' || scope !== 'all') return run
      high(run)
      return auditScope(inputs(), scope, () => ({
        signal: 'SIGTERM',
        status: null,
        stdout: Buffer.from(JSON.stringify(run.audit)),
        stderr: Buffer.from(poison),
      }))
    },
  })
  expect(out, 'D', 'E')
  assert.match(out.summary, /3\/4/)
  assert.match(out.summary, /未確定/)
  assert.match(out.summary, /シグナル/)
  assert.doesNotMatch(out.summary, /SYNTHETIC/)
})

test('a changed fix and new development advisory are actionable without printing registry prose', async () => {
  const out = await simulate((r, b, s) => {
    if (s === 'production') return
    const entry = r.audit.vulnerabilities.minimatch
    entry.fixAvailable = true
    entry.via.push({
      ...entry.via[0],
      title: poison,
      url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
    })
  })
  expect(out, 'C')
  assert.match(out.summary, /修正候補変更/)
  assert.match(out.summary, /新規指摘/)
  assert.match(out.summary, /GHSA-xxxx-yyyy-zzzz/)
  assert.match(out.summary, /minimatch@9.0.9/)
  assert.doesNotMatch(out.summary, /SYNTHETIC/)
})

// Scheduled runs have no dispatch inputs. The workflow passes the validated
// audit mode explicitly, but a caller cannot select a notification test here.
const scheduled = (change, options) => simulate(change, options, { event: 'schedule' })

test('schedule with no input and explicit audit produce the same four results', async () => {
  const noInput = await simulate(undefined, {}, { event: 'schedule', mode: undefined })
  const weekly = await scheduled()
  const manual = await simulate()
  expect(weekly, 'A')
  assert.deepEqual(noInput, weekly)
  assert.deepEqual(weekly.rows, manual.rows)
  assert.match(weekly.summary, /監査完了 4\/4/)
  assert.match(weekly.summary, /実行方式　定期実行（schedule）/)
  assert.doesNotMatch(weekly.summary, /通知テスト|workflow_dispatch/)
  assert.match(manual.summary, /実行方式　手動実行（workflow_dispatch）/)
  assert.doesNotMatch(manual.summary, /定期実行/)
})

test('schedule authenticates one staging lookup and uses both fixed commits', async () => {
  const seen = []
  const token = 'synthetic-token'
  const api = github(token, async (url, options) => {
    assert.ok(url.endsWith('/git/ref/heads/staging'))
    assert.equal(options.headers.Authorization, 'Bearer ' + token)
    seen.push('ref')
    return Response.json(ref)
  })
  const out = await scheduled(undefined, {
    api,
    load: async (_, sha) => {
      seen.push(sha)
      return fixture(branchOf(sha)).source
    },
  })
  expect(out, 'A')
  assert.deepEqual(seen, ['ref', context.sha, stage])
  assert.ok(!out.summary.includes(token))
})

test('invalid triggers are rejected before any I/O, including scheduled notification tests', async () => {
  let calls = 0
  const forbidden = () => calls++
  for (const bad of [
    { event: 'schedule', mode: 'notification-test' },
    { event: 'schedule', mode: poison },
    { event: 'schedule', ref: 'refs/heads/staging' },
    { event: 'schedule', ref: 'refs/tags/main' },
    { event: 'schedule', repository: 'other/fork' },
    { event: 'schedule', sha: 'main' },
    { event: 'schedule', sha: '0'.repeat(40) },
    { event: 'push' },
    { event: 'pull_request' },
    { event: 'workflow_run' },
    { mode: '' },
    { mode: undefined },
    { mode: 'AUDIT' },
  ]) {
    const out = await simulate(
      undefined,
      {
        api: forbidden,
        getNpm: forbidden,
        readBaseline: forbidden,
        load: forbidden,
        audit: forbidden,
      },
      bad,
    )
    assert.equal(out.exitCode, 1)
    assert.match(out.summary, /監査未実施/)
    assert.doesNotMatch(out.summary, /通知テスト|SYNTHETIC/)
  }
  assert.equal(calls, 0)
})

test('schedule passes improvement and fails changes or severe findings', async () => {
  expect(await scheduled(clear), 'B')
  expect(await scheduled(undefined, { getNpm: () => '99.0.0' }), 'C')
  expect(
    await scheduled((run, _, scope) => {
      if (scope === 'all') high(run)
    }),
    'D',
  )
})

test('scheduled registry failure preserves separate severity and provisional improvement', async () => {
  for (const [change, grades] of [
    [high, ['D', 'E']],
    [fewer, ['E', 'B']],
  ]) {
    const out = await scheduled((run, branch, scope) => {
      if (scope !== 'all') return
      if (branch === 'main') run.error = 'レジストリ通信失敗'
      else change(run)
    })
    expect(out, ...grades)
    assert.match(out.summary, /監査完了 3\/4/)
    assert.match(out.summary, /監査不完全/)
    assert.match(out.summary, /レジストリ通信失敗/)
    assert.doesNotMatch(out.summary, /基準更新の要否/)
  }
})

test('schedule holds changed definitions and blocks all submissions on a bad baseline', async () => {
  const sent = []
  const record = (_, branch) => sent.push(branch)
  const held = await scheduled(record, {
    load: async (_, sha) => (sha === stage ? { changed: true } : fixture('main').source),
  })
  expect(held, 'E', 'C')
  assert.match(held.summary, /未実施\|E＋C\|—/)
  const blocked = await scheduled(record, { readBaseline: () => JSON.stringify(baseline) })
  expect(blocked, 'E')
  assert.match(blocked.summary, /ハッシュ不一致/)
  assert.match(blocked.summary, /監査完了 0\/4/)
  assert.deepEqual(sent, ['main', 'main'])
})

const at = (instant) => scheduled(undefined, { now: new Date(instant) })
test('R06 follows the JST boundary and actual start time, including a delayed run', async () => {
  const first = await at('2026-12-18T22:17:00Z')
  expect(first, 'A')
  assert.match(first.summary, /2026-12-19 07:17:00 JST/)
  assert.deepEqual(
    first.rows.map((r) => r.notices.map((n) => n.days)),
    [[7], [], [7], []],
  )
  expect(await at('2026-12-25T14:59:59Z'), 'A')
  const due = await at('2026-12-25T15:00:00Z')
  assert.deepEqual(
    due.rows.map((r) => r.grade),
    ['C', 'A', 'C', 'A'],
  )
  const late = await at('2026-12-26T16:00:00Z')
  expect(late, 'C')
  assert.match(late.summary, /1日超過/)
})

test('R09 reminders and deadline remain independent of the overdue R06', async () => {
  const soon = await at('2027-01-03T15:00:00Z')
  assert.deepEqual(
    soon.rows.map((r) => r.grade),
    ['C', 'A', 'C', 'A'],
  )
  for (const row of soon.rows)
    assert.deepEqual(row.notices, [{ id: 'R09', deadline: '2027-01-11', days: 7 }])
  const saturday = await at('2027-01-08T22:17:00Z')
  assert.ok(saturday.rows.every((r) => r.notices[0].days === 2))
  const due = await at('2027-01-10T15:00:00Z')
  expect(due, 'C')
  assert.ok(due.rows.every((r) => r.findings.some((f) => f.id === 'R09' && f.days === 0)))
  const next = await at('2027-01-15T22:17:00Z')
  assert.ok(next.rows.every((r) => r.findings.some((f) => f.id === 'R09' && f.days === -5)))
})
