// Only the main commit selected by the event supplies monitor code.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { compareRun } from './compare.mjs'

const repository = 'nekodango/people-flow-counter-public'
const expectedDigest = 'abfe991c05046cb68fd6a10e5fa1b33497dfbc841b4677d13628582fd81afaad'
const registry = 'https://registry.npmjs.org/'
const names = ['package.json', 'package-lock.json']
const branches = ['main', 'staging']
const scopes = ['all', 'production']
const MiB = 1024 * 1024
const oid = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s)
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const version = (s) => typeof s === 'string' && /^\d+\.\d+\.\d+$/.test(s)
const blob = (bytes) =>
  createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex')
class Failure extends Error {}
function requireTrue(ok, reason) {
  if (!ok) throw new Failure(reason)
}
const problem = (e) => (e instanceof Failure ? e.message : '処理エラー')

export function github(token, request = fetch) {
  return async (path) => {
    const response = await request('https://api.github.com/repos/' + repository + '/git/' + path, {
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    })
    requireTrue(response.ok, 'GitHub API 取得失敗')
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      requireTrue(size <= 2 * MiB, 'GitHub API 応答過大')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString())
  }
}

const packageName = /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/
// Allow registry ranges and npm aliases, not URLs, file paths or Git specs.
// Blob approval is mandatory even for inputs passing this shape check.
function registrySpec(spec) {
  if (typeof spec !== 'string' || spec.length > 256) return false
  const value = spec.replace(/^npm:(?:@[\w.-]+\/)?[\w.-]+@/, '')
  return value.split('||').every((part) =>
    part
      .trim()
      .replace(/([<>=]) +/g, '$1')
      .split(/ +/)
      .every((v) => /^[~<>=^]*[0-9*xX][0-9*xX.]*(?:-[\w.-]+)?$/.test(v)),
  )
}
const groups = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
function validateEntry(item, path) {
  requireTrue(
    object(item) && !['link', 'overrides'].some((k) => Object.hasOwn(item, k)),
    '非対応の依存形式',
  )
  // Published metadata in the approved ESLint tarball, not a root workspace.
  if ('workspaces' in item)
    requireTrue(
      path === 'node_modules/eslint' && isDeepStrictEqual(item.workspaces, ['packages/*']),
      '非対応のworkspace',
    )
  for (const group of groups) {
    if (!Object.hasOwn(item, group)) continue
    requireTrue(object(item[group]), '依存指定の形式異常')
    for (const [name, spec] of Object.entries(item[group])) {
      requireTrue(packageName.test(name) && registrySpec(spec), '非対応の依存指定')
    }
  }
}

export function validateDefinitions(files) {
  let manifest, lock
  try {
    ;[manifest, lock] = names.map((n) => JSON.parse(files[n].toString('utf8')))
  } catch {
    throw new Failure('依存定義のJSON異常')
  }
  requireTrue(lock?.lockfileVersion === 3 && object(lock.packages), 'lockfile 形式異常')
  const root = lock.packages['']
  validateEntry(manifest)
  validateEntry(root)
  requireTrue(
    typeof manifest.name === 'string' &&
      packageName.test(manifest.name) &&
      version(manifest.version) &&
      ['name', 'version', ...groups].every((k) => isDeepStrictEqual(manifest[k], root[k])) &&
      manifest.name === lock.name &&
      manifest.version === lock.version,
    'ルート依存の不一致',
  )
  for (const [path, item] of Object.entries(lock.packages)) {
    if (!path) continue
    validateEntry(item, path)
    const parts = path.slice('node_modules/'.length).split('/node_modules/')
    const name = item.name ?? parts.at(-1)
    requireTrue(
      path.startsWith('node_modules/') &&
        parts.every((part) => packageName.test(part)) &&
        typeof name === 'string' &&
        packageName.test(name) &&
        typeof item.version === 'string' &&
        /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(item.version),
      '依存実体の形式異常',
    )
    requireTrue(
      item.resolved ===
        registry + name + '/-/' + name.split('/').at(-1) + '-' + item.version + '.tgz',
      '非承認の配布元',
    )
    requireTrue(
      typeof item.integrity === 'string' &&
        /^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity) &&
        Buffer.from(item.integrity.slice(7), 'base64').toString('base64') ===
          item.integrity.slice(7),
      'integrity 形式異常',
    )
  }
  return lock
}

