import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils'
import { IDBDatabase as FakeDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import MeasurementHistory from '@/components/MeasurementHistory.vue'
import * as history from '@/storage/measurementHistory'
import type { HistorySessionV1 } from '@/types/measurementHistory'
import { createTestI18n } from './testI18n'
import { stubMeasurementLocks } from './testMeasurementLocks'

const minute = Date.UTC(2026, 5, 1, 14, 59)
const id = 'test-session-with-a-long-id-'.repeat(5)
const completed: HistorySessionV1 = {
  schemaVersion: 1,
  sessionId: id,
  startedAt: minute + 35_001,
  endedAt: minute + 120_250,
  checkpointAt: minute + 120_250,
  timeZone: 'Asia/Tokyo',
  status: 'completed',
  endReason: 'user-finish',
  sourceKind: 'camera',
  totalIn: 3,
  totalOut: 2,
  revision: 4,
}
const rows = [
  { sessionId: id, minuteStart: minute, in: 2, out: 0, measuredMs: 24_999, observedMs: 1 },
  {
    sessionId: id,
    minuteStart: minute + 60_000,
    in: 0,
    out: 0,
    measuredMs: 60_000,
    observedMs: 59_000,
  },
  { sessionId: id, minuteStart: minute + 120_000, in: 1, out: 2, measuredMs: 250, observedMs: 0 },
]
const running: HistorySessionV1 = {
  ...completed,
  endedAt: null,
  endReason: null,
  status: 'running',
}
let db: IDBDatabase

enableAutoUnmount(afterEach)
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  db = await history.openMeasurementHistory()
})
afterEach(() => {
  db.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function viewer() {
  const i18n = createTestI18n('en')
  const wrapper = mount(MeasurementHistory, {
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  return { wrapper, locale: i18n.global.locale }
}

async function openList(wrapper: VueWrapper) {
  await wrapper.get('h2 button').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('.history-list').exists()).toBe(true))
}

async function openDetail(wrapper: VueWrapper) {
  await wrapper.get('.history-list button').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('#history-minutes').exists()).toBe(true))
}

function fields(wrapper: VueWrapper) {
  return Object.fromEntries(
    wrapper.findAll('dt').map((dt) => [dt.text(), dt.element.nextElementSibling!.textContent]),
  )
}

function tableRows(wrapper: VueWrapper) {
  return wrapper.findAll('tbody tr').map((row) => row.findAll('th,td').map((cell) => cell.text()))
}

