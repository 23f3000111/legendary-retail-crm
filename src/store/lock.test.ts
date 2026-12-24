import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useData } from './useData'
import { selectStock, selectSuggestedPoLines } from './selectors'
import { settle, signInAs, startFixture, written } from './testing'
import { applyCatalogue, orderableSkus, sellableSkus, skuById, type CatalogueEntry } from '../data/products'
import type { LocalBackend } from '../api/local'
import type { PoStatus, PurchaseOrder } from '../data/types'

/**
 * The client, 24 December: "We would like to add lock item function. When some
 * SKU no stock, me Davy and Kelly can lock the SKU, to prevent promoters from
 * placing orders for those sku."
 */

let lb: LocalBackend
beforeEach(() => {
  lb = startFixture('kelly')
})
afterEach(() => applyCatalogue([]))

const act = useData.getState
const atStore = () => signInAs(lb, 'teokoknian', 'klia-t2')

const order = (status: PoStatus, lines: Record<string, number>, id = 'PO-TEST-LOCK'): PurchaseOrder => ({
  id,
  locationId: 'klia-t2',
  createdBy: 'Teo Kok Nian',
  createdAt: '2026-10-18T03:00:00.000Z',
  priority: 'standard',
  notes: '',
  status,
  lines: Object.entries(lines).map(([skuId, qty]) => ({ skuId, qtyRequested: qty, qtyApproved: null, qtyShipped: null })),
  events: [],
})
const onRecord = (id = 'PO-TEST-LOCK') => act().purchaseOrders.find((p) => p.id === id)
const change = (lines: Record<string, number>) =>
  act().editPurchaseOrder({
    poId: 'PO-TEST-LOCK',
    lines: Object.entries(lines).map(([skuId, qty]) => ({ skuId, qty })),
    notes: '',
    priority: 'standard',
  })

describe('locking a product', () => {
  it('is Davy’s, Kelly’s and Chloe’s to do, and nobody else’s', () => {
    for (const who of ['davy', 'kelly', 'chloe']) {
      signInAs(lb, who)
      expect(act().lockProduct('orchid-retail').ok, who).toBe(true)
      expect(act().unlockProduct('orchid-retail').ok, who).toBe(true)
    }
    for (const [who, at] of [
      ['siew-fang', undefined],
      ['vins', undefined],
      ['imran', undefined],
      ['teokoknian', 'klia-t2'],
    ] as const) {
      signInAs(lb, who, at)
      expect(act().lockProduct('orchid-retail').ok, who).toBe(false)
      expect(skuById('orchid-retail')?.lock, who).toBeUndefined()
    }
  })

  it('says who locked it and when, and writes both moves in the log', async () => {
    act().lockProduct('orchid-retail')
    expect(skuById('orchid-retail')?.lock).toMatchObject({ by: 'Kelly Tew', at: expect.stringMatching(/^\d{4}-/) })
    expect(written()[0]).toMatchObject({ kind: 'product', action: 'product.locked', summary: 'Locked Orchid · 30ml' })
    await settle()
    const doc = lb.allDocs().find((d) => d.kind === 'product' && d.id === 'orchid-retail')?.doc as CatalogueEntry
    expect(doc.lock?.by).toBe('Kelly Tew')

    act().unlockProduct('orchid-retail')
    expect(skuById('orchid-retail')?.lock).toBeUndefined()
    expect(written()[0]).toMatchObject({ action: 'product.unlocked', summary: 'Unlocked Orchid · 30ml' })
  })

  it('leaves it on sale and on the range: what a store has, it can still sell', () => {
    act().lockProduct('orchid-retail')
    expect(sellableSkus.some((s) => s.id === 'orchid-retail')).toBe(true)
    expect(orderableSkus.some((s) => s.id === 'orchid-retail')).toBe(true)
  })

  it('stays through a change of price', () => {
    act().lockProduct('orchid-retail')
    const sku = skuById('orchid-retail')!
    const saved = act().saveProduct({
      skuId: sku.id,
      retailPriceMYR: 248,
      promotionPriceMYR: sku.promotionPriceMYR,
      promotion2MYR: sku.promotion2MYR,
      reorderPoint: sku.reorderPoint,
      caseSize: sku.caseSize,
    })
    expect(saved.ok).toBe(true)
    expect(skuById('orchid-retail')).toMatchObject({ retailPriceMYR: 248, lock: { by: 'Kelly Tew' } })
  })

  it('is refused twice over, and for a product off the range', () => {
    act().lockProduct('orchid-retail')
    expect(act().lockProduct('orchid-retail').error).toMatch(/already locked/)
    expect(act().unlockProduct('violet-retail').error).toMatch(/not locked/)
    act().removeProduct('violet-retail')
    expect(act().lockProduct('violet-retail').error).toMatch(/off the range/)
  })
})