// Read only root metadata and the two blobs, never a staging worktree.
export async function definitions(api, sha, approved) {
  requireTrue(oid(sha), '対象SHA異常')
  const commit = await api('commits/' + sha)
  requireTrue(commit.sha === sha && oid(commit.tree?.sha), 'コミット不一致')
  const tree = await api('trees/' + commit.tree.sha)
  requireTrue(
    tree.sha === commit.tree.sha && tree.truncated === false && Array.isArray(tree.tree),
    'Gitツリー異常',
  )
  const files = {}
  for (const name of names) {
    const entries = tree.tree.filter((e) => e.path === name)
    const file = entries[0]
    requireTrue(
      entries.length === 1 && file.type === 'blob' && file.mode === '100644' && oid(file.sha),
      '依存定義の欠落・種別異常',
    )
    requireTrue(
      Number.isSafeInteger(file.size) && file.size > 0 && file.size <= MiB,
      '依存定義のサイズ異常',
    )
    const data = await api('blobs/' + file.sha)
    requireTrue(
      data.sha === file.sha &&
        data.encoding === 'base64' &&
        data.size === file.size &&
        typeof data.content === 'string',
      'blob応答異常',
    )
    const bytes = Buffer.from(data.content, 'base64')
    requireTrue(bytes.length === file.size && blob(bytes) === file.sha, 'blob内容不一致')
    files[name] = bytes
  }
  const manifestBlob = blob(files[names[0]])
  const lockBlob = blob(files[names[1]])
  if (manifestBlob !== approved.manifestBlob || lockBlob !== approved.lockBlob)
    return { changed: true }
  return { files, manifestBlob, lockBlob, lockfile: validateDefinitions(files) }
}

function temporary(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dependency-monitor-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}

// Use the Linux distribution's bundled CLI. No inherited tokens, npmrc,
// NODE_OPTIONS, user cache, or interpolation through a command shell.
function npm(dir, args, cwd, timeout, execute) {
  const bin = dirname(process.execPath)
  const cli = resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js')
  return execute(process.execPath, [cli, ...args], {
    cwd,
    shell: false,
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: MiB,
    env: {
      PATH: bin + ':/usr/bin:/bin',
      HOME: dir,
      TMPDIR: dir,
      NPM_CONFIG_USERCONFIG: join(dir, 'userconfig'),
      NPM_CONFIG_GLOBALCONFIG: join(dir, 'globalconfig'),
      NPM_CONFIG_CACHE: join(dir, 'cache'),
      NPM_CONFIG_UPDATE_NOTIFIER: 'false',
      NPM_CONFIG_IGNORE_SCRIPTS: 'true',
    },
  })
}

function npmVersion() {
  return temporary((dir) => {
    const result = npm(dir, ['--version'], dir, 5000, spawnSync)
    const value = result.stdout?.toString().trim()
    requireTrue(result.status === 0 && version(value), 'npm版取得失敗')
    return value
  })
}

function outcome(proc) {
  const { status: exitCode, signal, stdout, stderr, error } = proc
  if (error?.code === 'ENOBUFS' || stdout?.length > MiB || stderr?.length > MiB)
    return { error: '出力上限超過' }
  let audit
  try {
    audit = JSON.parse(stdout.toString())
  } catch {
    /* The process status takes priority. */
  }
  let issue
  if (error?.code === 'ETIMEDOUT') issue = '監査タイムアウト'
  else if (error) issue = 'npm起動・実行失敗'
  else if (signal) issue = 'シグナル終了'
  else if (![0, 1].includes(exitCode)) issue = '想定外の終了コード'
  else if (
    ['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ETIMEDOUT', 'FETCH_ERROR'].includes(
      audit?.error?.code,
    ) ||
    /ENOTFOUND|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|request to https:\/\/registry\.npmjs\.org\/.* failed/.test(
      stderr?.toString(),
    )
  )
    issue = 'レジストリ通信失敗'
  else if (audit?.error || audit?.message) issue = 'npmエラー（レジストリ応答等）'
  else if (!audit) issue = '監査JSON欠落・破損'
  else if (audit.auditReportVersion !== 2) issue = '未対応の監査形式'
  return { audit, exitCode, signal, error: issue }
}

