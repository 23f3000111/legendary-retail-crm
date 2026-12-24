import { beforeEach, describe, expect, it } from 'vitest'
import { useData } from './useData'
import { settle, signInAs, startFixture, written } from './testing'
import { availableTransitions, isOpen, seenBy } from '../lib/po-machine'
import type { LocalBackend } from '../api/local'
import type { PoStatus, PurchaseOrder } from '../data/types'

/**
 * Client, 20 October: a promoter can make an order whenever it is needed, not
 * only when closing the day — and save it as a draft to send later.
 */

let lb: LocalBackend
beforeEach(() => {
  lb = startFixture('teokoknian', undefined, 'klia-t2')
})

const draft = (id = 'PO-TEST-DRAFT', locationId = 'klia-t2'): PurchaseOrder => ({
  id,
  locationId,
  createdBy: 'Teo Kok Nian',
  createdAt: '2026-10-18T03:00:00.000Z',
  priority: 'standard',
  notes: '',
  status: 'draft',
  lines: [
    { skuId: 'violet-retail', qtyRequested: 12, qtyApproved: null, qtyShipped: null },
    { skuId: 'orchid-retail', qtyRequested: 24, qtyApproved: null, qtyShipped: null },
  ],
  events: [{ status: 'draft', actor: 'Teo Kok Nian', role: 'promoter', at: '2026-10-18T03:00:00.000Z' }],
})
const order = (id = 'PO-TEST-DRAFT') => useData.getState().purchaseOrders.find((p) => p.id === id)

describe('a draft order', () => {
  it('is saved at the store, in the order its lines were put in, and logged as a draft', () => {
    useData.getState().createPurchaseOrder(draft())
    expect(order()?.status).toBe('draft')
    expect(order()?.lines.map((l) => l.skuId)).toEqual(['violet-retail', 'orchid-retail'])
    expect(written()[0]).toMatchObject({ action: 'order.drafted' })
    expect(written()[0].summary).toMatch(/^Saved a draft order PO-TEST-DRAFT for KLIA T2/)
  })

  it('stays out of head office’s way until it is sent', () => {
    const d = draft()
    // Not in flight, nothing for Kelly to do, and not in head office's lists.
    expect(isOpen(d)).toBe(false)
    expect(availableTransitions(d, 'ops')).toEqual([])
    expect(seenBy(d, 'ops')).toBe(false)
    expect(seenBy(d, 'md')).toBe(false)
    expect(seenBy(d, 'promoter')).toBe(true)
    expect(seenBy({ ...d, status: 'submitted' }, 'ops')).toBe(true)
  })

  it('can be changed, then sent to Kelly — and counts as raised when it is sent', () => {
    useData.getState().createPurchaseOrder(draft())
    const changed = useData.getState().editPurchaseOrder({
      poId: 'PO-TEST-DRAFT',
      lines: [
        { skuId: 'orchid-retail', qty: 24 },
        { skuId: 'violet-retail', qty: 12 },
      ],
      notes: '',
      priority: 'standard',
    })
    expect(changed.ok).toBe(true)
    expect(written()[0].detail).toBe('Changed the order of the items')

    const sent = useData.getState().transitionPo({
      poId: 'PO-TEST-DRAFT',
      to: 'submitted',
      actor: 'Teo Kok Nian',
      role: 'promoter',
    })
    expect(sent.ok).toBe(true)
    expect(order()?.status).toBe('submitted')
    expect(order()!.createdAt > '2026-10-18T03:00:00.000Z').toBe(true)
    expect(isOpen(order()!)).toBe(true)
    expect(availableTransitions(order()!, 'ops').map((t) => t.to)).toContain('approved')
  })

  it('can be deleted; an order that has been sent cannot', async () => {
    useData.getState().createPurchaseOrder(draft())
    expect(useData.getState().deleteDraftOrder('PO-TEST-DRAFT').ok).toBe(true)
    expect(order()).toBeUndefined()
    expect(written()[0]).toMatchObject({ action: 'order.draft_deleted' })
    await settle()
    expect(lb.allDocs().find((d) => d.kind === 'po' && d.id === 'PO-TEST-DRAFT')?.deleted).toBe(true)

    useData.getState().createPurchaseOrder({ ...draft('PO-TEST-SENT'), status: 'submitted' })
    const refused = useData.getState().deleteDraftOrder('PO-TEST-SENT')
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/sent/)
  })

  it('belongs to its store: another store cannot change or delete it', () => {
    useData.getState().createPurchaseOrder(draft())
    signInAs(lb, 'teokoknian', 'pavilion-5')
    expect(
      useData.getState().editPurchaseOrder({
        poId: 'PO-TEST-DRAFT',
        lines: [{ skuId: 'orchid-retail', qty: 1 }],
        notes: '',
        priority: 'standard',
      }).ok,
    ).toBe(false)
    expect(useData.getState().deleteDraftOrder('PO-TEST-DRAFT').ok).toBe(false)
  })

  it('is the only order the server lets anyone delete', () => {
    const token = lb.openSessionForTests('teokoknian', 'klia-t2')
    const put = (po: PurchaseOrder) =>
      lb.putSync(token, [{ kind: 'po', id: po.id, locationId: po.locationId, doc: po }])
    put(draft('PO-TEST-A'))
    put({ ...draft('PO-TEST-B'), status: 'submitted' })
    expect(lb.removeSync(token, 'po', ['PO-TEST-A']).ok).toBe(true)
    const kept = lb.removeSync(token, 'po', ['PO-TEST-B'])
    expect(kept.ok).toBe(false)
    expect(kept.error).toMatch(/sent/)

    // Nor can a sent order be turned back into a draft to get round that —
    // or approved by the store that asked for it.
    expect(put({ ...draft('PO-TEST-B'), status: 'draft' }).error).toMatch(/cannot move/)
    expect(put({ ...draft('PO-TEST-B'), status: 'approved' }).error).toMatch(/cannot move/)
    expect(lb.removeSync(token, 'po', ['PO-TEST-B']).ok).toBe(false)
  })
})