describe('measurement history viewer', () => {
  it('loads only parents on demand in newest-first order with their saved summaries', async () => {
    const older = {
      ...completed,
      sessionId: 'older',
      startedAt: minute,
      endedAt: minute,
      checkpointAt: minute,
      totalIn: 0,
      totalOut: 0,
      sourceKind: 'demo',
    } as const
    await history.createSession(db, completed, rows)
    await history.createSession(db, older)
    const transaction = vi.spyOn(FakeDatabase.prototype, 'transaction')
    const open = vi.spyOn(indexedDB, 'open')
    const { wrapper } = viewer()
    expect(open).not.toHaveBeenCalled()
    await openList(wrapper)
    expect(transaction.mock.calls).toEqual([[['sessions'], 'readonly']])
    const sessions = wrapper.findAll('li')
    expect(sessions.map((s) => s.get('button').attributes('data-session'))).toEqual([id, 'older'])
    expect(sessions[0]!.text()).toMatch(/Completed.*Ended by user.*Camera.*IN3.*OUT2/)
    expect(sessions[0]!.text()).toContain('Saved through')
    expect(sessions[1]!.text()).toContain('Demo')
  })

  it('shows loading, then an empty list without creating a database', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const { wrapper } = viewer()
    await wrapper.get('h2 button').trigger('click')
    expect(wrapper.get('[role=status]').text()).toBe('Loading history…')
    await vi.waitFor(() => expect(wrapper.text()).toContain('No measurements have been saved.'))
    expect(await indexedDB.databases()).toEqual([])
  })

  it('distinguishes a list read failure from an empty list and allows a retry', async () => {
    vi.spyOn(history, 'listSessions').mockRejectedValueOnce(new Error('read failed'))
    const { wrapper } = viewer()
    await wrapper.get('h2 button').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.get('[role=alert]').text()).toContain(
        'Could not load the measurement history',
      ),
    )
    expect(wrapper.text()).not.toContain('No measurements have been saved.')
    await wrapper.get('.history-actions button').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('No measurements have been saved.'))
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
  })

  it('shows stored counts, partial seconds, observed zeroes and date rollover in both languages', async () => {
    await history.createSession(db, completed, [...rows].reverse())
    const { wrapper, locale } = viewer()
    await openList(wrapper)
    await openDetail(wrapper)
    expect(fields(wrapper)).toMatchObject({
      'Session ID': id,
      'Time zone at start': 'Asia/Tokyo',
      IN: '3',
      OUT: '2',
      'Total crossings': '5',
      Status: 'Completed',
      Input: 'Camera',
      Started: 'Jun 1, 2026, 11:59:35 PM GMT+09:00',
      Ended: 'Jun 2, 2026, 12:01:00 AM GMT+09:00',
    })
    expect(tableRows(wrapper)).toEqual([
      ['Jun 1, 2026, 11:59 PM GMT+09:00', '2', '0', '24.999 seconds', '0.001 seconds'],
      ['Jun 2, 2026, 12:00 AM GMT+09:00', '0', '0', '60 seconds', '59 seconds'],
      ['Jun 2, 2026, 12:01 AM GMT+09:00', '1', '2', '0.25 seconds', '0 seconds'],
    ])
    const read = vi.spyOn(indexedDB, 'open')
    locale.value = 'ja'
    await nextTick()
    expect(fields(wrapper)).toMatchObject({
      計測状態: '完了',
      終了理由: '操作による終了',
      入力: 'カメラ',
    })
    expect(tableRows(wrapper)[1]![0]).toMatch(/2026\/06\/02 00:00 GMT\+09:00/)
    expect(read).not.toHaveBeenCalled()
  })

  it('reports an unknown end separately from the last saved checkpoint after unexpected close', async () => {
    await history.createSession(
      db,
      { ...running, status: 'interrupted', endReason: 'unexpected-close' },
      rows,
    )
    const { wrapper, locale } = viewer()
    locale.value = 'ja'
    await openList(wrapper)
    const expected = {
      計測状態: '中断',
      終了: '不明',
      終了理由: '最終終了状態を確認できなかった',
      '保存済みの範囲（この時刻まで）': expect.stringMatching(
        /2026\/06\/02 00[:時]01[:分]00秒? GMT\+09:00/,
      ),
    }
    expect(fields(wrapper)).toMatchObject(expected)
    await openDetail(wrapper)
    expect(fields(wrapper)).toMatchObject(expected)
  })

  it('browses and refreshes a live writer’s checkpoint using only readonly transactions', async () => {
    await history.createSession(db, running, rows)
    const original = await history.getSession(db, id)
    const locks = stubMeasurementLocks()
    locks.held.add('people-flow-counter:measurement-history')
    const transaction = vi.spyOn(FakeDatabase.prototype, 'transaction')
    const { wrapper } = viewer()
    await openList(wrapper)
    await openDetail(wrapper)
    expect(wrapper.find('.delete-button').exists()).toBe(false)
    expect(wrapper.text()).toContain('reload the test page')
    expect(fields(wrapper)).toMatchObject({
      Status: 'Measuring or end unconfirmed',
      Ended: 'Unknown',
      'End reason': 'Unconfirmed',
    })
    await wrapper.get('.history-actions button:last-child').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('#history-minutes').exists()).toBe(true))
    await wrapper.get('.history-actions button:first-child').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.history-list').exists()).toBe(true))
    expect(transaction.mock.calls).toEqual([
      [['sessions'], 'readonly'],
      [['sessions', 'minutes'], 'readonly'],
      [['sessions', 'minutes'], 'readonly'],
      [['sessions'], 'readonly'],
    ])
    expect(locks.request).not.toHaveBeenCalled()
    expect(await history.getSession(db, id)).toEqual(original)
    expect(document.activeElement).toBe(wrapper.get('.history-list button').element)
  })

  it('uses the current detail even when a separate writer advanced the listed revision', async () => {
    const initial = {
      ...running,
      checkpointAt: running.startedAt,
      totalIn: 0,
      totalOut: 0,
      revision: 0,
    }
    await history.createSession(db, initial)
    const { wrapper } = viewer()
    await openList(wrapper)
    expect(fields(wrapper)).toMatchObject({ IN: '0', OUT: '0' })
    await history.updateSession(db, 0, running, rows)
    await openDetail(wrapper)
    expect(fields(wrapper)).toMatchObject({ IN: '3', OUT: '2' })
    await history.updateSession(db, running.revision, { ...completed, revision: 5 }, [])
    await wrapper.get('.history-actions button:last-child').trigger('click')
    await vi.waitFor(() => expect(fields(wrapper)).toMatchObject({ Status: 'Completed' }))
  })

  it('handles a deleted selection and rereads the list on return', async () => {
    await history.createSession(db, completed, rows)
    const { wrapper } = viewer()
    await openList(wrapper)
    stubMeasurementLocks()
    await history.deleteSession(completed)
    await wrapper.get('.history-list button').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('The selected measurement could not be found.'),
    )
    expect(wrapper.find('table').exists()).toBe(false)
    await wrapper.get('.history-actions button:first-child').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('No measurements have been saved.'))
  })

  it('shows a detail error when getSession finds a missing minute, without filling the gap', async () => {
    await history.createSession(db, completed, rows)
    const { wrapper } = viewer()
    await openList(wrapper)
    const tx = db.transaction('minutes', 'readwrite')
    tx.objectStore('minutes').delete([id, minute + 60_000])
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    await wrapper.get('.history-list button').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.get('[role=alert]').text()).toContain(
        'Could not load the measurement details',
      ),
    )
    expect(wrapper.find('dl, table').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No minute records')
  })

  it('reports unreadable persisted dates as a list error', async () => {
    const tx = db.transaction('sessions', 'readwrite')
    tx.objectStore('sessions').put({
      ...running,
      startedAt: Number.MAX_SAFE_INTEGER,
      checkpointAt: Number.MAX_SAFE_INTEGER,
      lastSavedAt: minute,
    })
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    const { wrapper } = viewer()
    await wrapper.get('h2 button').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('[role=alert]').text()).toContain('Could not load'))
    expect(wrapper.find('dl').exists()).toBe(false)
  })

  it('displays the exact total when two safe direction counts have a larger sum', async () => {
    const count = Number.MAX_SAFE_INTEGER
    const end = minute + 1
    await history.createSession(
      db,
      {
        ...completed,
        startedAt: minute,
        endedAt: end,
        checkpointAt: end,
        totalIn: count,
        totalOut: 2,
      },
      [{ sessionId: id, minuteStart: minute, in: count, out: 2, measuredMs: 1, observedMs: 0 }],
    )
    const { wrapper } = viewer()
    await openList(wrapper)
    await openDetail(wrapper)
    expect(fields(wrapper)['Total crossings']).toBe('9007199254740993')
  })

  it('shows an empty checkpoint without inventing the starting minute', async () => {
    await history.createSession(db, {
      ...running,
      checkpointAt: running.startedAt,
      totalIn: 0,
      totalOut: 0,
    })
    const { wrapper } = viewer()
    await openList(wrapper)
    await openDetail(wrapper)
    expect(wrapper.text()).toContain('No minute records have been saved.')
    expect(wrapper.find('tbody tr').exists()).toBe(false)
  })

  it('keeps navigation on the list when an older detail request returns later', async () => {
    await history.createSession(db, completed, rows)
    const { wrapper } = viewer()
    await openList(wrapper)
    let finish!: () => void
    const get = vi.spyOn(history, 'getSession').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(null)
        }),
    )
    await wrapper.get('.history-list button').trigger('click')
    await vi.waitFor(() => expect(get).toHaveBeenCalledOnce())
    await wrapper.get('.history-actions button:first-child').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.history-list').exists()).toBe(true))
    finish()
    await nextTick()
    await nextTick()
    expect(wrapper.find('.history-list').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('could not be found')
  })

  it('keeps both repeated DST minutes in UTC order across pages', async () => {
    const start = Date.UTC(2026, 10, 1, 5)
    const end = start + 61 * 60_000
    const session = {
      ...completed,
      startedAt: start,
      checkpointAt: end,
      endedAt: end,
      timeZone: 'America/New_York',
      totalIn: 0,
      totalOut: 0,
    }
    await history.createSession(
      db,
      session,
      Array.from({ length: 61 }, (_, i) => ({
        sessionId: id,
        minuteStart: start + i * 60_000,
        in: 0,
        out: 0,
        measuredMs: 60_000,
        observedMs: 0,
      })),
    )
    const { wrapper } = viewer()
    await openList(wrapper)
    await openDetail(wrapper)
    expect(tableRows(wrapper)).toHaveLength(60)
    expect(tableRows(wrapper)[0]![0]).toBe('Nov 1, 2026, 1:00 AM GMT-04:00')
    await wrapper.get('.minute-pages button:last-child').trigger('click')
    expect(tableRows(wrapper)).toHaveLength(1)
    expect(tableRows(wrapper)[0]![0]).toBe('Nov 1, 2026, 1:00 AM GMT-05:00')
    await wrapper.get('.minute-pages button:first-child').trigger('click')
    expect(tableRows(wrapper)[0]![0]).toContain('GMT-04:00')
  })

  it.each([
    ['Asia/Kathmandu', '8:44 PM GMT+05:45'],
    ['America/St_Johns', '12:29 PM GMT-02:30'],
  ])('uses the saved fractional offset in %s', async (timeZone, time) => {
    await history.createSession(db, { ...completed, timeZone }, rows)
    const { wrapper } = viewer()
    await openList(wrapper)
    await openDetail(wrapper)
    expect(tableRows(wrapper)[0]![0]).toContain(time)
  })
})

