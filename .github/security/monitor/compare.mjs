// Pure comparison of npm audit v2 against reviewed lockfile v3 paths.
// All time, fingerprints and process outcomes come from the caller.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'

const levels = ['info', 'low', 'moderate', 'high', 'critical']
const scopes = ['all', 'production']
const branches = ['main', 'staging']
const day = 86_400_000
const riskScopes = { R06: 'development', R09: 'production' }
const sorted = (values) => [...values].sort()
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v) => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/\p{Cc}/u.test(v)
const name = (v) =>
  text(v) &&
  /^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(v) &&
  !v.split('/').some((x) => x === '.' || x === '..')
const ghsa = (v) => text(v) && /^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(v)
const advisoryId = (url) =>
  text(url) ? /^https:\/\/github\.com\/advisories\/(GHSA-[a-z0-9-]+)$/.exec(url)?.[1] : undefined
const hash = (v) => text(v) && /^[a-f0-9]{40}$/.test(v)
const severe = (level) => level === 'high' || level === 'critical'
const pathName = (path) => path.split('node_modules/').at(-1)
const version = (v) => text(v) && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(v)

class Invalid extends Error {}
function check(ok, reason = 'schema') {
  if (!ok) throw new Invalid(reason)
}
function fields(v, expected) {
  check(object(v) && equal(sorted(Object.keys(v)), expected.split(' ').sort()))
}
function unique(items, valid) {
  check(Array.isArray(items) && new Set(items).size === items.length && items.every(valid))
}
function parse(input) {
  if (typeof input !== 'string') return input
  try {
    return JSON.parse(input)
  } catch {
    throw new Invalid('invalid-json')
  }
}

function calendarDay(ymd) {
  check(typeof ymd === 'string' && /^\d{4}-\d\d-\d\d$/.test(ymd), 'date')
  const ms = Date.parse(ymd + 'T00:00:00Z')
  check(Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === ymd, 'date')
  return ms / day
}

// A plain date means JST. Instants must carry an explicit timezone.
function jstDay(asOf) {
  check(text(asOf), 'date')
  const date = calendarDay(asOf.slice(0, 10))
  if (asOf.length === 10) return date
  check(
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      asOf,
    ),
    'date',
  )
  const instant = Date.parse(asOf)
  check(Number.isFinite(instant), 'date')
  return Math.floor((instant + 9 * 3_600_000) / day)
}

// Direct advisories only: stable x.y.z with whitespace-separated inequalities.
// Do not short circuit validation when an earlier constraint already failed.
function affected(actual, range) {
  check(version(actual) && text(range), 'unsupported-range')
  const a = actual.split('.').map(Number)
  return range
    .trim()
    .split(/\s+/)
    .map((part) => {
      const [, op = '=', bound] = /^(>=|<=|<|>|=)?([\d.]+)$/.exec(part) ?? []
      check(version(bound), 'unsupported-range')
      const b = bound.split('.').map(Number)
      const d = a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
      return { '=': d === 0, '>': d > 0, '<': d < 0, '>=': d >= 0, '<=': d <= 0 }[op]
    })
    .every(Boolean)
}

function counts(v) {
  fields(v, 'prod dev optional peer peerOptional total')
  check(
    Object.values(v).every((n) => Number.isSafeInteger(n) && n >= 0 && n <= v.total),
    'counts',
  )
}
function packageInfo(p) {
  check(levels.includes(p.severity) && text(p.range), 'package')
  const fix = p.fixAvailable
  if (typeof fix !== 'boolean') {
    fields(fix, 'name version isSemVerMajor')
    check(name(fix.name) && version(fix.version) && typeof fix.isSemVerMajor === 'boolean', 'fix')
  }
  return { severity: p.severity, range: p.range, fixAvailable: fix }
}
function advisory(v) {
  check(ghsa(v.id) && name(v.name) && levels.includes(v.severity) && text(v.range), 'advisory')
  unique(v.cwe, (x) => text(x) && /^CWE-\d+$/.test(x))
  fields(v.cvss, 'score vectorString')
  const { score, vectorString } = v.cvss
  check(
    Number.isFinite(score) &&
      score >= 0 &&
      score <= 10 &&
      (vectorString === null || text(vectorString)),
    'cvss',
  )
  return {
    id: v.id,
    name: v.name,
    severity: v.severity,
    range: v.range,
    cwe: sorted(v.cwe),
    cvss: v.cvss,
  }
}

