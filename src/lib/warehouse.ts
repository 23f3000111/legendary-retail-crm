/**
 * The warehouse's own stock (16 December: "warehouse should also have feature
 * to manually edit the products … because online sales data is not connected
 * to this CRM … addition and minus both").
 *
 * The figure for a product is its last count, less what the warehouse has sent
 * the stores since — which comes off by itself, the order being in the CRM —
 * plus or minus everything else it recorded since: e-commerce sales, dealer and
 * consignment deliveries, stock in, returns, damage, samples and corrections.
 * Nothing recorded is changed or deleted; a mistake is put right with a
 * correction, so the history always adds up to the figure.
 *
 * `warehouseMoveRefusal` is the local backend's twin of
 * `_warehouse_move_refusal` in `0001_init.sql`; keep the two in step.
 */
import { locationById } from '../data/locations'
import type { Role } from '../data/people'
import type { WarehouseReason } from '../data/types'
import type { Doc, PutDoc } from '../api/backend'

/** Who records the warehouse's stock: the warehouse team, Kelly and Davy. Mirrored on the server. */
export const WAREHOUSE_KEEPERS: Role[] = ['warehouse', 'md', 'ops']

/** Everything but a count, in the order the form offers them, and which way each moves the figure. */
export const WAREHOUSE_REASONS: {
  reason: Exclude<WarehouseReason, 'count'>
  label: string
  /** +1 adds, −1 takes off, 0 is the person's to say. */
  sign: 1 | -1 | 0
  hint: string
}[] = [
  { reason: 'ecommerce', label: 'E-commerce sale', sign: -1, hint: 'Sold online — the website, Shopee, Lazada or TikTok. The order number goes in the note.' },
  { reason: 'dealer', label: 'Sent to a dealer', sign: -1, hint: 'Stock that went to one of the dealers.' },
  { reason: 'consignment', label: 'Sent to a consignment partner', sign: -1, hint: 'Stock that went to one of the consignment partners.' },
  { reason: 'stock_in', label: 'Stock in', sign: 1, hint: 'New stock that arrived at the warehouse.' },
  { reason: 'returned', label: 'Returned', sign: 1, hint: 'Stock that came back to the warehouse.' },
  { reason: 'damaged', label: 'Damaged', sign: -1, hint: 'Broken, leaking or spoilt, and taken off.' },
  { reason: 'sample', label: 'Sample or gift', sign: -1, hint: 'Given away.' },
  { reason: 'correction', label: 'Correction', sign: 0, hint: 'Puts a figure right — adds, or takes off.' },
]

export const WAREHOUSE_REASON_LABEL: Record<WarehouseReason, string> = {
  count: 'Counted',
  ...Object.fromEntries(WAREHOUSE_REASONS.map((r) => [r.reason, r.label])),
} as Record<WarehouseReason, string>

export const signOf = (reason: WarehouseReason): 1 | -1 | 0 =>
  WAREHOUSE_REASONS.find((r) => r.reason === reason)?.sign ?? 0

/** A note is for an order number or a few words, not a letter. */
export const NOTE_MAX = 500

/**
 * Whether the server takes one line the warehouse recorded, however it was
 * sent: new, never a rewrite; the warehouse's, not a store's; a product, a
 * reason, and a whole number of units that moves the way the reason says; a
 * named partner for a dealer or consignment delivery, and for nothing else.
 */
export const warehouseMoveRefusal = (d: PutDoc, was?: Doc): string | null => {
  if (was) return 'What the warehouse recorded stays as it was. Put a mistake right with a correction.'
  if (d.locationId) return 'Warehouse stock belongs to the warehouse, not to a store.'
  const doc = (d.doc ?? {}) as Record<string, unknown>
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(d.id) || doc.id !== d.id) {
    return 'That line does not match its record.'
  }
  if (typeof doc.entryId !== 'string' || doc.entryId.trim() === '') return 'That line does not match its record.'
  if (typeof doc.skuId !== 'string' || doc.skuId.trim() === '') return 'Choose the product.'
  const reason = doc.reason as WarehouseReason
  if (reason !== 'count' && !WAREHOUSE_REASONS.some((r) => r.reason === reason)) return 'Choose why the stock moved.'
  const qty = doc.qty
  if (typeof qty !== 'number' || !Number.isInteger(qty)) return 'A quantity is a whole number of units.'
  if (reason === 'count') {
    if (qty < 0) return 'A count is 0 or more.'
  } else {
    const sign = signOf(reason)
    if (qty === 0) return 'Type a quantity of more than 0.'
    if (sign === -1 && qty > 0) return `${WAREHOUSE_REASON_LABEL[reason]} takes stock off.`
    if (sign === 1 && qty < 0) return `${WAREHOUSE_REASON_LABEL[reason]} adds stock.`
  }
  const partner = typeof doc.partnerId === 'string' ? locationById(doc.partnerId) : undefined
  if (reason === 'dealer' && partner?.channel !== 'dealer') return 'Say which dealer it went to.'
  if (reason === 'consignment' && partner?.channel !== 'consignment') return 'Say which consignment partner it went to.'
  if (reason !== 'dealer' && reason !== 'consignment' && doc.partnerId !== undefined) {
    return 'A partner goes with only a dealer or consignment delivery.'
  }
  if (doc.note !== undefined && (typeof doc.note !== 'string' || doc.note.length > NOTE_MAX)) {
    return `Keep the note shorter than ${NOTE_MAX} characters.`
  }
  return null
}
