import { beforeEach, describe, expect, it } from 'vitest'
import { useData } from './useData'
import { settle, signInAs, startFixture, written } from './testing'
import { selectWarehouseStock } from './warehouse'
import type { LocalBackend } from '../api/local'
import type { PutDoc } from '../api/backend'
import type { WarehouseMove } from '../data/types'

/**
 * 16 December: "can warehouse can manually edit the products in warehouse if
 * any sales happen in e-commerce … addition and minus both for the product,
 * like fully editable". The warehouse counts once, then records what goes in
 * and out; store orders come off by themselves.
 */

const onHand = (skuId: string) => selectWarehouseStock(useData.getState()).find((r) => r.skuId === skuId)!
const moves = () => useData.getState().warehouseMoves ?? []

describe('the warehouse recording its own stock', () => {
  let lb: LocalBackend
  beforeEach(() => {
    lb = startFixture('an')
  })

  it('counts products, and the figure starts there', async () => {
    const result = useData.getState().countWarehouse({
      counts: [
        { skuId: 'orchid-retail', counted: 120 },
        { skuId: 'violet-retail', counted: 0 },
      ],
    })
    expect(result.ok, result.error).toBe(true)
    expect(onHand('orchid-retail')).toMatchObject({ counted: true, onHand: 120, countedBy: 'Xi An' })
    expect(onHand('violet-retail')).toMatchObject({ counted: true, onHand: 0 })
    expect(onHand('man-retail').counted).toBe(false)
    expect(written()[0]).toMatchObject({ action: 'warehouse.counted', summary: 'Counted 2 products at the warehouse — 120 units' })
    await settle()
    expect(lb.allDocs().filter((d) => d.kind === 'warehouse_move')).toHaveLength(2)
  })

  it('takes an e-commerce sale of several products off in one entry, with its note', () => {
    useData.getState().countWarehouse({ counts: [{ skuId: 'orchid-retail', counted: 120 }, { skuId: 'violet-retail', counted: 40 }] })
    const result = useData.getState().recordWarehouse({
      reason: 'ecommerce',
      lines: [
        { skuId: 'orchid-retail', qty: 2 },
        { skuId: 'violet-retail', qty: 1 },
      ],
      note: 'Shopee 2412-0099',
    })
    expect(result.ok, result.error).toBe(true)
    expect(onHand('orchid-retail').onHand).toBe(118)
    expect(onHand('violet-retail').onHand).toBe(39)
    const sale = moves().filter((m) => m.reason === 'ecommerce')
    expect(sale.map((m) => m.qty).sort((a, b) => a - b)).toEqual([-2, -1])
    expect(new Set(sale.map((m) => m.entryId)).size).toBe(1)
    expect(sale[0].note).toBe('Shopee 2412-0099')
    expect(written()[0]).toMatchObject({ action: 'warehouse.recorded', summary: 'E-commerce sale — 3 units of 2 products' })
  })

  it('adds stock in, takes a correction either way, and names where a delivery went', () => {
    useData.getState().countWarehouse({ counts: [{ skuId: 'orchid-retail', counted: 100 }] })
    const record = useData.getState().recordWarehouse
    expect(record({ reason: 'stock_in', lines: [{ skuId: 'orchid-retail', qty: 240 }] }).ok).toBe(true)
    expect(record({ reason: 'correction', direction: -1, lines: [{ skuId: 'orchid-retail', qty: 5 }] }).ok).toBe(true)
    expect(record({ reason: 'correction', direction: 1, lines: [{ skuId: 'orchid-retail', qty: 2 }] }).ok).toBe(true)
    expect(record({ reason: 'dealer', partnerId: 'dlr-zapin', lines: [{ skuId: 'orchid-retail', qty: 12 }] }).ok).toBe(true)
    expect(onHand('orchid-retail').onHand).toBe(100 + 240 - 5 + 2 - 12)
    expect(moves().find((m) => m.reason === 'dealer')?.partnerId).toBe('dlr-zapin')
    expect(written()[0].summary).toContain('Sent to a dealer')
  })

  it('refuses what makes no sense', () => {
    const record = useData.getState().recordWarehouse
    expect(record({ reason: 'ecommerce', lines: [] }).error).toMatch(/at least one product/)
    expect(record({ reason: 'ecommerce', lines: [{ skuId: 'orchid-retail', qty: 0 }] }).error).toMatch(/more than 0/)
    expect(record({ reason: 'ecommerce', lines: [{ skuId: 'orchid-retail', qty: 1.5 }] }).error).toMatch(/whole/)
    expect(
      record({ reason: 'ecommerce', lines: [{ skuId: 'orchid-retail', qty: 1 }, { skuId: 'orchid-retail', qty: 2 }] }).error,
    ).toMatch(/twice/)
    expect(record({ reason: 'dealer', lines: [{ skuId: 'orchid-retail', qty: 1 }] }).error).toMatch(/which dealer/)
    expect(record({ reason: 'consignment', partnerId: 'dlr-zapin', lines: [{ skuId: 'orchid-retail', qty: 1 }] }).error).toMatch(
      /which consignment/,
    )
    expect(record({ reason: 'correction', lines: [{ skuId: 'orchid-retail', qty: 1 }] }).error).toMatch(/adds to the figure or takes/)
    expect(useData.getState().countWarehouse({ counts: [{ skuId: 'orchid-retail', counted: -1 }] }).error).toMatch(/0 or more/)
    expect(moves()).toHaveLength(0)
  })

  it('is the warehouse’s, Kelly’s and Davy’s to record — not a promoter’s, Finance’s or Chloe’s', () => {
    for (const who of ['kelly', 'davy']) {
      signInAs(lb, who)
      expect(useData.getState().recordWarehouse({ reason: 'stock_in', lines: [{ skuId: 'orchid-retail', qty: 1 }] }).ok, who).toBe(true)
    }
    for (const [who, at] of [['teokoknian', 'klia-t2'], ['siew-fang'], ['chloe'], ['vins']] as const) {
      signInAs(lb, who, at)
      expect(useData.getState().recordWarehouse({ reason: 'stock_in', lines: [{ skuId: 'orchid-retail', qty: 1 }] }).ok, who).toBe(false)
      const token = lb.openSessionForTests(who, at)
      const direct = lb.putSync(token, [line({ id: `wm-${who}` })])
      expect(direct.ok, who).toBe(false)
    }
  })
})

