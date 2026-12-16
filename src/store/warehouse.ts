/**
 * The warehouse's figure for each product, and how it got there (16 December).
 *
 * A product's figure is its last count, less the store orders the warehouse has
 * sent since — at what was packed — plus or minus everything else it recorded
 * since. Until a product is counted it has no figure: what was recorded before
 * then is kept, but a count is what says what is on the shelf (KLIA T2 showed
 * what a figure with no count behind it is worth).
 */
import { orderableSkus, skuById, type Variant } from '../data/products'
import { effectiveQty } from '../lib/po-machine'
import type { CrmData, PurchaseOrder, WarehouseMove, WarehouseReason } from '../data/types'

export interface WarehouseRow {
  skuId: string
  label: string
  code: string
  variant: Variant
  /** Counted at the warehouse at least once. */
  counted: boolean
  onHand: number
  countedAt?: string
  countedBy?: string
  /** Since that count: what came in, and what went out — store orders included. */
  cameIn: number
  wentOut: number
}

export interface WarehouseEvent {
  at: string
  kind: 'counted' | 'recorded' | 'sent'
  /** The change, + or −; 0 for a count. */
  change: number
  /** For a count, what was on the shelf. */
  counted?: number
  reason?: WarehouseReason
  partnerId?: string
  note?: string
  by?: string
  /** For a store order sent: which, and where to. */
  poId?: string
  locationId?: string
  /** Part of today's figure: the latest count, or after it. */
  inFigure: boolean
}

/** When an order left the warehouse: marked on its way, or — where that was never marked — received. */
export const sentAt = (po: PurchaseOrder): string | undefined => {
  if (po.status !== 'in_transit' && po.status !== 'received') return undefined
  return (po.events.find((e) => e.status === 'in_transit') ?? po.events.find((e) => e.status === 'received'))?.at
}

const time = (iso: string) => Date.parse(iso)

/** Every product's latest count. */
const latestCounts = (moves: WarehouseMove[]): Map<string, WarehouseMove> => {
  const out = new Map<string, WarehouseMove>()
  for (const m of moves) {
    if (m.reason !== 'count') continue
    const was = out.get(m.skuId)
    if (!was || time(m.at) > time(was.at)) out.set(m.skuId, m)
  }
  return out
}

/** Every store order sent, with what each line took off. */
const ordersSent = (orders: PurchaseOrder[]) =>
  orders.flatMap((po) => {
    const at = sentAt(po)
    if (!at) return []
    return po.lines.map((l) => ({ po, at, skuId: l.skuId, qty: effectiveQty(l) }))
  })

export const selectWarehouseStock = (data: Pick<CrmData, 'warehouseMoves' | 'purchaseOrders'>): WarehouseRow[] => {
  const moves = data.warehouseMoves ?? []
  const counts = latestCounts(moves)
  const sent = ordersSent(data.purchaseOrders)

  // The range, then anything counted that has since been taken off it.
  const ids = orderableSkus.map((s) => s.id)
  for (const id of counts.keys()) if (!ids.includes(id)) ids.push(id)

  return ids.map((skuId) => {
    const sku = skuById(skuId)
    const count = counts.get(skuId)
    const base = { skuId, label: sku?.label ?? skuId, code: sku?.code ?? '', variant: sku?.variant ?? 'retail' }
    if (!count) return { ...base, counted: false, onHand: 0, cameIn: 0, wentOut: 0 }
    const from = time(count.at)
    let cameIn = 0
    let wentOut = 0
    for (const m of moves) {
      if (m.skuId !== skuId || m.reason === 'count' || !(time(m.at) > from)) continue
      if (m.qty > 0) cameIn += m.qty
      else wentOut -= m.qty
    }
    for (const s of sent) if (s.skuId === skuId && time(s.at) > from) wentOut += s.qty
    return {
      ...base,
      counted: true,
      onHand: count.qty + cameIn - wentOut,
      countedAt: count.at,
      countedBy: count.by,
      cameIn,
      wentOut,
    }
  })
}

/**
 * One product's history at the warehouse, newest first: its counts, what was
 * recorded, and the store orders sent since it was first counted.
 */
export const selectWarehouseHistory = (
  data: Pick<CrmData, 'warehouseMoves' | 'purchaseOrders'>,
  skuId: string,
): WarehouseEvent[] => {
  const moves = (data.warehouseMoves ?? []).filter((m) => m.skuId === skuId)
  const counts = moves.filter((m) => m.reason === 'count')
  const latest = latestCounts(moves).get(skuId)
  const first = counts.reduce<number | undefined>((a, m) => (a === undefined || time(m.at) < a ? time(m.at) : a), undefined)
  /** After the latest count, so part of today's figure. */
  const after = (at: string) => latest !== undefined && time(at) > time(latest.at)

  const out: WarehouseEvent[] = moves.map((m) =>
    m.reason === 'count'
      ? { at: m.at, kind: 'counted', change: 0, counted: m.qty, by: m.by, note: m.note, inFigure: m === latest }
      : {
          at: m.at,
          kind: 'recorded',
          change: m.qty,
          reason: m.reason,
          partnerId: m.partnerId,
          note: m.note,
          by: m.by,
          inFigure: after(m.at),
        },
  )
  if (first !== undefined) {
    for (const s of ordersSent(data.purchaseOrders)) {
      if (s.skuId !== skuId || time(s.at) <= first) continue
      const by = s.po.events.find((e) => e.at === s.at)?.actor
      out.push({
        at: s.at,
        kind: 'sent',
        change: -s.qty,
        poId: s.po.id,
        locationId: s.po.locationId,
        by,
        inFigure: after(s.at),
      })
    }
  }
  return out.sort((a, b) => time(b.at) - time(a.at))
}