export function auditScope(files, scope, execute = spawnSync) {
  return temporary((dir) => {
    const cwd = join(dir, 'project')
    mkdirSync(cwd)
    for (const name of names) writeFileSync(join(cwd, name), files[name], { flag: 'wx' })
    function intact() {
      return (
        readdirSync(cwd).length === names.length &&
        names.every((name) => {
          const path = join(cwd, name)
          const info = lstatSync(path)
          return (
            info.isFile() &&
            info.size === files[name].length &&
            readFileSync(path).equals(files[name])
          )
        })
      )
    }
    requireTrue(intact(), '監査前の作業領域異常')
    const args = [
      'audit',
      '--package-lock-only',
      '--ignore-scripts',
      '--json',
      '--registry=' + registry,
      '--fetch-retries=1',
      '--fetch-timeout=15000',
      '--fetch-retry-mintimeout=1000',
      '--fetch-retry-maxtimeout=2000',
    ]
    if (scope === 'production') args.push('--omit=dev')
    const result = outcome(npm(dir, args, cwd, 65000, execute))
    try {
      if (intact()) return result
    } catch {
      /* Missing or unreadable definitions invalidate the result. */
    }
    return { ...result, error: '監査後の依存定義・作業領域異常' }
  })
}

function baselineText() {
  return readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')
}

const notification =
  '## 【通知テスト】\n\nGitHub Actionsの失敗通知経路を確認するための意図的な失敗です。実際の脆弱性検出及び依存監査は行っていません。\n'
const refused =
  '## E 実行条件が不正です\n\n監査未実施。実行元のリポジトリ、main、イベント、モードを確認してください。\n'

// Dependencies here are test seams, never workflow inputs.
export async function monitor(
  context,
  {
    api = github(context.token),
    readBaseline = baselineText,
    load = definitions,
    getNpm = npmVersion,
    nodeVersion = process.versions.node,
    audit = auditScope,
    now = new Date(),
  } = {},
) {
  const { mode, sha } = context
  const scheduled = context.event === 'schedule'
  // A schedule has no dispatch inputs. Only manual runs may request a notification test.
  const validMode = scheduled
    ? mode === undefined || mode === 'audit'
    : context.event === 'workflow_dispatch' && ['audit', 'notification-test'].includes(mode)
  if (
    context.repository !== repository ||
    context.ref !== 'refs/heads/main' ||
    !oid(sha) ||
    /^0+$/.test(sha) ||
    !validMode
  )
    return { exitCode: 1, summary: refused }
  if (mode === 'notification-test') return { exitCode: 1, summary: notification }

  const commits = { main: sha }
  const runtime = { node: nodeVersion }
  const inputs = {}
  let baseline, base, preflight
  try {
    const ref = await api('ref/heads/staging')
    if (ref.ref === 'refs/heads/staging' && ref.object?.type === 'commit' && oid(ref.object.sha))
      commits.staging = ref.object.sha
  } catch {
    /* Keep main independent of staging. */
  }
  try {
    runtime.npm = getNpm()
    baseline = readBaseline()
    requireTrue(
      createHash('sha256').update(baseline).digest('hex') === expectedDigest,
      '監査基準のハッシュ不一致',
    )
    base = JSON.parse(baseline)
  } catch (e) {
    preflight = problem(e)
  }

  for (const branch of branches) {
    const target = (inputs[branch] = {})
    try {
      requireTrue(!preflight, preflight)
      requireTrue(commits[branch], 'ブランチ取得失敗')
      const source = await load(api, commits[branch], base.branches[branch])
      if (source.changed) {
        target.changed = true
        target.error = '依存定義変更・送信保留'
        continue
      }
      const { files, ...metadata } = source
      Object.assign(target, metadata)
      for (const scope of scopes) {
        try {
          target[scope] = audit(files, scope)
        } catch (e) {
          target[scope] = { error: problem(e) }
        }
      }
    } catch (e) {
      target.error = problem(e)
    }
  }

  const result = compareRun({
    baseline,
    expectedDigest,
    branches: inputs,
    runtime,
    asOf: now.toISOString(),
  })
  const rows = []
  for (const branch of result.branches) {
    const source = inputs[branch.branch]
    for (const out of branch.scopes) {
      const run = source[out.scope]
      const status = !run ? '未実施' : out.grades.includes('E') ? '異常' : '完了'
      const counts = status === '完了' ? statistics(run.audit) : null
      const issue = source.error ?? run?.error
      // No output is E in compareRun. Retain C as well for a held change.
      const grades = source.changed ? ['E', 'C'] : out.grades
      rows.push({ branch: branch.branch, ...out, grades, status, counts, issue })
    }
  }
  const grades = ['D', 'E', 'C', 'B'].filter((g) => rows.some((row) => row.grades.includes(g)))
  if (!grades.length) grades.push('A')
  const view = { rows, grades, commits, runtime, now, base, inputs, scheduled }
  return { exitCode: result.failed ? 1 : 0, grades, rows, summary: render(view) }
}

