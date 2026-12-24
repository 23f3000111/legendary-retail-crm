/**
 * The purchase-order lifecycle, in one place.
 *
 * The shop asks, head office approves, the warehouse sends, the shop confirms
 * arrival. Kelly approves every order (Q46); when she is away Davy carries the
 * same authority.
 *
 * Finance is **beside** the chain, not a link in it. The client's third
 * revision: "after approved by Kelly, let Finance and Warehouse receive the PO
 * at the same time — don't wait for Finance to clear before passing it down
 * to Warehouse." So an approved order goes straight to the warehouse queue,
 * and Finance records its clearance on the same order whenever it gets to it
 * (`clearAccounts`), before or after packing. `accounts_cleared` survives as a
 * status value only so older events still read; nothing moves into it now.
 *
 * Screens never assign `status` directly — they ask for a transition and this
 * module decides whether it is legal and who may make it.
 */
import type { PoEvent, PoStatus, PurchaseOrder } from '../data/types'
import type { Role } from '../data/people'
import { sameContent } from './editing'

interface Transition {
  to: PoStatus
  /** Roles permitted to make this move. */
  by: Role[]
  /** Button copy, in the actor's own language. */
  label: string
  /** Rejections must say why. */
  requiresNote?: boolean
}

export const TRANSITIONS: Record<PoStatus, Transition[]> = {
  draft: [{ to: 'submitted', by: ['promoter'], label: 'Send to HQ' }],
  submitted: [
    { to: 'approved', by: ['ops', 'md'], label: 'Approve order' },
    { to: 'rejected', by: ['ops', 'md'], label: 'Reject', requiresNote: true },
  ],
  approved: [{ to: 'packed', by: ['warehouse'], label: 'Mark packed' }],
  // Legacy only — see the note above.
  accounts_cleared: [{ to: 'packed', by: ['warehouse'], label: 'Mark packed' }],
  packed: [{ to: 'in_transit', by: ['warehouse'], label: 'Dispatch' }],
  in_transit: [{ to: 'received', by: ['promoter', 'ops'], label: 'Confirm received' }],
  received: [],
  rejected: [],
}

/** Display order for the timeline. `rejected` sits outside the chain, and so does Finance. */
export const STATUS_CHAIN: PoStatus[] = [
  'draft',
  'submitted',
  'approved',
  'packed',
  'in_transit',
  'received',
]

/** Once Kelly has approved, Finance may record its clearance at any point. */
export const canClearAccounts = (po: PurchaseOrder, role: Role): boolean =>
  role === 'finance' &&
  !po.financeClearedAt &&
  ['approved', 'accounts_cleared', 'packed', 'in_transit', 'received'].includes(po.status)

/** Approved and not yet cleared — Finance's queue. */
export const awaitingFinance = (po: PurchaseOrder): boolean =>
  !po.financeClearedAt &&
  ['approved', 'accounts_cleared', 'packed', 'in_transit', 'received'].includes(po.status)

export const STATUS_LABEL: Record<PoStatus, string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  accounts_cleared: 'Cleared by Finance',
  packed: 'Packed',
  in_transit: 'On its way',
  received: 'Received at store',
}

/** Who is holding the order right now — drives the "waiting on" chip. */
export const STATUS_OWNER: Record<PoStatus, string> = {
  draft: 'Store',
  submitted: 'Kelly Tew',
  approved: 'Warehouse',
  rejected: '—',
  accounts_cleared: 'Warehouse',
  packed: 'Warehouse',
  in_transit: 'Store',
  received: '—',
}

export type StatusTone = 'neutral' | 'active' | 'good' | 'warn' | 'critical'

export const STATUS_TONE: Record<PoStatus, StatusTone> = {
  draft: 'neutral',
  submitted: 'warn',
  approved: 'active',
  rejected: 'critical',
  accounts_cleared: 'active',
  packed: 'active',
  in_transit: 'active',
  received: 'good',
}

export const canTransition = (from: PoStatus, to: PoStatus, role: Role): boolean =>
  TRANSITIONS[from].some((t) => t.to === to && t.by.includes(role))

/**
 * Whether an order can ever wait on this role: a move in the chain, or
 * Finance's clearance. Nothing ever waits on Chloe, the founder or IT.
 */
export const actsOnOrders = (role: Role): boolean =>
  role === 'finance' || Object.values(TRANSITIONS).some((moves) => moves.some((t) => t.by.includes(role)))

/** What a store is told when it changes an order that has moved on. */
export const ORDER_APPROVED =
  'Kelly has approved this order, so it can no longer be changed. Ask for anything else on a new one.'

/**
 * Whether an order may be written as `after`, over `before`. The local
 * backend's twin of `_po_refusal` in `0001_init.sql`; keep the two in step.
 *
 * The app only ever moves an order along the chain above. The server holds
 * every write to the same chain, so an order cannot be approved by its own
 * store, or turned back into a draft and deleted, by any other route. A new
 * order starts as a draft or is sent straight away; a write that keeps the
 * status — a change while it waits, Finance's clearance — goes through; and
 * a store sends an order again after Kelly has turned it down.
 *
 * Its items are the store's to change only until Kelly approves them, or after
 * she has turned them down (24 December). From then on the warehouse works
 * from them, and the store receives them as they were sent.
 */