describe('a store ordering a locked product', () => {
  const lock = () => {
    act().lockProduct('orchid-retail')
    atStore()
  }

  it('cannot send it, and is told which product', () => {
    lock()
    const sent = act().createPurchaseOrder(order('submitted', { 'orchid-retail': 24, 'violet-retail': 12 }))
    expect(sent.ok).toBe(false)
    expect(sent.error).toBe('Orchid · 30ml is locked by head office: there is no stock to send. Take it off the order.')
    expect(onRecord()).toBeUndefined()
  })

  it('can send everything else', () => {
    lock()
    expect(act().createPurchaseOrder(order('submitted', { 'violet-retail': 12 })).ok).toBe(true)
    expect(onRecord()?.status).toBe('submitted')
  })

  it('keeps a draft with it on, and cannot send that until it comes off', () => {
    atStore()
    act().createPurchaseOrder(order('draft', { 'orchid-retail': 24, 'violet-retail': 12 }))
    signInAs(lb, 'kelly')
    lock()
    const send = () =>
      act().transitionPo({ poId: 'PO-TEST-LOCK', to: 'submitted', actor: 'Teo Kok Nian', role: 'promoter' })
    expect(send().error).toMatch(/Orchid · 30ml is locked/)
    expect(onRecord()?.status).toBe('draft')
    expect(change({ 'violet-retail': 12 }).ok).toBe(true)
    expect(send().ok).toBe(true)
  })

  it('leaves an order already with Kelly as it was, which can go down but not up', () => {
    atStore()
    act().createPurchaseOrder(order('submitted', { 'orchid-retail': 24 }))
    signInAs(lb, 'kelly')
    lock()
    expect(change({ 'orchid-retail': 24, 'violet-retail': 12 }).ok).toBe(true)
    expect(change({ 'orchid-retail': 12, 'violet-retail': 12 }).ok).toBe(true)
    expect(change({ 'orchid-retail': 36, 'violet-retail': 12 }).error).toMatch(/Orchid · 30ml is locked/)
  })

  it('cannot send it again on an order Kelly turned down', () => {
    atStore()
    act().createPurchaseOrder(order('submitted', { 'orchid-retail': 24 }))
    signInAs(lb, 'kelly')
    act().transitionPo({ poId: 'PO-TEST-LOCK', to: 'rejected', actor: 'Kelly Tew', role: 'ops', note: 'No stock' })
    lock()
    expect(change({ 'orchid-retail': 24 }).error).toMatch(/Orchid · 30ml is locked/)
  })

  it('does not stop Kelly, who may put it on an order herself', () => {
    atStore()
    act().createPurchaseOrder(order('submitted', { 'violet-retail': 12 }))
    signInAs(lb, 'kelly')
    act().lockProduct('orchid-retail')
    expect(change({ 'violet-retail': 12, 'orchid-retail': 12 }).ok).toBe(true)
  })

  it('is not filled in on the order for it, however low it is', () => {
    const low = selectSuggestedPoLines(act(), 'klia-t2')[0]
    expect(low).toBeDefined()
    act().lockProduct(low.skuId)
    expect(selectSuggestedPoLines(act(), 'klia-t2').some((l) => l.skuId === low.skuId)).toBe(false)
    // The shelf still says how low it is.
    expect(selectStock(act(), 'klia-t2').find((r) => r.skuId === low.skuId)?.status).not.toBe('ok')
  })

  it('is refused by the server too, from a phone that has not heard of the lock', async () => {
    act().lockProduct('orchid-retail')
    await settle()
    const token = lb.openSessionForTests('teokoknian', 'klia-t2')
    const put = (po: PurchaseOrder) => lb.putSync(token, [{ kind: 'po', id: po.id, locationId: po.locationId, doc: po }])
    expect(put(order('submitted', { 'orchid-retail': 24 })).error).toBe(
      'LGD-ORC-R30 is locked by head office: there is no stock to send. Take it off the order.',
    )
    expect(put(order('draft', { 'orchid-retail': 24 })).ok).toBe(true)
    expect(put(order('submitted', { 'violet-retail': 24 }, 'PO-TEST-OTHER')).ok).toBe(true)
  })

  describe('in a request made by hand, not by the app', () => {
    const line = (skuId: string, qtyRequested: unknown) =>
      ({ skuId, qtyRequested, qtyApproved: null, qtyShipped: null }) as PurchaseOrder['lines'][number]
    const LOCKED = /^LGD-ORC-R30 is locked by head office/

    /** An order for 24 Orchid at this point of its way, and Orchid locked since. */
    const lockedSince = async (status: PoStatus) => {
      const token = lb.openSessionForTests('teokoknian', 'klia-t2')
      const put = (po: PurchaseOrder) => lb.putSync(token, [{ kind: 'po', id: po.id, locationId: po.locationId, doc: po }])
      expect(put(order('submitted', { 'orchid-retail': 24 })).ok).toBe(true)
      const kelly = lb.openSessionForTests('kelly')
      const an = lb.openSessionForTests('an')
      const way: [PoStatus, string][] = [
        ['approved', kelly],
        ['packed', an],
        ['in_transit', an],
      ]
      for (const [to, by] of way.slice(0, way.findIndex(([s]) => s === status) + 1)) {
        const po = order(to, { 'orchid-retail': 24 })
        expect(lb.putSync(by, [{ kind: 'po', id: po.id, locationId: po.locationId, doc: po }]).ok).toBe(true)
      }
      act().lockProduct('orchid-retail')
      await settle()
      return (to: PoStatus, lines: PurchaseOrder['lines']) => put({ ...order(to, {}), lines })
    }

    it('counts a product named on two lines once, by what they ask for together', async () => {
      const send = await lockedSince('submitted')
      expect(send('submitted', [line('orchid-retail', 24), line('orchid-retail', 24)]).error).toMatch(LOCKED)
      expect(send('submitted', [line('orchid-retail', 100), line('orchid-retail', -76)]).error).toMatch(LOCKED)
      expect(send('submitted', [line('orchid-retail', 12), line('orchid-retail', 12)]).ok).toBe(true)
    })

    it('takes a quantity that is not a number as more', async () => {
      const send = await lockedSince('submitted')
      for (const qty of ['24', '9999', null, true, undefined]) {
        expect(send('submitted', [line('orchid-retail', qty)]).error).toMatch(LOCKED)
      }
    })

    it('holds an order Kelly has approved to the same', async () => {
      const send = await lockedSince('approved')
      expect(send('approved', [line('orchid-retail', 48)]).error).toMatch(LOCKED)
      expect(send('approved', [line('orchid-retail', 24)]).ok).toBe(true)
    })

    it('never stops a store receiving what was already on its way', async () => {
      const send = await lockedSince('in_transit')
      expect(send('received', [line('orchid-retail', 48)]).error).toMatch(LOCKED)
      expect(send('received', [line('orchid-retail', 24)]).ok).toBe(true)
    })
  })
})