function statistics(report) {
  const ids = new Set()
  for (const entry of Object.values(report.vulnerabilities))
    for (const via of entry.via) if (typeof via === 'object') ids.add(via.url)
  return { ...report.metadata.vulnerabilities, ghsa: ids.size }
}

const actions = {
  A: '追加対応なし（プロジェクト依存の比較範囲内）',
  B: '改善を確認し、管理者が基準更新の要否を判断',
  C: '差分・修正候補・期限を確認。依存定義の変更は送信前にレビュー',
  D: '重大指摘・再出現候補の影響を優先調査',
  E: '監視異常の原因を調べ、再監査',
}
const labels = {
  'new-advisory': '新規指摘',
  recurrence: '重大ID再出現',
  'advisory-removed': '直接指摘の解消',
  'package-fixAvailable': '修正候補変更',
  'scope-conflict': '監査範囲間の矛盾',
  'dependency-counts': '依存実体数変更',
  runtime: '実行版の変更',
  exit: '指摘件数と終了コードの矛盾',
  version: '対象版変更',
  'unverified-count': '重大件数（未確定）',
  'unverified-package': '重大パッケージ（未確定）',
  'unverified-advisory': '重大指摘候補（未確定）',
}

// Keep arbitrary npm strings out of Markdown. Only render known codes,
// validated levels and IDs, and identifiers from the approved lockfile.
function describe(f, packages) {
  let title = labels[f.reason]
  if (f.reason === 'severity') title = '深刻度変更 ' + f.before + ' → ' + f.after
  if (!title && f.reason.endsWith('-added')) title = '依存経路・対象追加'
  if (!title && f.reason.endsWith('-removed')) title = '依存経路・対象減少'
  if (!title) title = f.grade === 'E' ? '監査異常' : '影響範囲・属性変更'
  const id = /^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(f.id) ? f.id : ''
  const path = f.path ?? f.paths?.[0]?.path ?? f.item
  const location =
    packages && path && path.length <= 180 && Object.hasOwn(packages, path)
      ? path + '@' + packages[path].version
      : ''
  const name =
    packages && f.name && Object.keys(packages).some((p) => p.endsWith('node_modules/' + f.name))
      ? f.name
      : ''
  const detail = [name, id, f.severity, location].filter(Boolean).join(' ')
  return (
    '- ' + f.grade + ' ' + title + ' (`' + f.reason + '`)' + (detail ? ' `' + detail + '`' : '')
  )
}