// 24 December: a store cannot change an order Kelly has approved, whatever it
// sends — and can always receive one, as the warehouse sent it.
describe('an order on its way back to the store', () => {
  const ID = 'PO-TEST-WAY'
  const DESKS = {
    promoter: ['teokoknian', 'Teo Kok Nian', 'klia-t2'],
    ops: ['kelly', 'Kelly Tew'],
    warehouse: ['an', 'Xi An'],
    finance: ['siew-fang', 'Siew Fang'],
  } as const
  type Desk = keyof typeof DESKS
  const at = (desk: Desk) => signInAs(lb, DESKS[desk][0], DESKS[desk][2])
  const filed = () => lb.allDocs().find((d) => d.kind === 'po' && d.id === ID)?.doc as PurchaseOrder

  /** One move, by the desk signed in, through the app; then what the server says to it. */
  const move = async (desk: Desk, to: PoStatus, extra: Record<string, Record<string, number>> = {}) => {
    const r = useData.getState().transitionPo({ poId: ID, to, actor: DESKS[desk][1], role: desk, ...extra })
    expect(r, `${desk} ${to}`).toEqual({ ok: true })
    await settle()
    expect(filed().status).toBe(to)
  }
  const clear = async () => {
    at('finance')
    expect(useData.getState().clearAccounts({ poId: ID, actor: 'Siew Fang', role: 'finance' }).ok).toBe(true)
    await settle()
  }

  /** 24 Orchid and 12 Violet asked for; 18 Orchid approved, 10 packed. */
  const AS_PACKED = [
    { skuId: 'violet-retail', qtyRequested: 12, qtyApproved: 12, qtyShipped: 12 },
    { skuId: 'orchid-retail', qtyRequested: 24, qtyApproved: 18, qtyShipped: 10 },
  ]
  const sendOut = async () => {
    useData.getState().createPurchaseOrder({ ...draft(ID), status: 'submitted' })
    await settle()
    at('ops')
    await move('ops', 'approved', { approvedQty: { 'orchid-retail': 18, 'violet-retail': 12 } })
    at('warehouse')
    await move('warehouse', 'packed', { packedQty: { 'orchid-retail': 10, 'violet-retail': 12 } })
    await move('warehouse', 'in_transit')
  }

  it('is received as the warehouse packed it, though Kelly trimmed it and it was packed short', async () => {
    await sendOut()
    at('promoter')
    const errors = useData.getState().errorSeq
    await move('promoter', 'received')
    expect(filed().lines).toEqual(AS_PACKED)
    expect(useData.getState().errorSeq).toBe(errors)
  })

  it('is received the same after Finance clears it, before the store’s phone has heard', async () => {
    await sendOut()
    at('promoter')
    // Finance clears it on another device; this phone still has it as it was.
    const token = lb.openSessionForTests('siew-fang')
    const cleared = { ...filed(), financeClearedBy: 'Siew Fang', financeClearedAt: '2026-10-19T03:00:00.000Z' }
    expect(lb.putSync(token, [{ kind: 'po', id: ID, locationId: 'klia-t2', doc: cleared }]).ok).toBe(true)
    await move('promoter', 'received')
    expect(filed().lines).toEqual(AS_PACKED)
  })

  it('is received the same after Finance clears it, once the phone has', async () => {
    await sendOut()
    await clear()
    at('promoter')
    await move('promoter', 'received')
    expect(filed()).toMatchObject({ lines: AS_PACKED, financeClearedBy: 'Siew Fang' })
  })

  it('is received by Kelly for the store, or by both', async () => {
    await sendOut()
    at('promoter')
    const phone = useData.getState().purchaseOrders.find((p) => p.id === ID)!
    at('ops')
    await move('ops', 'received')
    expect(filed().lines).toEqual(AS_PACKED)
    // The store confirms too, on a phone that still has it on its way.
    const token = lb.openSessionForTests('teokoknian', 'klia-t2')
    const again = lb.putSync(token, [{ kind: 'po', id: ID, locationId: 'klia-t2', doc: { ...phone, status: 'received' } }])
    expect(again).toEqual({ ok: true })
  })

  it('keeps its items through any request made by hand, at every step', async () => {
    const token = () => lb.openSessionForTests('teokoknian', 'klia-t2')
    const tamper = (to: PoStatus) => {
      const before = filed()
      const more = before.lines.map((l) => ({ ...l, qtyRequested: 99, qtyApproved: 99, qtyShipped: 99 }))
      const r = lb.putSync(token(), [{ kind: 'po', id: ID, locationId: 'klia-t2', doc: { ...before, status: to, lines: more } }])
      expect(r.error, `${before.status} to ${to}`).toMatch(/^Kelly has approved this order/)
      expect(filed()).toEqual(before)
    }
    useData.getState().createPurchaseOrder({ ...draft(ID), status: 'submitted' })
    await settle()
    at('ops')
    await move('ops', 'approved')
    tamper('approved')
    at('warehouse')
    await move('warehouse', 'packed')
    tamper('packed')
    await move('warehouse', 'in_transit')
    tamper('in_transit')
    tamper('received')
    at('promoter')
    await move('promoter', 'received')
    tamper('received')
  })
})