function snapshot() {
  return { packages: new Map(), nodes: new Map(), alerts: new Map() }
}
function indexAlert(state, info, paths) {
  const hits = paths.filter((path) => affected(state.nodes.get(path).version, info.range))
  check(hits.length && !state.alerts.has(info.id), 'advisory-path')
  state.alerts.set(info.id, { ...info, hits: sorted(hits) })
}

// Expand the small, shared registry of approved chains once per scope.
// Preserve physical paths, including hoisting, and derive npm's indirect links.
function reference(base, scope) {
  const state = snapshot()
  const seen = new Set()
  const versions = new Map()
  for (const review of base.reviews) {
    fields(review, 'id scope deadline routes')
    check(
      text(review.id) &&
        Object.hasOwn(riskScopes, review.id) &&
        riskScopes[review.id] === review.scope &&
        !seen.has(review.id),
      'review',
    )
    seen.add(review.id)
    calendarDay(review.deadline)
    check(Array.isArray(review.routes) && review.routes.length)
    if (scope === 'production' && review.scope !== 'production') continue
    const routes = new Set()
    for (const chain of review.routes) {
      check(
        Array.isArray(chain) && chain.length && chain.every(text) && !routes.has(chain.join(' ')),
        'route',
      )
      routes.add(chain.join(' '))
      const edges = new Map()
      let parent = '',
        previous
      const visited = new Set()
      for (const ref of chain) {
        const split = ref.lastIndexOf('@')
        const path = ref.slice(0, split),
          v = ref.slice(split + 1)
        check(
          split > 0 &&
            version(v) &&
            path.startsWith('node_modules/') &&
            path.slice('node_modules/'.length).split('/node_modules/').every(name) &&
            (!versions.has(path) || versions.get(path) === v) &&
            !visited.has(path),
          'route',
        )
        versions.set(path, v)
        visited.add(path)
        const kind = !parent && review.scope === 'development' ? 'devDependencies' : 'dependencies'
        edges.set([parent, kind, path].join(' '), v)
        const key = pathName(path)
        if (Object.hasOwn(base.packages, key)) {
          const node = { version: v, edges: new Map(edges), risk: review.id }
          check(!state.nodes.has(path) || equal(state.nodes.get(path), node), 'conflicting-path')
          state.nodes.set(path, node)
          if (!state.packages.has(key)) {
            const p = base.packages[key]
            fields(p, 'range severity fixAvailable')
            state.packages.set(key, {
              ...packageInfo(p),
              isDirect: !parent,
              via: new Set(),
              effects: new Set(),
            })
          }
          const item = state.packages.get(key)
          if (previous) {
            previous.via.add(key)
            item.effects.add(pathName(parent))
          }
          previous = item
        } else check(!parent, 'route-parent')
        parent = path
      }
      check(previous, 'empty-route')
    }
  }
  const ids = new Set(base.resolvedSevere)
  for (const v of base.advisories) {
    fields(v, 'id name severity range cwe cvss')
    const info = advisory(v)
    check(!ids.has(info.id), 'duplicate-id')
    ids.add(info.id)
    const paths = [...state.nodes.keys()].filter((p) => pathName(p) === info.name)
    if (paths.some((p) => affected(state.nodes.get(p).version, info.range)))
      indexAlert(state, info, paths)
  }
  if (scope === 'all') {
    check(
      state.alerts.size === base.advisories.length &&
        state.packages.size === Object.keys(base.packages).length,
      'unmapped-rule',
    )
    for (const review of base.reviews)
      for (const route of review.routes) {
        const leaf = route.at(-1)
        check(
          [...state.alerts.values()].some((a) =>
            a.hits.includes(leaf.slice(0, leaf.lastIndexOf('@'))),
          ),
          'unmapped-leaf',
        )
      }
  }
  return state
}