function render({ rows, grades, commits, runtime, now, base, inputs, scheduled }) {
  const incomplete = grades.includes('E')
  const completed = rows.filter((r) => r.counts).length
  const jst = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
  const lines = [
    '## 総合判定 ' + grades.join('＋') + '　監査完了 ' + completed + '/4',
    grades[0] === 'A' ? '管理者の追加対応なし' : '**管理者の確認が必要です**',
    '',
    '最優先　' + actions[grades[0]],
    '',
    scheduled ? '実行方式　定期実行（schedule）' : '実行方式　手動実行（workflow_dispatch）',
  ]
  if (incomplete)
    lines.push(
      '',
      '**監査不完全**　再監査が必要です。改善は参考情報です。完了まで基準更新を保留してください。',
    )
  lines.push(
    '',
    jst +
      ' JST　Node.js ' +
      (version(runtime.node) ? runtime.node : '不明') +
      ' / npm ' +
      (version(runtime.npm) ? runtime.npm : '不明'),
    '',
  )
  for (const branch of branches)
    lines.push('- ' + branch + ' `' + (commits[branch] ?? '未取得') + '`')
  lines.push('', '### 4監査の結果', '', '|対象|状態|判定|重大度別|GHSA|', '|---|---|---|---|---|')
  const label = (r) => r.branch + ' ' + (r.scope === 'all' ? '全依存' : 'Production')
  for (const row of rows) {
    const c = row.counts
    const counts = c ? [c.critical, c.high, c.moderate, c.low, c.info].join('/') : '—'
    lines.push(
      '|' + [label(row), row.status, row.grades.join('＋'), counts, c?.ghsa ?? '—'].join('|') + '|',
    )
  }
  lines.push(
    '',
    '重大度別は Critical / High / Moderate / Low / Info のパッケージ数。GHSA は一意件数。— は未確定。',
    '',
    '### 承認基準との差分',
  )
  if (grades[0] === 'A') lines.push('', '差分なし')
  for (const row of rows) {
    const items = row.findings
      .filter((f) => f.reason !== 'deadline')
      .sort((a, b) => grades.indexOf(a.grade) - grades.indexOf(b.grade))
    if (!row.issue && !items.length) continue
    lines.push('', '**' + label(row) + '**', '')
    if (row.issue) lines.push('- ' + row.issue)
    for (const f of items.slice(0, 20))
      lines.push(describe(f, inputs[row.branch].lockfile?.packages))
    if (items.length > 20) lines.push('- ほか ' + (items.length - 20) + ' 件。個別確認が必要です。')
  }
  lines.push('', '### 再評価期限（JST・自動延長なし）', '')
  if (!base) lines.push('基準未確認')
  else if (base.reviews?.length === 0) lines.push('自動監視の対象となる再評価期限はありません。')
  for (const review of base?.reviews ?? []) {
    lines.push('- ' + review.id + '　' + review.deadline)
    for (const row of rows) {
      for (const f of [...row.notices, ...row.findings.filter((f) => f.reason === 'deadline')]) {
        if (f.id !== review.id) continue
        const when =
          f.days > 0 ? 'あと' + f.days + '日' : f.days === 0 ? '本日期限' : -f.days + '日超過'
        lines.push('  - ' + label(row) + '　' + when)
      }
    }
  }
  lines.push('', '### 管理者の対応', '')
  for (const grade of grades)
    if (grade !== 'B' || !incomplete) lines.push('- ' + grade + '　' + actions[grade])
  lines.push(
    '',
    '対象はプロジェクト依存のみ。R01～R05、R07～R08、R09（2027年1月11日 JSTに手動再確認）、R10～R11 は別途手動管理です。npm内蔵依存、tar上流告知、署名・provenance、Vercel実効版等は対象外です。',
    '',
  )
  const summary = lines.join('\n')
  requireTrue(Buffer.byteLength(summary) <= 64 * 1024, 'Summaryサイズ超過')
  return summary
}

if (import.meta.main) {
  const env = process.env
  const result = await monitor({
    repository: env.GITHUB_REPOSITORY,
    ref: env.GITHUB_REF,
    sha: env.GITHUB_SHA,
    event: env.GITHUB_EVENT_NAME,
    mode: env.MODE,
    token: env.GH_TOKEN,
  }).catch(() => ({
    exitCode: 1,
    summary: '## E 監視処理異常\n監査完了数不明。原因確認後、再監査してください。\n',
  }))
  process.exitCode = result.exitCode
  try {
    appendFileSync(env.GITHUB_STEP_SUMMARY, result.summary)
    appendFileSync(env.GITHUB_OUTPUT, 'reported=true\n')
  } catch {
    process.exitCode = 1
  }
}
