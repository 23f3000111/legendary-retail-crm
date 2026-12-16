import type { Person, Role } from './people'
import type { Channel } from './locations'
import type { Promotion } from './promotions'
import type { AuditEntry } from '../lib/audit'
import type { MalaysiaSegment } from './countries'
import type { PriceTier } from './products'

/** `YYYY-MM-DD`. For monthly consignment periods this is the 1st of the month. */
export type DateStr = string

// ── What sold ──────────────────────────────────────────────────────────────

/**
 * One line of a period's sales.
 *
 * Main stores record the buyer's nationality against each line, because the
 * client needs to know exactly which country bought which perfume (Q29).
 * Dealers and consignment leave it undefined — they never capture it.
 */
export interface SaleLine {
  /** Unique across the whole system. Absent only on lines from before the shared backend. */
  id?: string
  /**
   * One customer's basket. Every line rung up together carries the same id, so
   * "customers served" is a count of baskets, not of bottles, and a whole sale
   * can be taken back in one go.
   */
  saleId?: string
  /** The trading day it was rung up on, Malaysian time. */
  day?: DateStr
  locationId?: string
  /** When, and by whom — the promoter's id and name at the time. */
  at?: string
  by?: string
  byName?: string
  skuId: string
  qty: number
  countryCode?: string
  /**
   * Which price was charged for this line.
   *
   * Left undefined where nobody chose one — the dealer and consignment
   * channels, which report a figure rather than ringing up a sale. Those fall
   * back to the location's own basis.
   */
  priceTier?: PriceTier
  /**
   * What one unit actually went for. Set on every line rung up at a counter,
   * and the only source of a price for an "other" line, where the promoter
   * typed the figure.
   */
  unitPriceMYR?: number
  /**
   * Malaysian customers only, and never guessed.
   *
   * The client wants the home market broken down further than a headcount —
   * Malaysia is where they sell most, so the mix inside it is worth more than
   * the count. Set only when `countryCode` is 'MY'.
   */
  segment?: MalaysiaSegment
  /** The last change after it was rung up, by name, so the log on screen says so. */
  editedAt?: string
  editedBy?: string
}

/** Tonight's physical count. Every product, every night (Q20). */
export interface StockCount {
  skuId: string
  /** What was on the shelf at the last close. */
  opening: number
  /** What the promoter physically counted. */
  counted: number
}

export type WriteOffReason = 'tester' | 'damaged' | 'sample'

/** Recorded by the store, but only Kelly or Davy may approve it (Q25, Q43). */
export interface WriteOff {
  skuId: string
  qty: number
  reason: WriteOffReason
  note?: string
  approvedBy?: string
  approvedAt?: string
}

/** Cash, e-wallet and card — the only split the client wants (Q21). */
export interface Tender {
  cash: number
  ewallet: number
  card: number
}

/**
 * The parts of a closing a person can get wrong and put right: what sold, how
 * it was paid, and what was on the shelf.
 */
export interface ClosingFigures {
  revenueMYR: number
  tender?: Tender
  lines: SaleLine[]
  stockCount: StockCount[]
}

/**
 * A correction filed within three days of the original, held until Kelly
 * approves it (Q19).
 *
 * The store fills in the whole closing again, starting from what is on record,
 * and `proposed` is the result — so Kelly sees exactly what would change and
 * approving it changes exactly that. Nothing on the closing moves until she
 * does. Corrections asked for before 29 September changed the revenue figure
 * alone and carry no `proposed`; those still resolve the old way.
 */
export interface Correction {
  requestedBy: string
  requestedAt: string
  reason: string
  previousRevenueMYR: number
  proposed?: ClosingFigures
  /** What would change, in words, as the store saw it when they sent it. */
  changes?: string[]
  approvedBy?: string
  approvedAt?: string
  /** Why it was turned down, where Kelly said. */
  note?: string
  status: 'pending' | 'approved' | 'rejected'
}

export interface Closing {
  id: string
  locationId: string
  channel: Channel
  /** The trading day, or the first of the month for consignment. */
  period: DateStr
  periodType: 'day' | 'month'
  /** Legendary's revenue, excluding SST (Q24). */
  revenueMYR: number
  /** Daily channels only. Consignment reports a monthly figure with no split. */
  tender?: Tender
  lines: SaleLine[]
  /** Staff purchases and staff discounts, kept apart from normal trade (Q23). */
  staffSales: { qty: number; revenueMYR: number }
  /** Main stores and dealers count stock; consignment does not. */
  stockCount: StockCount[]
  writeOffs: WriteOff[]
  submittedBy: string
  submittedAt: string
  /**
   * The last change made to it after filing, kept apart from who filed it so
   * both names show. Every change is in the activity log with what it was.
   */
  editedBy?: string
  editedAt?: string
  correction?: Correction
}

// ── Purchase orders ────────────────────────────────────────────────────────
//
// Kelly approves every order (Q46). There are no supplier orders (Q49) and no
// back-orders — a short delivery means the shop asks again (Q52). The printed
// order form comes out of SQL Accounting, not from here (Q51).