function validateBaseline(base) {
  fields(base, 'schemaVersion runtime branches resolvedSevere packages advisories reviews')
  check(
    base.schemaVersion === 1 &&
      object(base.packages) &&
      Array.isArray(base.reviews) &&
      Array.isArray(base.advisories),
  )
  unique(base.resolvedSevere, ghsa)
  fields(base.runtime, 'node npm')
  check(version(base.runtime.node) && version(base.runtime.npm))
  fields(base.branches, 'main staging')
  for (const item of Object.values(base.branches)) {
    fields(item, 'manifestBlob lockBlob counts')
    check(hash(item.manifestBlob) && hash(item.lockBlob))
    counts(item.counts)
  }
}

// Build a reverse index of root-reachable edges. Visiting each ancestor once
// avoids enumerating every path through cycles in peer dependencies.
function pathsFor(lock, scope) {
  const packages = lock?.packages
  check(
    lock?.lockfileVersion === 3 &&
      object(packages) &&
      object(packages['']) &&
      !packages[''].workspaces,
    'lock',
  )
  const reachable = new Set(['']),
    incoming = new Map()
  for (const parent of reachable) {
    const owner = packages[parent]
    check(object(owner) && !owner.link && (!parent || text(owner.version)), 'lock-entry')
    const kinds = ['dependencies', 'optionalDependencies', 'peerDependencies']
    if (!parent && scope === 'all') kinds.push('devDependencies')
    for (const kind of kinds) {
      if (!Object.hasOwn(owner, kind)) continue
      check(object(owner[kind]), 'lock-dependencies')
      for (const [key, spec] of Object.entries(owner[kind])) {
        check(name(key) && text(spec), 'lock-dependency')
        let dir = parent,
          path
        for (;;) {
          path = (dir ? dir + '/' : '') + 'node_modules/' + key
          if (Object.hasOwn(packages, path) || !dir) break
          dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/node_modules/')))
        }
        if (!Object.hasOwn(packages, path)) {
          check(
            kind === 'optionalDependencies' ||
              (kind === 'peerDependencies' && owner.peerDependenciesMeta?.[key]?.optional === true),
            'missing-link',
          )
          continue
        }
        // npm --omit=dev does not exclude devOptional alone.
        if (scope === 'production' && packages[path]?.dev === true) continue
        reachable.add(path)
        if (!incoming.has(path)) incoming.set(path, [])
        incoming.get(path).push({ parent, kind })
      }
    }
  }
  function locate(path, key) {
    check(
      reachable.has(path) &&
        path &&
        pathName(path) === key &&
        (!packages[path].name || packages[path].name === key),
      'node',
    )
    const ancestors = new Set([path]),
      edges = new Map()
    for (const child of ancestors) {
      for (const { parent, kind } of incoming.get(child) ?? []) {
        check(version(packages[child].version), 'unsupported-version')
        edges.set([parent, kind, child].join(' '), packages[child].version)
        ancestors.add(parent)
      }
    }
    return { version: packages[path].version, edges }
  }
  return { locate, reachable }
}

// Arborist reconciles metavulnerabilities by package name, not by instance.
// Check the two directions without assuming identical severity on both ends.
function validateReport(state, packages) {
  for (const [key, item] of state.packages) {
    for (const cause of item.via)
      check(state.packages.get(cause).effects.has(key), 'missing-effect')
    for (const effect of item.effects) check(state.packages.get(effect).via.has(key), 'missing-via')
  }

  // nodes is a union over direct and indirect advisories. Only direct
  // ranges let us independently reconstruct the required physical hits.
  for (const advisory of state.alerts.values()) {
    for (const path of state.reachable) {
      if (!path || pathName(path) !== advisory.name) continue
      if (affected(packages[path].version, advisory.range))
        check(advisory.hits.includes(path), 'missing-affected-node')
    }
  }
}

