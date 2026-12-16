import { describe, expect, it } from 'vitest'
import { signOf, warehouseMoveRefusal, WAREHOUSE_REASONS } from './warehouse'
import type { Doc, PutDoc } from '../api/backend'

/**
 * 16 December: "warehouse should also have feature to manually edit the
 * products … because online sales data is not connected to this CRM …
 * addition and minus both". What the warehouse records, line by line, as the
 * server checks it however it was sent.
 */

const move = (doc: Record<string, unknown> = {}, over: Partial<PutDoc> = {}): PutDoc => ({
  kind: 'warehouse_move',
  id: 'wm-1',
  day: '2026-12-16',
  doc: {
    id: 'wm-1',
    entryId: 'we-1',
    skuId: 'orchid-retail',
    reason: 'ecommerce',
    qty: -2,
    by: 'Xi An',
    at: '2026-12-16T03:00:00.000Z',
    ...doc,
  },
  ...over,
})

describe('which way each reason moves the figure', () => {
  it('adds stock in and returns, takes off sales, deliveries, damage and samples, and leaves a correction to say', () => {
    expect(signOf('stock_in')).toBe(1)
    expect(signOf('returned')).toBe(1)
    for (const r of ['ecommerce', 'dealer', 'consignment', 'damaged', 'sample'] as const) expect(signOf(r), r).toBe(-1)
    expect(signOf('correction')).toBe(0)
    expect(WAREHOUSE_REASONS.map((r) => r.reason)).not.toContain('count')
  })
})

describe('a line the warehouse records', () => {
  it('goes through as an e-commerce sale, a count, stock in or a correction either way', () => {
    expect(warehouseMoveRefusal(move())).toBeNull()
    expect(warehouseMoveRefusal(move({ reason: 'count', qty: 0 }))).toBeNull()
    expect(warehouseMoveRefusal(move({ reason: 'count', qty: 140 }))).toBeNull()
    expect(warehouseMoveRefusal(move({ reason: 'stock_in', qty: 240 }))).toBeNull()
    expect(warehouseMoveRefusal(move({ reason: 'correction', qty: 3 }))).toBeNull()
    expect(warehouseMoveRefusal(move({ reason: 'correction', qty: -3 }))).toBeNull()
  })

  it('names the partner a dealer or consignment delivery went to, and only then', () => {
    expect(warehouseMoveRefusal(move({ reason: 'dealer', partnerId: 'dlr-zapin' }))).toBeNull()
    expect(warehouseMoveRefusal(move({ reason: 'dealer' }))).toMatch(/which dealer/)
    expect(warehouseMoveRefusal(move({ reason: 'dealer', partnerId: 'pavilion-5' }))).toMatch(/which dealer/)
    expect(warehouseMoveRefusal(move({ reason: 'consignment', partnerId: 'dlr-zapin' }))).toMatch(/which consignment/)
    expect(warehouseMoveRefusal(move({ partnerId: 'dlr-zapin' }))).toMatch(/only a dealer or consignment/)
  })

  it('takes the sign from the reason, in whole units', () => {
    expect(warehouseMoveRefusal(move({ qty: 2 }))).toMatch(/takes stock off/)
    expect(warehouseMoveRefusal(move({ reason: 'stock_in', qty: -5 }))).toMatch(/adds stock/)
    expect(warehouseMoveRefusal(move({ reason: 'correction', qty: 0 }))).toMatch(/more than 0/)
    expect(warehouseMoveRefusal(move({ reason: 'count', qty: -1 }))).toMatch(/0 or more/)
    expect(warehouseMoveRefusal(move({ qty: -1.5 }))).toMatch(/whole/)
    expect(warehouseMoveRefusal(move({ qty: '2' }))).toMatch(/whole/)
  })

  it('belongs to the warehouse, under its own id, for a product and a reason', () => {
    expect(warehouseMoveRefusal(move({}, { locationId: 'pavilion-5' }))).toMatch(/not to a store/)
    expect(warehouseMoveRefusal(move({ id: 'wm-2' }))).toMatch(/does not match/)
    expect(warehouseMoveRefusal(move({ skuId: '' }))).toMatch(/Choose the product/)
    expect(warehouseMoveRefusal(move({ reason: 'stolen' }))).toMatch(/Choose why/)
    expect(warehouseMoveRefusal(move({ entryId: '' }))).toMatch(/does not match/)
    expect(warehouseMoveRefusal(move({ note: 'x'.repeat(501) }))).toMatch(/shorter/)
  })

  it('stays as it was once recorded: a mistake is put right with a correction', () => {
    const was: Doc = { ...move(), updatedAt: '2026-12-16T03:00:01.000Z' }
    expect(warehouseMoveRefusal(move({ qty: -1 }), was)).toMatch(/stays as it was/)
    expect(warehouseMoveRefusal(move(), { ...was, deleted: true })).toMatch(/stays as it was/)
  })
})