const line = (doc: Partial<WarehouseMove> = {}): PutDoc => {
  const id = doc.id ?? 'wm-direct'
  return {
    kind: 'warehouse_move',
    id,
    day: '2026-12-16',
    doc: { id, entryId: 'we-direct', skuId: 'orchid-retail', reason: 'stock_in', qty: 10, by: 'Lim Davy', at: '2020-01-01T00:00:00.000Z', ...doc },
  }
}

describe('what the warehouse recorded, on the server', () => {
  let lb: LocalBackend
  beforeEach(() => {
    lb = startFixture('an')
  })

  it('is signed and timed by the server, whatever was sent', () => {
    const token = lb.openSessionForTests('an')
    expect(lb.putSync(token, [line()]).ok).toBe(true)
    const kept = lb.allDocs().find((d) => d.kind === 'warehouse_move')?.doc as WarehouseMove
    expect(kept.by).toBe('Xi An')
    expect(kept.at > '2026-01-01').toBe(true)
  })

  it('is never changed or deleted: a mistake is put right with a correction', () => {
    const token = lb.openSessionForTests('an')
    expect(lb.putSync(token, [line()]).ok).toBe(true)
    expect(lb.putSync(token, [line({ qty: 1 })]).error).toMatch(/stays as it was/)
    expect(lb.removeSync(token, 'warehouse_move', ['wm-direct']).error).toMatch(/stays on record/)
    expect(lb.putSync(token, [line({ id: 'wm-fix', reason: 'correction', qty: -9 })]).ok).toBe(true)
  })

  it('is checked line by line, as the app checks it', () => {
    const token = lb.openSessionForTests('an')
    expect(lb.putSync(token, [line({ reason: 'ecommerce', qty: 2 })]).error).toMatch(/takes stock off/)
    expect(lb.putSync(token, [{ ...line(), locationId: 'pavilion-5' }]).ok).toBe(false)
  })

  it('reaches head office and the warehouse, and neither the stores nor Dealer & Consignment Sales', () => {
    expect(lb.putSync(lb.openSessionForTests('an'), [line()]).ok).toBe(true)
    const sent = (who: string, at?: string) => lb.loadSync(lb.openSessionForTests(who, at)).docs.some((d) => d.kind === 'warehouse_move')
    expect(sent('an')).toBe(true)
    expect(sent('kelly')).toBe(true)
    expect(sent('vins')).toBe(true)
    expect(sent('teokoknian', 'klia-t2')).toBe(false)
  })
})