function readReport(raw, input) {
  fields(raw, 'auditReportVersion vulnerabilities metadata')
  check(raw.auditReportVersion === 2 && object(raw.vulnerabilities), 'report')
  fields(raw.metadata, 'vulnerabilities dependencies')
  counts(raw.metadata.dependencies)
  const { locate, reachable } = pathsFor(input.lockfile, input.scope)
  check(
    raw.metadata.dependencies.total === Object.keys(input.lockfile.packages).length - 1,
    'lock-count',
  )
  const total = Object.fromEntries([...levels, 'total'].map((k) => [k, 0]))
  const state = snapshot()
  state.reachable = reachable
  const known = (k) => name(k) && Object.hasOwn(raw.vulnerabilities, k)
  for (const [key, w] of Object.entries(raw.vulnerabilities)) {
    fields(w, 'name severity isDirect via effects range nodes fixAvailable')
    check(name(key) && w.name === key && typeof w.isDirect === 'boolean', 'name')
    const info = packageInfo(w)
    total[w.severity]++
    total.total++
    unique(w.nodes, text)
    unique(w.effects, known)
    check(w.nodes.length && Array.isArray(w.via) && w.via.length, 'links')
    for (const path of w.nodes) state.nodes.set(path, locate(path, key))
    const via = new Set()
    const directHits = new Set()
    let maxDirect = -1
    for (const v of w.via) {
      if (typeof v === 'string') {
        check(known(v) && !via.has(v) && key !== v, 'indirect')
        via.add(v)
        continue
      }
      fields(v, 'source name dependency title url severity cwe cvss range')
      check(
        v.name === key &&
          v.dependency === key &&
          Number.isSafeInteger(v.source) &&
          typeof v.title === 'string' &&
          text(v.url),
        'source',
      )
      const id = advisoryId(v.url)
      indexAlert(state, advisory({ ...v, id }), w.nodes)
      maxDirect = Math.max(maxDirect, levels.indexOf(v.severity))
      for (const path of state.alerts.get(id).hits) directHits.add(path)
    }
    // A string via may account for extra nodes or higher severity.
    const level = levels.indexOf(w.severity)
    check(via.size ? level >= maxDirect : level === maxDirect, 'severity-conflict')
    if (!via.size) check(directHits.size === w.nodes.length, 'unexplained-node')
    state.packages.set(key, { ...info, isDirect: w.isDirect, via, effects: new Set(w.effects) })
  }
  check(
    equal(total, raw.metadata.vulnerabilities) && (!total.total || state.alerts.size),
    'inconsistent-counts',
  )
  validateReport(state, input.lockfile.packages)
  check(input.exitCode === (total.total ? 1 : 0), 'exit')
  return state
}

// Compare exposure independently from package counts. The same GHSA can
// affect both a hoisted devDependency and a nested production dependency.
function compareState(old, now, history, add) {
  function changes(before, after, key, ref) {
    for (const item of after) if (!before.has(item)) add('C', key + '-added', { ...ref, item })
    for (const item of before) if (!after.has(item)) add('B', key + '-removed', { ...ref, item })
  }
  function severity(before, after, ref) {
    if (before === after) return
    const lower = levels.indexOf(after) < levels.indexOf(before)
    add(lower ? 'B' : severe(after) ? 'D' : 'C', 'severity', { ...ref, before, after })
  }
  for (const [id, v] of now.alerts) {
    const prev = old.alerts.get(id)
    const ref = { id, name: v.name }
    if (!prev) {
      const recurrence = history.includes(id)
      add(
        recurrence || severe(v.severity) ? 'D' : 'C',
        recurrence ? 'recurrence' : 'new-advisory',
        {
          ...ref,
          severity: v.severity,
          paths: v.hits.map((path) => ({ path, version: now.nodes.get(path).version })),
        },
      )
      continue
    }
    severity(prev.severity, v.severity, ref)
    for (const key of ['name', 'range', 'cvss', 'cwe'])
      if (!equal(v[key], prev[key])) add('C', 'advisory-' + key, ref)
    changes(new Set(prev.hits), new Set(v.hits), 'affected', ref)
  }
  for (const id of old.alerts.keys())
    if (!now.alerts.has(id)) add('B', 'advisory-removed', { id, paths: old.alerts.get(id).hits })
  for (const [key, p] of now.packages) {
    const prev = old.packages.get(key)
    const ref = { name: key }
    if (!prev) {
      add(severe(p.severity) ? 'D' : 'C', 'package-added', ref)
      continue
    }
    severity(prev.severity, p.severity, ref)
    for (const field of ['range', 'fixAvailable', 'isDirect'])
      if (!equal(p[field], prev[field])) add('C', 'package-' + field, ref)
    changes(prev.via, p.via, 'via', ref)
    changes(prev.effects, p.effects, 'effects', ref)
  }
  for (const key of old.packages.keys())
    if (!now.packages.has(key)) add('B', 'package-removed', { name: key })
  changes(new Set(old.nodes.keys()), new Set(now.nodes.keys()), 'path', {})
  for (const [path, node] of now.nodes) {
    const prev = old.nodes.get(path)
    if (!prev) continue
    changes(new Set(prev.edges.keys()), new Set(node.edges.keys()), 'route', { path })
    for (const [edge, after] of node.edges) {
      const before = prev.edges.get(edge)
      if (before && before !== after) add('C', 'version', { path, edge, before, after })
    }
  }
}