export const poWriteRefusal = (
  role: Role,
  before: Pick<PurchaseOrder, 'status' | 'lines'> | undefined,
  after: Pick<PurchaseOrder, 'status' | 'lines'>,
): string | null => {
  if (!before) {
    return after.status === 'draft' || after.status === 'submitted'
      ? null
      : 'A new order starts as a draft, or is sent to Kelly.'
  }
  if (
    role === 'promoter' &&
    !['draft', 'submitted', 'rejected'].includes(before.status) &&
    !sameContent(before.lines, after.lines)
  ) {
    return ORDER_APPROVED
  }
  if (after.status === before.status) return null
  if (canTransition(before.status, after.status, role)) return null
  if (before.status === 'rejected' && after.status === 'submitted' && role === 'promoter') return null
  return `That order cannot move from ${STATUS_LABEL[before.status] ?? before.status} to ${
    STATUS_LABEL[after.status] ?? after.status
  }.`
}

/** What an order asks for of each product, over all its lines; endless where a quantity is no quantity. */
const askedOf = (lines: PurchaseOrder['lines']): Map<string, number> => {
  const out = new Map<string, number>()
  for (const { skuId, qtyRequested: q } of lines) {
    out.set(skuId, (out.get(skuId) ?? 0) + (typeof q === 'number' && q >= 0 ? q : Infinity))
  }
  return out
}

/**
 * Whether a store may send this order, given what head office has locked
 * (24 December: "to prevent promoters from placing orders for those sku").
 * `lockedName` gives a locked line's name, and nothing for any other. The
 * twin of `_locked_order_refusal` in `0001_init.sql`; keep the two in step.
 *
 * Only what a store sends is held to it: a draft may keep a locked line until
 * it is sent, and Kelly and Davy decide for themselves. A product already
 * waiting with Kelly when it was locked may stay or go down, never up. It is
 * counted over all its lines, and a quantity that is not a number counts as
 * more: the app sends neither, a request made by hand could. Once she has
 * approved it, `poWriteRefusal` keeps every item as it is.
 */
export const lockedOrderRefusal = (
  role: Role,
  before: Pick<PurchaseOrder, 'status' | 'lines'> | undefined,
  after: Pick<PurchaseOrder, 'status' | 'lines'>,
  lockedName: (skuId: string) => string | undefined,
): string | null => {
  if (role !== 'promoter' || after.status !== 'submitted') return null
  // Sent for the first time, or again after a refusal, it is a new ask.
  const had = askedOf(before?.status === 'submitted' ? before.lines : [])
  const names = [...askedOf(after.lines)]
    .filter(([skuId, qty]) => !(qty <= (had.get(skuId) ?? -1)))
    .flatMap(([skuId]) => lockedName(skuId) ?? [])
  if (names.length === 0) return null
  const one = names.length === 1
  return `${names.join(', ')} ${one ? 'is' : 'are'} locked by head office: there is no stock to send. Take ${one ? 'it' : 'them'} off the order.`
}

/** The moves this role may make on this order, for rendering action buttons. */
export const availableTransitions = (po: PurchaseOrder, role: Role): Transition[] =>
  TRANSITIONS[po.status].filter((t) => t.by.includes(role))

/** On its way: sent, and not yet received or turned down. A draft has not been sent. */
/**
 * A note from whoever approves orders — Kelly, or Davy (16 November): shown
 * in green, the instruction the warehouse follows. Nobody's note is ever
 * changed by anybody else; this only says whose it is.
 */
export const isApproverNote = (e: PoEvent): boolean => Boolean(e.note?.trim()) && (e.role === 'ops' || e.role === 'md')

/**
 * Who turned an order down, when and why (22 November: "in the rejected in
 * order page there should be a mention of who has rejected the order
 * request"). The latest refusal, while the order stands rejected: one sent
 * again after a refusal is no longer rejected, and says nothing.
 */
export const rejectionOf = (
  po: Pick<PurchaseOrder, 'status' | 'events'>,
): { by: string; role: Role; at: string; note?: string } | null => {
  if (po.status !== 'rejected') return null
  const e = [...po.events].reverse().find((x) => x.status === 'rejected')
  if (!e) return null
  return { by: e.actor, role: e.role, at: e.at, ...(e.note?.trim() ? { note: e.note.trim() } : {}) }
}

export const isOpen = (po: Pick<PurchaseOrder, 'status'>): boolean =>
  po.status !== 'received' && po.status !== 'rejected' && po.status !== 'draft'

/**
 * Whether an order shows on someone's lists. A draft is the store's own until
 * it is sent (client, 20 October): head office sees an order once it reaches
 * Kelly.
 */
export const seenBy = (po: Pick<PurchaseOrder, 'status'>, role: Role): boolean =>
  po.status !== 'draft' || role === 'promoter'

/** How far along the chain, 0–1, for progress rails. Rejected orders stop dead. */
export const chainProgress = (status: PoStatus): number => {
  if (status === 'rejected') return 0
  const i = STATUS_CHAIN.indexOf(status)
  return i < 0 ? 0 : i / (STATUS_CHAIN.length - 1)
}

/** Units the store will actually receive: shipped, then approved, else requested. */
export const effectiveQty = (line: {
  qtyRequested: number
  qtyApproved: number | null
  qtyShipped: number | null
}): number => line.qtyShipped ?? line.qtyApproved ?? line.qtyRequested

/**
 * A trimmed line. There are no back-orders — a short delivery means the store
 * raises a fresh request (Q52) — so this is shown as information, not as a
 * remainder still owed.
 */
export const isPartial = (po: PurchaseOrder): boolean =>
  po.lines.some((l) => l.qtyApproved !== null && l.qtyApproved < l.qtyRequested)