export const PO_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'accounts_cleared',
  'packed',
  'in_transit',
  'received',
] as const

export type PoStatus = (typeof PO_STATUSES)[number]

export interface PoLine {
  skuId: string
  qtyRequested: number
  /** Set on approval; may be trimmed. */
  qtyApproved: number | null
  /** Set by the warehouse at pack time. */
  qtyShipped: number | null
}

export interface PoEvent {
  status: PoStatus
  actor: string
  role: Role
  at: string
  note?: string
}

export interface PurchaseOrder {
  id: string
  locationId: string
  createdBy: string
  createdAt: string
  priority: 'standard' | 'urgent'
  notes: string
  status: PoStatus
  lines: PoLine[]
  events: PoEvent[]
  /**
   * Finance's acknowledgement, alongside the chain rather than a link in it.
   * After Kelly approves, Finance and the warehouse both receive the order at
   * once; the warehouse does not wait for this (client's third revision).
   */
  financeClearedBy?: string
  financeClearedAt?: string
  /** The last change to its lines or note while it waited for Kelly. */
  editedBy?: string
  editedAt?: string
}

// ── Alerts ─────────────────────────────────────────────────────────────────

export type AlertType =
  | 'missed_closing'
  | 'low_stock'
  | 'correction_pending'
  | 'po_waiting'
  | 'target_risk'

export interface Alert {
  id: string
  type: AlertType
  severity: 'warn' | 'serious' | 'critical'
  locationId: string
  skuId?: string
  poId?: string
  message: string
  at: string
  read: boolean
}

// ── Targets ────────────────────────────────────────────────────────────────

/** Set by Davy (Q68). History of changes is out of scope for now (Q69). */
export interface Target {
  locationId: string
  month: string
  amountMYR: number
}

// ── Dealers and consignment ────────────────────────────────────────────────

/**
 * What a dealer or consignment partner sold in a month, as one figure keyed
 * in at head office (client's fifth revision, October).
 *
 * Partners have no logins and do not close days; they report to Legendary,
 * and Kelly or Finance types the month's total in. It is a typed total — it
 * carries no products and no countries — so it counts in revenue wherever no
 * product or country filter narrows the view, and nowhere else.
 */
export interface PartnerSales {
  locationId: string
  /** `YYYY-MM`. */
  month: string
  revenueMYR: number
  enteredBy: string
  enteredAt: string
}

// ── The warehouse ──────────────────────────────────────────────────────────

/**
 * Why the warehouse's figure for a product moved, as the warehouse recorded it
 * (16 December: "online sales data is not connected to this CRM … addition and
 * minus both"). A count sets the figure; everything else moves it.
 */
export type WarehouseReason =
  | 'count'
  | 'stock_in'
  | 'returned'
  | 'ecommerce'
  | 'dealer'
  | 'consignment'
  | 'damaged'
  | 'sample'
  | 'correction'

/**
 * One product's line in something the warehouse recorded. Never changed or
 * deleted once recorded: a mistake is put right with a correction, so the
 * history always adds up to the figure.
 */
export interface WarehouseMove {
  id: string
  /** Lines recorded together share one. */
  entryId: string
  skuId: string
  reason: WarehouseReason
  /** For a count, what is on the shelf; otherwise the change, + or −. */
  qty: number
  /** The dealer or consignment partner a delivery went to. */
  partnerId?: string
  /** The e-commerce order number, or anything else worth knowing. */
  note?: string
  /** Who recorded it, and when: the server's to say, not the browser's. */
  by: string
  at: string
}

// ── Store shape ────────────────────────────────────────────────────────────

export interface CrmData {
  /** The trading day, Malaysian time. Fixed in the test fixtures, live in the app. */
  today: DateStr
  closings: Closing[]
  purchaseOrders: PurchaseOrder[]
  alerts: Alert[]
  targets: Target[]
  /** Campaigns Davy planned and Chloe recorded (Q59). */
  promotions: Promotion[]
  /** Every action anyone has taken, newest first. */
  audit: AuditEntry[]
  /**
   * Sales entered at the counter through the day, before the close is filed.
   * Main-store promoters record each sale as it happens — product, quantity and
   * the customer's country — so the 11pm close is a confirmation rather than an
   * hour of recall.
   */
  liveLines: Record<string, SaleLine[]>
  /** Everyone who can sign in. Managed from the Logins screen. */
  users: Person[]
  /** Dealers' and consignment partners' monthly figures, keyed in at head office. */
  partnerSales: PartnerSales[]
  /**
   * Sales on earlier days nobody closed, by store and day. The store keeps them;
   * the shelf worked out from the record takes them off (28 November).
   */
  unfiledLines?: Record<string, Record<DateStr, SaleLine[]>>
  /** What the warehouse counted, and every change it recorded since (16 December). */
  warehouseMoves?: WarehouseMove[]
}