function deadlines(base, old, now, today, add, notices) {
  const remaining = new Set()
  for (const [id, v] of old.alerts) {
    const current = now.alerts.get(id)
    for (const path of v.hits)
      if (current?.hits.includes(path)) remaining.add(old.nodes.get(path).risk)
  }
  for (const { id, deadline } of base.reviews) {
    if (!remaining.has(id)) continue
    const days = calendarDay(deadline) - today
    if (days <= 0) add('C', 'deadline', { id, deadline, days })
    else if (days <= 7) notices.push({ id, deadline, days })
  }
}

function summary(entries) {
  const grades = ['D', 'E', 'C', 'B'].filter((code) => entries.some((e) => e.grade === code))
  if (!grades.length) grades.push('A')
  return {
    grade: grades[0],
    grades,
    failed: ['C', 'D', 'E'].includes(grades[0]),
    baselineReviewRequired: grades.includes('B'),
  }
}

function result(scope, findings, notices) {
  // No exception messages, registry prose, or process diagnostics in output.
  const ordered = (items) =>
    [...new Set(items.map((x) => JSON.stringify(x)))].sort().map((s) => JSON.parse(s))
  const list = ordered(findings)
  return { scope, ...summary(list), findings: list, notices: ordered(notices) }
}

// Scan independently of structural validation. A malformed sibling or bad
// reference cannot hide a critical signal. Treat these as provisional only.
function seriousSignals(raw, history, add) {
  const reported = raw?.metadata?.vulnerabilities
  if (['critical', 'high'].some((k) => Number.isSafeInteger(reported?.[k]) && reported[k] > 0))
    add('D', 'unverified-count')
  if (!object(raw?.vulnerabilities)) return
  for (const [key, p] of Object.entries(raw.vulnerabilities)) {
    if (severe(p?.severity))
      add('D', 'unverified-package', { name: name(key) ? key : null, severity: p.severity })
    if (!Array.isArray(p?.via)) continue
    for (const v of p.via) {
      const id = advisoryId(v?.url)
      if (severe(v?.severity) || (ghsa(id) && history.includes(id)))
        add('D', 'unverified-advisory', { id: ghsa(id) ? id : null })
    }
  }
}

