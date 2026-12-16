import { describe, expect, it } from 'vitest'
import { selectWarehouseHistory, selectWarehouseStock } from './warehouse'
import type { CrmData, PoStatus, PurchaseOrder, WarehouseMove } from '../data/types'

/**
 * 16 December: the warehouse's own stock. A product's figure is its last
 * count, less the store orders sent since — which come off by themselves —
 * plus or minus everything else the warehouse recorded since.
 */

let seq = 0
const move = (over: Partial<WarehouseMove>): WarehouseMove => {
  seq += 1
  return {
    id: `wm-${seq}`,
    entryId: `we-${seq}`,
    skuId: 'orchid-retail',
    reason: 'count',
    qty: 100,
    by: 'Xi An',
    at: '2026-12-10T02:00:00.000Z',
    ...over,
  }
}

const order = (
  id: string,
  at: string,
  lines: [skuId: string, requested: number, shipped: number][],
  status: PoStatus = 'in_transit',
): PurchaseOrder => ({
  id,
  locationId: 'pavilion-5',
  createdBy: 'Low Mei Yee',
  createdAt: '2026-12-01T02:00:00.000Z',
  priority: 'standard',
  notes: '',
  status,
  lines: lines.map(([skuId, requested, shipped]) => ({
    skuId,
    qtyRequested: requested,
    qtyApproved: requested,
    qtyShipped: status === 'approved' ? null : shipped,
  })),
  events: [
    { status: 'submitted', actor: 'Low Mei Yee', role: 'promoter', at: '2026-12-01T02:00:00.000Z' },
    ...(status === 'in_transit' || status === 'received'
      ? [{ status: 'in_transit' as const, actor: 'Xi An', role: 'warehouse' as const, at }]
      : []),
  ],
})

const data = (warehouseMoves: WarehouseMove[], purchaseOrders: PurchaseOrder[] = []): CrmData => ({
  today: '2026-12-16',
  closings: [],
  purchaseOrders,
  alerts: [],
  targets: [],
  promotions: [],
  audit: [],
  users: [],
  liveLines: {},
  partnerSales: [],
  warehouseMoves,
})

const orchid = (d: CrmData) => selectWarehouseStock(d).find((r) => r.skuId === 'orchid-retail')!

describe('the warehouse’s figure for a product', () => {
  it('is not counted until the warehouse counts it, whatever it recorded before', () => {
    const rows = selectWarehouseStock(data([move({ reason: 'ecommerce', qty: -2 })]))
    expect(rows.length).toBeGreaterThan(30)
    expect(rows.every((r) => !r.counted && r.onHand === 0)).toBe(true)
    // Testers and vials too: the stores order them from the warehouse.
    expect(rows.some((r) => r.variant === 'tester')).toBe(true)
    expect(rows.some((r) => r.variant === 'vial')).toBe(true)
  })

  it('starts at the count, and the latest count stands', () => {
    const d = data([move({ qty: 100 }), move({ qty: 90, at: '2026-12-12T02:00:00.000Z', by: 'Kim Lim' })])
    expect(orchid(d)).toMatchObject({ counted: true, onHand: 90, countedAt: '2026-12-12T02:00:00.000Z', countedBy: 'Kim Lim' })
  })

  it('loses a store order when it is sent, at what was packed, and not one sent before the count', () => {
    const d = data(
      [move({ qty: 100 })],
      [
        order('PO-BEFORE', '2026-12-09T08:00:00.000Z', [['orchid-retail', 12, 12]]),
        order('PO-SENT', '2026-12-11T08:00:00.000Z', [['orchid-retail', 30, 24], ['violet-retail', 6, 6]]),
        order('PO-PACKED', '2026-12-11T09:00:00.000Z', [['orchid-retail', 10, 10]], 'packed'),
        order('PO-ARRIVED', '2026-12-12T08:00:00.000Z', [['orchid-retail', 5, 5]], 'received'),
      ],
    )
    expect(orchid(d)).toMatchObject({ onHand: 100 - 24 - 5, wentOut: 29, cameIn: 0 })
  })

  it('moves by what was recorded after the count, and not by what came before it', () => {
    const d = data([
      move({ reason: 'ecommerce', qty: -7, at: '2026-12-09T02:00:00.000Z' }),
      move({ qty: 100 }),
      move({ reason: 'ecommerce', qty: -2, at: '2026-12-11T02:00:00.000Z' }),
      move({ reason: 'stock_in', qty: 240, at: '2026-12-11T03:00:00.000Z' }),
      move({ reason: 'dealer', qty: -12, partnerId: 'dlr-zapin', at: '2026-12-11T04:00:00.000Z' }),
      move({ reason: 'correction', qty: 3, at: '2026-12-11T05:00:00.000Z' }),
      move({ skuId: 'violet-retail', reason: 'stock_in', qty: 60, at: '2026-12-11T03:00:00.000Z' }),
    ])
    expect(orchid(d)).toMatchObject({ onHand: 100 - 2 + 240 - 12 + 3, cameIn: 243, wentOut: 14 })
    // Violet was never counted: what came in is on record, not a figure.
    expect(selectWarehouseStock(d).find((r) => r.skuId === 'violet-retail')).toMatchObject({ counted: false, onHand: 0 })
  })
})

describe('a product’s history at the warehouse', () => {
  it('lists the counts, what was recorded and the orders sent, newest first, with who', () => {
    const d = data(
      [
        move({ reason: 'ecommerce', qty: -7, at: '2026-12-09T02:00:00.000Z', note: 'Shopee 2412' }),
        move({ qty: 100 }),
        move({ reason: 'dealer', qty: -12, partnerId: 'dlr-zapin', at: '2026-12-11T04:00:00.000Z', by: 'Kim Lim' }),
      ],
      [
        order('PO-BEFORE', '2026-12-09T08:00:00.000Z', [['orchid-retail', 12, 12]]),
        order('PO-SENT', '2026-12-11T08:00:00.000Z', [['orchid-retail', 30, 24]]),
      ],
    )
    const h = selectWarehouseHistory(d, 'orchid-retail')
    expect(h.map((e) => [e.kind, e.change, e.inFigure])).toEqual([
      ['sent', -24, true],
      ['recorded', -12, true],
      ['counted', 0, true],
      ['recorded', -7, false],
    ])
    expect(h[0]).toMatchObject({ poId: 'PO-SENT', locationId: 'pavilion-5', by: 'Xi An' })
    expect(h[1]).toMatchObject({ reason: 'dealer', partnerId: 'dlr-zapin', by: 'Kim Lim' })
    expect(h[2]).toMatchObject({ counted: 100, by: 'Xi An' })
    expect(h[3]).toMatchObject({ reason: 'ecommerce', note: 'Shopee 2412' })
  })
})