describe('deleting a displayed measurement', () => {
  beforeEach(() => {
    // jsdom has the dialog element but does not implement the native modal API.
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true
      },
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  })

  async function detail() {
    const locks = stubMeasurementLocks()
    await history.createSession(db, completed, rows)
    const result = viewer()
    await openList(result.wrapper)
    expect(result.wrapper.find('.delete-button').exists()).toBe(false)
    await openDetail(result.wrapper)
    return { ...result, locks }
  }

  it('identifies the target in either language, focuses Cancel and cancels without storage access', async () => {
    const { wrapper, locale, locks } = await detail()
    const open = vi.spyOn(indexedDB, 'open')
    await wrapper.get('.delete-button').trigger('click')
    const dialog = wrapper.get('dialog[open]')
    expect(dialog.text()).toContain('Jun 1, 2026, 11:59:35 PM GMT+09:00')
    expect(dialog.text()).toContain('IN 3 / OUT 2')
    expect(dialog.text()).toContain('This cannot be undone')
    expect(document.activeElement).toBe(dialog.get('button').element)
    locale.value = 'ja'
    await nextTick()
    expect(dialog.text()).toContain('削除後は元に戻せません')
    await dialog.get('button').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.delete-button').element)
    expect(open).not.toHaveBeenCalled()
    expect(locks.request).not.toHaveBeenCalled()
    expect(await history.getSession(db, id)).toMatchObject({ session: completed, minutes: rows })
  })

  it('commits once, reloads the list and focuses Refresh', async () => {
    const { wrapper, locks } = await detail()
    await history.createSession(
      db,
      { ...completed, sessionId: 'another' },
      rows.map((row) => ({ ...row, sessionId: 'another' })),
    )
    const read = vi.spyOn(history, 'listSessions')
    await wrapper.get('.delete-button').trigger('click')
    const confirm = wrapper.get('.confirm-delete')
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
    await vi.waitFor(() => expect(wrapper.find('.history-list').exists()).toBe(true))
    expect(
      wrapper.findAll('.history-list button').map((button) => button.attributes('data-session')),
    ).toEqual(['another'])
    expect(wrapper.text()).toContain('Measurement and minute-by-minute data deleted.')
    expect(document.activeElement?.textContent).toBe('Refresh')
    expect(locks.request).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['changed', 'Refresh and review'],
    ['missing', 'no longer exists'],
    ['busy', 'try again after saving'],
    ['error', 'Could not delete'],
  ])('keeps details and explains %s on confirmation', async (fault, message) => {
    const { wrapper, locks } = await detail()
    await wrapper.get('.delete-button').trigger('click')
    if (fault === 'missing') await history.deleteSession(completed)
    if (fault === 'changed') {
      const tx = db.transaction('sessions', 'readwrite')
      tx.objectStore('sessions').put({
        ...completed,
        revision: completed.revision + 1,
        lastSavedAt: minute,
      })
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    }
    if (fault === 'busy') locks.held.add('people-flow-counter:measurement-history')
    if (fault === 'error')
      vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
        throw new Error('unavailable')
      })
    await wrapper.get('.confirm-delete').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('[role=alert]').text()).toContain(message))
    expect(wrapper.find('#history-minutes').exists()).toBe(true)
    expect(document.activeElement?.textContent).toBe('Refresh')
    expect((await history.getSession(db, id))?.minutes).toEqual(
      fault === 'missing' ? undefined : rows,
    )
  })

  it('ignores an old list response even after the confirmed deletion has committed', async () => {
    const { wrapper } = await detail()
    const stale = await history.listSessions(db)
    let finishRead!: (sessions: typeof stale) => void
    const list = vi.spyOn(history, 'listSessions').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve
        }),
    )
    await wrapper.get('.history-actions button').trigger('click')
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce())
    await wrapper.get('.history-actions button').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.history-list').exists()).toBe(true))
    await openDetail(wrapper)
    await wrapper.get('.delete-button').trigger('click')
    await wrapper.get('.confirm-delete').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('No measurements have been saved.'))
    finishRead(stale)
    await nextTick()
    await nextTick()
    expect(wrapper.find('.history-list').exists()).toBe(false)
    expect(wrapper.text()).toContain('Measurement and minute-by-minute data deleted.')
  })

  it('blocks deletion while the local measurement or final save is active', async () => {
    const { wrapper, locks } = await detail()
    await wrapper.setProps({ deletionBlocked: true })
    expect(wrapper.get('.delete-button').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('try again after saving')
    expect(locks.request).not.toHaveBeenCalled()
  })
})