function evaluate(input) {
  const findings = [],
    notices = []
  const add = (grade, reason, detail = {}) => findings.push({ grade, reason, ...detail })
  let raw,
    now,
    history = []
  try {
    check(input.audit != null && input.audit !== '', 'missing-output')
    raw = parse(input.audit)
    check(input.baseline != null, 'missing-baseline')
    const base = parse(input.baseline)
    if (input.expectedDigest !== undefined) {
      check(
        typeof input.baseline === 'string' &&
          createHash('sha256').update(input.baseline).digest('hex') === input.expectedDigest,
        'digest',
      )
    }
    validateBaseline(base)
    const all = reference(base, 'all')
    // Only a validated reference may supply history for provisional D signals,
    // including when the process failed or the supplied time is invalid.
    history = base.resolvedSevere
    check(
      !raw?.error && !raw?.message && input.error == null && input.signal == null,
      'audit-error',
    )
    check(branches.includes(input.branch) && scopes.includes(input.scope), 'target')
    const today = jstDay(input.asOf)
    const old = input.scope === 'all' ? all : reference(base, 'production')
    const anchor = base.branches[input.branch]
    check(hash(input.lockBlob) && hash(input.manifestBlob), 'fingerprint')
    fields(input.runtime, 'node npm')
    check(version(input.runtime.node) && version(input.runtime.npm), 'runtime')
    if (input.lockBlob !== anchor.lockBlob || input.manifestBlob !== anchor.manifestBlob)
      add('C', 'dependency-input')
    if (!equal(base.runtime, input.runtime)) add('C', 'runtime')
    now = readReport(raw, input)
    if (!equal(anchor.counts, raw.metadata.dependencies)) add('C', 'dependency-counts')
    compareState(old, now, history, add)
    deadlines(base, old, now, today, add, notices)
  } catch (error) {
    add('E', error instanceof Invalid ? error.message : 'invalid-input')
    seriousSignals(raw, history, add)
    now = undefined
  }
  const scope = scopes.includes(input.scope) ? input.scope : null
  return { state: now, output: result(scope, findings, notices) }
}

/**
 * Inputs are JSON data. Supply baseline (object or JSON text), asOf (JST
 * YYYY-MM-DD or ISO instant), runtime {node,npm}, branch, scope, lockfile,
 * verified manifestBlob/lockBlob, audit (object or text), exitCode and any
 * error/signal. For an independent SHA-256 check pass text and expectedDigest.
 * grade is the highest priority, grades contains all decisions. A/B pass.
 * Check baselineReviewRequired after an improvement. This stateless API
 * cannot infer an intervening clean run. Never render fields as raw Markdown.
 */
export function compareAudit(input) {
  const data = object(input) ? input : {}
  return { branch: branches.includes(data.branch) ? data.branch : null, ...evaluate(data).output }
}

// Both scopes must be from the same snapshot. Keep the other scope usable
// when one command fails. Contradictory data cannot establish a resolution.
function compareBranch(common, branch, source) {
  const runs = scopes.map((scope) => {
    const run = source?.[scope]
    return evaluate({
      ...common,
      branch,
      scope,
      lockfile: source?.lockfile,
      lockBlob: source?.lockBlob,
      manifestBlob: source?.manifestBlob,
      audit: run?.audit,
      exitCode: run?.exitCode,
      error: source?.error ?? run?.error,
      signal: run?.signal,
    })
  })
  const [all, prod] = runs.map((r) => r.state)
  const conflicts = []
  if (all && prod) {
    // Project version-matched hits onto the production graph. A shared
    // advisory may legitimately have additional development-only hits.
    for (const id of new Set([...all.alerts.keys(), ...prod.alerts.keys()])) {
      const a = all.alerts.get(id)
      const p = prod.alerts.get(id)
      const expected = a?.hits.filter((path) => prod.reachable.has(path)) ?? []
      if (!p && !expected.length) continue
      if (!a || !p || !equal(expected, p.hits) || a.severity !== p.severity || a.range !== p.range)
        conflicts.push({ grade: 'E', reason: 'scope-conflict', id })
    }
  }
  const outputs = runs.map(({ output }) =>
    conflicts.length
      ? result(
          output.scope,
          [...output.findings.filter((e) => e.grade !== 'B'), ...conflicts],
          output.notices,
        )
      : output,
  )
  return { branch, ...summary(outputs.flatMap((o) => o.findings)), scopes: outputs }
}

/** Each branches entry provides its lockfile, two blob IDs and {all,production}
 * command outcomes. A missing branch or scope is an error, never a clean run. */
export function compareRun(input) {
  const { baseline, expectedDigest, asOf, runtime } = input ?? {}
  const results = branches.map((branch) =>
    compareBranch({ baseline, expectedDigest, asOf, runtime }, branch, input?.branches?.[branch]),
  )
  return {
    ...summary(results.flatMap((r) => r.scopes.flatMap((o) => o.findings))),
    branches: results,
  }
}
