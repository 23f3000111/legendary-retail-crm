/**
 * The single source of truth. Everything the system knows lives here, and every
 * figure on screen is derived from it by a pure selector — so two screens can
 * never disagree about a number.
 *
 * **Where it comes from.** The server (`api/`) holds everything as documents —
 * sale lines, closings, orders, targets, promotions, lines of the activity
 * log. This store keeps a copy of the ones this person may see and rebuilds
 * the working set from them. Every action changes the copy at once, so the
 * screen never waits, and sends the same document to the server; if the
 * server refuses, the copy is reloaded so nothing false is left on screen.
 *
 * **How it stays current.** Another device's write arrives as a signal; this
 * store then asks for everything since it last looked. It also asks on a timer
 * and whenever the tab comes back to the front, so a promoter's RM 188 shows
 * on her colleague's phone within seconds either way.
 */
import { create } from 'zustand'
import { backend, localBackend } from '../api'
import { docKey, type Doc, type DocKind, type PutDoc, type Result, type Snapshot } from '../api/backend'
import { canClearAccounts, canTransition, lockedOrderRefusal } from '../lib/po-machine'
import { can, seedPeople, ROLE_LABEL, type Person, type Role } from '../data/people'
import { formatDate, monthKey, monthLabel, todayInMalaysia } from '../lib/dates'
import {
  applyCatalogue,
  collectionRecord,
  collections,
  entryOf,
  MAX_COLLECTION_NAME,
  newCodeFor,
  products,
  skuById,
  skuLabel,
  skus,
  TIER_LABEL,
  type CatalogueEntry,
  type CollectionId,
  type MadeCollection,
  type ProductOrder,
  type Variant,
} from '../data/products'
import { catalogueRefusal, movedLines, PRODUCT_ORDER_ID, productOrderRefusal } from '../lib/catalogue'
import { countryName, MALAYSIA_SEGMENT_LABEL, type MalaysiaSegment } from '../data/countries'
import { basisOf, locationById, locationName } from '../data/locations'
import { num, rm } from '../lib/format'
import { getSession, getSessionToken } from '../lib/session'
import { auditId, getAuditActor, newestFirst, type AuditEntry, type AuditKind } from '../lib/audit'
import { newId } from '../lib/ids'
import {
  CORRECTION_WINDOW_DAYS,
  closingEditMode,
  orderEditMode,
  saleEditable,
  sameContent,
} from '../lib/editing'
import {
  clock,
  describeClosingChanges,
  describeLineChanges,
  describeOrderChanges,
  figuresOf,
  withSale,
} from '../lib/changes'
import { deriveAlerts } from './selectors'
import { selectWarehouseStock } from './warehouse'
import { NOTE_MAX, WAREHOUSE_KEEPERS, WAREHOUSE_REASONS } from '../lib/warehouse'
import type {
  Alert,
  Closing,
  ClosingFigures,
  CrmData,
  DateStr,
  PartnerSales,
  PoLine,
  PoStatus,
  PurchaseOrder,
  SaleLine,
  Target,
  WarehouseMove,
  WarehouseReason,
} from '../data/types'
import type { Promotion } from '../data/promotions'
import { DEMO_TODAY } from '../data/seed'

/** Corrections are allowed for three days after the period (Q19). */
export { CORRECTION_WINDOW_DAYS }

/**
 * Who keys in dealers' and consignment partners' monthly sales: head office,
 * and Dealer & Consignment Sales (16 December). Mirrored on the server.
 */
export const PARTNER_KEYERS: Role[] = ['md', 'ops', 'pa', 'finance', 'partners']

/** A product as the Products screen sends it: a new one, or a change to one on the range. */
export interface ProductInput {
  /** The line being changed. Absent for a new one. */
  skuId?: string
  /** A new line of a product already on the range… */
  productId?: string
  /** …or of a new product, in a collection there already or one being made (25 November). */
  newProduct?: { name: string; collectionId?: CollectionId; newCollection?: string }
  variant?: Variant
  size?: string
  retailPriceMYR: number
  promotionPriceMYR: number
  /** Promotion 2. Empty for none. */
  promotion2MYR?: number | null
  canGoFree?: boolean
  reorderPoint: number
  caseSize: number
}

/** "Jasmine Bloom" → "jasmine-bloom". */
const slug = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item'

/** `base`, or `base-2`, `base-3`… whichever nothing else has taken. */
const unique = (base: string, taken: (id: string) => boolean) => {
  if (!taken(base)) return base
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`
}

/** How often to ask the server for changes, on top of the change signal. */
const POLL_MS = 20_000
/** How far back an incremental load overlaps, so a write in flight is never missed. */
const OVERLAP_MS = 3_000

/** The verb for each move, so the log reads as a sentence. */
const PO_ACTION_WORD: Record<PoStatus, string> = {
  draft: 'Started',
  submitted: 'Sent',
  approved: 'Approved',
  rejected: 'Rejected',
  accounts_cleared: 'Cleared',
  packed: 'Packed',
  in_transit: 'Dispatched',
  received: 'Confirmed the arrival of',
}

/** Login fields, named the way the Logins screen names them. */
const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  role: 'Job',
  title: 'Title',
  locationId: 'Store',
  storeChoices: 'Stores',
  initials: 'Initials',
  accent: 'Colour',
  home: 'Home screen',
  blurb: 'Description',
  active: 'Can sign in',
}

export type SyncStatus = 'idle' | 'loading' | 'ready' | 'offline'

export interface DataState extends CrmData {
  /** Everyone who can sign in. Editable at runtime by the MD, Kelly, Chloe or IT. */
  users: Person[]
  /**
   * Sales from earlier days that were never closed, by store and day. The
   * promoter is shown these so a missed night can still be filed.
   */
  unfiledLines: Record<string, Record<DateStr, SaleLine[]>>
  syncStatus: SyncStatus
  /** The last thing the server refused or the last time it could not be reached. */
  lastError: string | null
  errorSeq: number

  /**
   * One customer, everything they bought.
   *
   * A person who buys three bottles is one sale, not three — so the counter
   * builds the basket first and answers "where are they from?" once. Every line
   * carries the same country and sale id, and the log gets one entry.
   */
  recordSale: (args: {
    locationId: string
    lines: SaleLine[]
    countryCode?: string
    segment?: MalaysiaSegment
  }) => void
  removeSaleLine: (lineId: string) => void
  /** Takes back a whole basket — the client's "delete sales option". */
  removeSale: (saleId: string) => void
  /**
   * Changes a sale already rung up: what was bought, at what price, where the
   * customer is from. A line that keeps its id is changed, a line left out is
   * taken back, and a line with no id is added to the same sale. Today's
   * sales, or a day not yet closed — a closed day is changed through its
   * closing.
   */
  updateSale: (args: {
    saleId: string
    lines: SaleLine[]
    countryCode?: string
    segment?: MalaysiaSegment
  }) => Result

  /** Files a day for the first time. */
  submitClosing: (closing: Closing) => void
  /**
   * Changes a filed closing outright — the store on the day itself, Kelly or
   * Davy on any day. `figures` is the closing as it should now read.
   */
  editClosing: (args: { closingId: string; figures: ClosingFigures }) => Result
  /**
   * Asks Kelly or Davy to change an earlier day's closing. `figures` is the
   * whole closing as the store says it should read; nothing on it moves until
   * one of them approves. Asking again replaces the request.
   */
  requestCorrection: (args: { closingId: string; figures: ClosingFigures; reason: string }) => Result
  /** Takes back a request nobody has decided yet. */
  withdrawCorrection: (closingId: string) => Result
  resolveCorrection: (args: {
    closingId: string
    approvedBy: string
    role: Role
    approve: boolean
    /** Why not, for the store, when it is turned down. */
    note?: string
  }) => Result

  /** Sends an order to Kelly — or, with status `draft`, keeps it at the store to send later. */
  createPurchaseOrder: (po: PurchaseOrder) => Result
  /** Throws away a draft the store has not sent. A sent order is never deleted. */
  deleteDraftOrder: (poId: string) => Result
  transitionPo: (args: {
    poId: string
    to: PoStatus
    actor: string
    role: Role
    note?: string
    approvedQty?: Record<string, number>
    /** What the warehouse actually put in the box, where it is short. */
    packedQty?: Record<string, number>
  }) => Result
  /** Finance's acknowledgement, beside the chain. */
  clearAccounts: (args: { poId: string; actor: string; role: Role; note?: string }) => Result
  /**
   * Changes an order's lines, note or urgency while it waits for Kelly — or,
   * once she has turned it down, changes it and sends it to her again.
   */
  editPurchaseOrder: (args: {
    poId: string
    lines: { skuId: string; qty: number }[]
    notes: string
    priority: PurchaseOrder['priority']
  }) => Result

  addUser: (person: Person, password: string) => Promise<Result>
  /**
   * `silent` is for the callers that write their own, better, log entry.
   * Everything else logs itself here so no edit can slip through unrecorded.
   */
  updateUser: (id: string, changes: Partial<Person>, opts?: { silent?: boolean }) => void
  setUserActive: (id: string, active: boolean) => void
  /**
   * Sets somebody's password. The server checks authority and the rules; the
   * result is whatever it said.
   */
  setPassword: (args: { actor: Person; targetId: string; password: string }) => Promise<Result>
  /**
   * Reads somebody's password back, and the server writes down that it
   * happened. Screens never hold a password otherwise.
   */
  revealPassword: (args: { actor: Person; targetId: string }) => Promise<Result & { password?: string }>

  addPromotion: (promotion: Promotion) => void
  updatePromotion: (id: string, changes: Partial<Promotion>) => void

  /** Writes one line in the activity log. Anything may call it. */
  record: (entry: {
    kind: AuditKind
    action: string
    summary: string
    entityId?: string
    locationId?: string
    detail?: string
    /** Used when the actor is not the signed-in person, or nobody is signed in. */
    actor?: { id: string; name: string; role: Role }
  }) => void

  /**
   * Keys in dealers' and consignment partners' sales for a month: one figure
   * each. `null` takes a figure back — keyed against the wrong partner, say.
   * Davy, Kelly, Chloe and Finance only.
   */
  savePartnerSales: (args: {
    month: string
    figures: { locationId: string; revenueMYR: number | null }[]
  }) => Result

  /**
   * What is on the warehouse's shelf, product by product (16 December). A
   * count sets each product's figure; a product left out keeps its own. The
   * warehouse team, Kelly and Davy only.
   */
  countWarehouse: (args: { counts: { skuId: string; counted: number }[]; note?: string }) => Result
  /**
   * Stock in or out of the warehouse that the CRM cannot see for itself — an
   * e-commerce sale, a dealer's or consignment partner's delivery, stock
   * arriving, a correction. Quantities are units, 1 or more; the reason says
   * which way they go, and a correction's `direction` does. Store orders come
   * off by themselves when they are sent.
   */
  recordWarehouse: (args: {
    reason: Exclude<WarehouseReason, 'count'>
    lines: { skuId: string; qty: number }[]
    direction?: 1 | -1
    partnerId?: string
    note?: string
  }) => Result

  /**
   * Adds a product to the range, or changes one's prices and reorder level
   * (client, 20 October). Davy, Kelly and Chloe only.
   */
  saveProduct: (input: ProductInput) => Result
  /** Takes a product off the counter, the count and ordering. Its history keeps its name. */
  removeProduct: (skuId: string) => Result
  /** Puts a product that was taken off back on the range. */
  restoreProduct: (skuId: string) => Result
  /**
   * Stops every store ordering a product head office has no stock of (24
   * December). What the stores have, they go on selling. Davy, Kelly and
   * Chloe only.
   */
  lockProduct: (skuId: string) => Result
  /** Lets the stores order it again. */
  unlockProduct: (skuId: string) => Result
  /**
   * Lists the range in a new order, for everyone (16 November): every line
   * on the range, in the order Davy, Kelly or Chloe put them. Davy, Kelly and
   * Chloe only.
   */
  saveProductOrder: (skuIds: string[]) => Result

  markAlertRead: (id: string) => void
  markAllAlertsRead: () => void
  setTarget: (locationId: string, month: string, amountMYR: number) => void

  /** Wipes every sale, closing and order on the server. Davy and Imran only. */
  clearAllData: () => Promise<Result>

  /** Pulls what changed since the last look, or everything. */
  sync: (full?: boolean) => Promise<void>
  /** Starts the change signal, the timer and the focus check. Returns the stop. */
  startSync: () => () => void
  /** Forgets everything on sign-out. */
  clearSession: () => void
  /** Loads the sample history into the local backend. Local builds only. */
  resetDemo: (today?: DateStr) => void
  /** Replaces the working set from a snapshot. Used by the sync and by the tests. */
  applySnapshot: (snapshot: Snapshot, full: boolean) => void
}

// ── The documents ──────────────────────────────────────────────────────────

const docs = new Map<string, Doc>()
let people: Person[] = seedPeople
let since: string | undefined
let inflight: Promise<void> | null = null

const live = <T>(kind: DocKind): T[] => {
  const out: T[] = []
  for (const d of docs.values()) if (d.kind === kind && !d.deleted) out.push(d.doc as T)
  return out
}

/** The working set, from the documents. */
function rebuild(today: DateStr): CrmData & { users: Person[]; unfiledLines: DataState['unfiledLines'] } {
  // The range first: everything below reads it (20 October), in the order
  // head office arranged it, where they have (16 November).
  const order = docs.get(docKey('product_order', PRODUCT_ORDER_ID))
  applyCatalogue(
    live<CatalogueEntry>('product'),
    order && !order.deleted ? ((order.doc as ProductOrder).skuIds ?? []) : [],
  )
  const closings = live<Closing>('closing').sort((a, b) => (a.period < b.period ? -1 : 1))
  const purchaseOrders = live<PurchaseOrder>('po').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  const targets = live<Target>('target')
  const promotions = live<Promotion>('promotion')
  const audit = live<AuditEntry>('audit').sort(newestFirst)
  const partnerSales = live<PartnerSales>('partner_sales')
  const warehouseMoves = live<WarehouseMove>('warehouse_move')
  const readIds = new Set(live<{ id: string }>('alert_read').map((r) => r.id))

  const liveLines: Record<string, SaleLine[]> = {}
  const unfiledLines: DataState['unfiledLines'] = {}
  const filed = new Set(closings.map((c) => `${c.locationId}::${c.period}`))
  const lines = live<SaleLine>('sale_line').sort((a, b) => ((a.at ?? a.id ?? '') < (b.at ?? b.id ?? '') ? -1 : 1))
  for (const l of lines) {
    if (!l.locationId || !l.day) continue
    if (l.day === today) {
      ;(liveLines[l.locationId] ??= []).push(l)
    } else if (l.day < today && !filed.has(`${l.locationId}::${l.day}`)) {
      ;((unfiledLines[l.locationId] ??= {})[l.day] ??= []).push(l)
    }
  }

  const base: CrmData = {
    today,
    closings,
    purchaseOrders,
    alerts: [],
    targets,
    promotions,
    audit,
    liveLines,
    users: people,
    partnerSales,
    warehouseMoves,
  }
  const alerts: Alert[] = deriveAlerts(base, readIds)
  return { ...base, alerts, users: people, unfiledLines }
}

/**
 * Who is acting.
 *
 * Normally the signed-in person. An explicit actor wins — a purchase order
 * carries the name of whoever moved it — and if there is genuinely nobody,
 * the row says so rather than guessing.
 */
const resolveActor = (
  users: Person[],
  explicit?: { id: string; name: string; role: Role },
): { id: string; name: string; role: Role } => {
  if (explicit) return explicit
  const id = getAuditActor()
  const user = id ? users.find((u) => u.id === id) : undefined
  if (user) return { id: user.id, name: user.name, role: user.role }
  return { id: 'unknown', name: 'Someone not signed in', role: 'promoter' }
}

const empty = (): CrmData => ({
  today: todayInMalaysia(),
  closings: [],
  purchaseOrders: [],
  alerts: [],
  targets: [],
  promotions: [],
  audit: [],
  liveLines: {},
  users: seedPeople,
  partnerSales: [],
  warehouseMoves: [],
})

/**
 * When the server last answered, for the "updated" time at the foot of the
 * screen. Kept apart from the data so that a poll bringing nothing new moves
 * only this line, rather than every screen that reads the data.
 */
export const useLastSync = create<{ at: string | null }>()(() => ({ at: null }))

/**
 * Writes sent to the server and not answered yet. A page opening a new version
 * of the app waits for them, so a sale or a closing on its way is never cut
 * off (27 November).
 */
let inFlight = 0
export const writesInFlight = (): number => inFlight
const sending = <T,>(call: Promise<T>): Promise<T> => {
  inFlight += 1
  return call.finally(() => {
    inFlight -= 1
  })
}

export const useData = create<DataState>()((set, get) => {
  /** Changes the copy at once and sends the documents on. */
  const write = (put: PutDoc[]) => {
    const now = new Date().toISOString()
    for (const d of put) {
      docs.set(docKey(d.kind, d.id), { ...d, updatedAt: now, updatedBy: getSession()?.personId, deleted: false })
    }
    set(rebuild(get().today))
    void sending(backend().put(getSessionToken(), put))
      .then((r) => {
        if (!r.ok) {
          fail(r.error ?? 'The server refused that change.')
          void get().sync(true)
        } else {
          backend().notify()
        }
      })
  }

  const remove = (kind: DocKind, ids: string[]) => {
    const now = new Date().toISOString()
    for (const id of ids) {
      const existing = docs.get(docKey(kind, id))
      if (existing) docs.set(docKey(kind, id), { ...existing, deleted: true, updatedAt: now })
    }
    set(rebuild(get().today))
    void sending(backend().remove(getSessionToken(), kind, ids))
      .then((r) => {
        if (!r.ok) {
          fail(r.error ?? 'The server refused that change.')
          void get().sync(true)
        } else {
          backend().notify()
        }
      })
  }

  const fail = (message: string) =>
    set((s) => ({ lastError: message, errorSeq: s.errorSeq + 1 }))

  const patchDoc = <T>(kind: DocKind, id: string, next: T, extra: Partial<PutDoc> = {}) =>
    write([{ kind, id, doc: next, ...extra }])

  /** Whoever holds the session, as a person. */
  const me = (): Person | undefined => get().users.find((u) => u.id === getSession()?.personId)

  /** The name of a line head office has locked; nothing for any other. */
  const lockedLabel = (skuId: string) => (skuById(skuId)?.lock ? skuLabel(skuId) : undefined)

  /** Locks a line against the stores' orders, or unlocks it. */
  const setLock = (skuId: string, locked: boolean): Result => {
    const who = me()
    if (!who) return { ok: false, error: 'Sign in again.' }
    if (!can(who.role).canEdit || !can(who.role).manageCatalogue) {
      return { ok: false, error: 'Only Davy, Kelly or Chloe can lock a product.' }
    }
    const sku = skuById(skuId)
    if (!sku) return { ok: false, error: 'That product is no longer on the list.' }
    if (sku.removed) return { ok: false, error: `${sku.label} is off the range, so no store can order it.` }
    if (Boolean(sku.lock) === locked) {
      return { ok: false, error: `${sku.label} is ${locked ? 'already' : 'not'} locked.` }
    }
    const { lock: _was, ...entry } = entryOf(sku)
    void _was
    const doc: CatalogueEntry = locked ? { ...entry, lock: { by: who.name, at: new Date().toISOString() } } : entry
    write([{ kind: 'product', id: skuId, doc }])
    get().record({
      kind: 'product',
      action: locked ? 'product.locked' : 'product.unlocked',
      summary: `${locked ? 'Locked' : 'Unlocked'} ${sku.label}`,
      entityId: skuId,
      detail: locked ? 'No store can order it until it is unlocked' : 'Stores can order it again',
    })
    return { ok: true }
  }

  const putClosing = (c: Closing) => patchDoc('closing', c.id, c, { locationId: c.locationId, day: c.period })

  /**
   * Keeps the sale documents saying what a changed closing says.
   *
   * Once a day is filed its closing carries the sales, and the reports read
   * them from there. When a closing's sales are changed — by Kelly, or by an
   * approved correction — the sale documents behind them are brought into
   * line too, so the two can never be found telling different stories. Only
   * the lines the edit touched are written: a sale rung up after the closing
   * was filed is none of this edit's business and is left alone.
   *
   * An earlier day's sale documents are not on this screen at all — a full
   * load leaves them out, since the closing carries them (16 November). A
   * line taken off is therefore taken off the server whether or not this
   * device holds its document; the server passes over one that is not there.
   */
  const syncSaleDocs = (before: SaleLine[], after: SaleLine[], closing: Closing) => {
    const put: PutDoc[] = []
    for (const l of after) {
      if (!l.id || !l.saleId) continue
      const current = docs.get(docKey('sale_line', l.id))
      if (current && !current.deleted && sameContent(current.doc, l)) continue
      put.push({
        kind: 'sale_line',
        id: l.id,
        locationId: l.locationId ?? closing.locationId,
        day: l.day ?? closing.period,
        doc: l,
      })
    }
    const gone = before
      .filter((l) => l.id && l.saleId && !after.some((a) => a.id === l.id))
      .filter((l) => !docs.get(docKey('sale_line', l.id!))?.deleted)
      .map((l) => l.id!)
    if (put.length) write(put)
    if (gone.length) remove('sale_line', gone)
  }

  /**
   * Today's closing, kept up with the counter (26 November, the client's
   * Revision #10: "If promoter changes any sales, it won't reflect in the final
   * closing of the day"). Once the day is filed, a sale rung up, changed or
   * taken back goes into the closing at once: `before` is the sale's lines as
   * they were, `after` as they are. The total and the card follow; the cash as
   * typed and the counts stay (`withSale`). Only by someone who may change the
   * closing outright, and not while a correction waits on it.
   *
   * This used to be left to the store: the screens said the closing no longer
   * matched and asked for it to be brought up to date, and nobody did.
   */
  const followSales = (locationId: string, day: DateStr | undefined, before: SaleLine[], after: SaleLine[]) => {
    const state = get()
    if (!day || day !== state.today) return
    const closing = state.closings.find((c) => c.locationId === locationId && c.period === day && c.periodType === 'day')
    if (!closing || closing.correction?.status === 'pending') return
    const who = me()
    if (!who || closingEditMode(who, getSession()?.locationId, closing, state.today) !== 'direct') return

    const basis = basisOf(locationId)
    const was = figuresOf(closing)
    const figures = withSale(was, before, after, basis)
    const changes = describeClosingChanges(was, figures, basis)
    if (changes.length === 0) return
    putClosing({ ...closing, ...figures, editedBy: who.name, editedAt: new Date().toISOString() })
    get().record({
      kind: 'closing',
      action: 'closing.sales_followed',
      summary: `Brought the ${formatDate(day)} closing for ${locationName(locationId)} up to date with its sales — ${rm(closing.revenueMYR)} → ${rm(figures.revenueMYR)}`,
      entityId: closing.id,
      locationId,
      detail: changes.join(' · '),
    })
  }

  return {
    ...empty(),
    unfiledLines: {},
    syncStatus: 'idle',
    lastError: null,
    errorSeq: 0,

    // ── The activity log ─────────────────────────────────────────────
    record: ({ actor, ...rest }) => {
      const who = resolveActor(get().users, actor)
      const at = new Date().toISOString()
      const entry: AuditEntry = {
        id: auditId(at),
        at,
        actorId: who.id,
        actorName: who.name,
        actorRole: who.role,
        ...rest,
      }
      write([{ kind: 'audit', id: entry.id, locationId: entry.locationId, doc: entry }])
    },

    // ── Counter ──────────────────────────────────────────────────────
    recordSale: ({ locationId, lines, countryCode, segment }) => {
      if (lines.length === 0) return
      const session = getSession()
      const me = get().users.find((u) => u.id === session?.personId)
      const saleId = newId()
      const at = new Date().toISOString()
      const day = get().today
      const stamped: SaleLine[] = lines.map((l) => ({
        ...l,
        id: newId(),
        saleId,
        day,
        locationId,
        at,
        by: me?.id,
        byName: me?.name,
        ...(countryCode ? { countryCode } : {}),
        ...(segment ? { segment } : {}),
      }))
      write(
        stamped.map((l) => ({ kind: 'sale_line' as const, id: l.id!, locationId, day, doc: l })),
      )
      const units = stamped.reduce((a, l) => a + l.qty, 0)
      // The same bottle at two prices is two lines but one product.
      const distinct = new Set(stamped.map((l) => l.skuId)).size
      const what =
        stamped.length === 1
          ? `${stamped[0].qty} × ${skuLabel(stamped[0].skuId)}${
              stamped[0].priceTier === 'foc'
                ? ', free of charge'
                : stamped[0].priceTier
                  ? ` at the ${TIER_LABEL[stamped[0].priceTier].toLowerCase()} price`
                  : ''
            }`
          : `${units} units across ${distinct} ${distinct === 1 ? 'product' : 'products'}`
      get().record({
        kind: 'sale',
        action: 'sale.recorded',
        summary: `Recorded a sale — ${what} at ${locationName(locationId)}`,
        entityId: saleId,
        locationId,
        detail: countryCode
          ? `Customer from ${countryName(countryCode)}${segment ? ` · ${MALAYSIA_SEGMENT_LABEL[segment]}` : ''}`
          : undefined,
      })
      followSales(locationId, day, [], stamped)
    },

    removeSaleLine: (lineId) => {
      const removed = docs.get(docKey('sale_line', lineId))?.doc as SaleLine | undefined
      if (!removed) return
      remove('sale_line', [lineId])
      get().record({
        kind: 'sale',
        action: 'sale.removed',
        summary: `Took back ${removed.qty} × ${skuLabel(removed.skuId)} at ${locationName(removed.locationId ?? '')}`,
        entityId: removed.saleId ?? lineId,
        locationId: removed.locationId,
      })
      if (removed.locationId) followSales(removed.locationId, removed.day, [removed], [])
    },

    removeSale: (saleId) => {
      const lines = live<SaleLine>('sale_line').filter((l) => l.saleId === saleId)
      if (lines.length === 0) return
      remove(
        'sale_line',
        lines.map((l) => l.id!),
      )
      const units = lines.reduce((a, l) => a + l.qty, 0)
      get().record({
        kind: 'sale',
        action: 'sale.removed',
        summary: `Took back a whole sale — ${units} ${units === 1 ? 'unit' : 'units'} at ${locationName(lines[0].locationId ?? '')}`,
        entityId: saleId,
        locationId: lines[0].locationId,
        detail: lines[0].countryCode ? `Customer from ${countryName(lines[0].countryCode)}` : undefined,
      })
      if (lines[0].locationId) followSales(lines[0].locationId, lines[0].day, lines, [])
    },

    updateSale: ({ saleId, lines, countryCode, segment }) => {
      const state = get()
      const before = live<SaleLine>('sale_line').filter((l) => l.saleId === saleId)
      if (before.length === 0) return { ok: false, error: 'That sale is no longer on record.' }
      if (lines.length === 0) {
        return { ok: false, error: 'A sale needs at least one item. To take it all back, delete the sale.' }
      }
      const noQty = lines.find((l) => !Number.isInteger(l.qty) || l.qty < 1)
      if (noQty) return { ok: false, error: `${skuLabel(noQty.skuId)} needs a quantity of at least 1.` }
      // RM 0 is allowed for "Other" — something given away (fourth revision).
      const noPrice = lines.find(
        (l) => l.priceTier === 'other' && !(typeof l.unitPriceMYR === 'number' && l.unitPriceMYR >= 0),
      )
      if (noPrice) return { ok: false, error: `Type what ${skuLabel(noPrice.skuId)} went for.` }

      const first = before[0]
      const day = first.day ?? state.today
      const locationId = first.locationId ?? ''
      const filed = state.closings.some((c) => c.locationId === locationId && c.period === day)
      if (!saleEditable(first, state.today, filed)) {
        return { ok: false, error: `${formatDate(day)} is closed. Change it from that day's closing.` }
      }

      const who = me()
      const at = new Date().toISOString()
      const next: SaleLine[] = lines.map((l) => {
        const was = l.id ? before.find((b) => b.id === l.id) : undefined
        // The customer is one answer for the whole sale, set below.
        const { countryCode: _c, segment: _s, ...rest } = { ...was, ...l }
        void _c, _s
        return {
          ...rest,
          id: was?.id ?? newId(),
          saleId,
          day,
          locationId,
          at: was?.at ?? first.at,
          by: was?.by ?? first.by,
          byName: was?.byName ?? first.byName,
          ...(countryCode ? { countryCode } : {}),
          ...(countryCode === 'MY' && segment ? { segment } : {}),
          editedAt: at,
          editedBy: who?.name,
        }
      })

      const changes = describeLineChanges(before, next, basisOf(locationId))
      if (changes.length === 0) return { ok: true }
      const gone = before.filter((b) => !next.some((n) => n.id === b.id)).map((b) => b.id!)
      write(next.map((l) => ({ kind: 'sale_line' as const, id: l.id!, locationId, day, doc: l })))
      if (gone.length) remove('sale_line', gone)
      get().record({
        kind: 'sale',
        action: 'sale.edited',
        summary: `Changed a sale at ${locationName(locationId)}${first.at ? `, rung up at ${clock(first.at)}` : ''}`,
        entityId: saleId,
        locationId,
        detail: changes.join(' · '),
      })
      followSales(locationId, day, before, next)
      return { ok: true }
    },

    // ── Closing ──────────────────────────────────────────────────────
    submitClosing: (closing) => {
      putClosing(closing)
      const units = closing.lines.reduce((a, l) => a + l.qty, 0)
      get().record({
        kind: 'closing',
        action: 'closing.filed',
        summary: `Filed the ${formatDate(closing.period)} closing for ${locationName(closing.locationId)} — ${rm(closing.revenueMYR)}`,
        entityId: closing.id,
        locationId: closing.locationId,
        detail: `${units} units${closing.writeOffs.length ? `, ${closing.writeOffs.length} written off` : ''}`,
      })
    },

    editClosing: ({ closingId, figures }) => {
      const state = get()
      const closing = state.closings.find((c) => c.id === closingId)
      if (!closing) return { ok: false, error: 'That closing no longer exists.' }
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      const mode = closingEditMode(who, getSession()?.locationId, closing, state.today)
      if (mode === 'request') {
        return { ok: false, error: 'An earlier day is changed with Kelly’s approval. Send it to her instead.' }
      }
      if (mode !== 'direct') return { ok: false, error: 'You cannot change this closing.' }
      if (closing.correction?.status === 'pending') {
        return { ok: false, error: 'A correction is waiting on this day. Approve or reject it first.' }
      }

      const changes = describeClosingChanges(figuresOf(closing), figures, basisOf(closing.locationId))
      if (changes.length === 0) return { ok: false, error: 'Nothing has been changed.' }
      const next: Closing = {
        ...closing,
        ...figures,
        editedBy: who.name,
        editedAt: new Date().toISOString(),
      }
      putClosing(next)
      syncSaleDocs(closing.lines, figures.lines, closing)
      get().record({
        kind: 'closing',
        action: 'closing.edited',
        summary: `Changed the ${formatDate(closing.period)} closing for ${locationName(closing.locationId)}`,
        entityId: closing.id,
        locationId: closing.locationId,
        detail: changes.join(' · '),
      })
      return { ok: true }
    },

    requestCorrection: ({ closingId, figures, reason }) => {
      const state = get()
      const closing = state.closings.find((c) => c.id === closingId)
      if (!closing) return { ok: false, error: 'That closing no longer exists.' }
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      const mode = closingEditMode(who, getSession()?.locationId, closing, state.today)
      if (mode === 'direct') return { ok: false, error: 'You can change this one directly — save it instead.' }
      if (mode === 'locked') {
        return {
          ok: false,
          error: `Corrections are only allowed for ${CORRECTION_WINDOW_DAYS} days. Ask Kelly to change it.`,
        }
      }
      if (mode !== 'request') return { ok: false, error: 'You cannot change this closing.' }
      if (!reason.trim()) return { ok: false, error: 'Say what was wrong, for Kelly.' }

      const changes = describeClosingChanges(figuresOf(closing), figures, basisOf(closing.locationId))
      if (changes.length === 0) return { ok: false, error: 'Nothing has been changed.' }
      const again = closing.correction?.status === 'pending'
      // Only the request is written. The closing itself stays exactly as it
      // was until Kelly or Davy decides — the server holds the store to that.
      putClosing({
        ...closing,
        correction: {
          requestedBy: who.name,
          requestedAt: new Date().toISOString(),
          reason: reason.trim(),
          previousRevenueMYR: closing.revenueMYR,
          proposed: figures,
          changes,
          status: 'pending',
        },
      })
      get().record({
        kind: 'correction',
        action: 'correction.requested',
        summary: `${again ? 'Changed what was asked for on' : 'Asked to correct'} the ${formatDate(closing.period)} closing for ${locationName(closing.locationId)}`,
        entityId: closingId,
        locationId: closing.locationId,
        detail: `${reason.trim()} — ${changes.join(' · ')}`,
      })
      return { ok: true }
    },

    withdrawCorrection: (closingId) => {
      const closing = get().closings.find((c) => c.id === closingId)
      if (!closing || closing.correction?.status !== 'pending') {
        return { ok: false, error: 'There is no request waiting on this day.' }
      }
      const { correction, ...rest } = closing
      putClosing(rest)
      get().record({
        kind: 'correction',
        action: 'correction.withdrawn',
        summary: `Took back the request to correct the ${formatDate(closing.period)} closing for ${locationName(closing.locationId)}`,
        entityId: closingId,
        locationId: closing.locationId,
        detail: correction.reason,
      })
      return { ok: true }
    },

    resolveCorrection: ({ closingId, approvedBy, role, approve, note }) => {
      if (!can(role).approveCorrections) {
        return { ok: false, error: 'Only Kelly or Davy can approve a correction.' }
      }
      const closing = get().closings.find((c) => c.id === closingId)
      const asked = closing?.correction
      if (!closing || asked?.status !== 'pending') return { ok: false, error: 'There is nothing to decide.' }

      const decided = {
        ...asked,
        approvedBy,
        approvedAt: new Date().toISOString(),
        status: approve ? ('approved' as const) : ('rejected' as const),
        ...(note?.trim() ? { note: note.trim() } : {}),
      }
      let resolved: Closing
      if (asked.proposed) {
        // The store's version replaces the closing only if approved.
        resolved = approve
          ? { ...closing, ...asked.proposed, correction: decided }
          : { ...closing, correction: decided }
      } else {
        // Asked for before 29 September, when a correction changed the revenue
        // alone and at once. Rejecting puts the original figure back.
        resolved = {
          ...closing,
          revenueMYR: approve ? closing.revenueMYR : asked.previousRevenueMYR,
          correction: decided,
        }
      }
      putClosing(resolved)
      if (approve && asked.proposed) syncSaleDocs(closing.lines, asked.proposed.lines, closing)

      const what = asked.changes?.length
        ? asked.changes.join(' · ')
        : `${rm(asked.previousRevenueMYR)} → ${rm(closing.revenueMYR)}`
      get().record({
        kind: 'correction',
        action: approve ? 'correction.approved' : 'correction.rejected',
        summary: `${approve ? 'Approved' : 'Rejected'} ${asked.requestedBy}’s correction to the ${formatDate(closing.period)} closing for ${locationName(closing.locationId)}`,
        entityId: closingId,
        locationId: closing.locationId,
        detail: approve ? what : `Left as it was${note?.trim() ? ` — ${note.trim()}` : ''}`,
        actor: { id: getAuditActor() ?? 'unknown', name: approvedBy, role },
      })
      return { ok: true }
    },

    // ── Orders ───────────────────────────────────────────────────────
    createPurchaseOrder: (po) => {
      const refused = lockedOrderRefusal(me()?.role ?? 'promoter', undefined, po, lockedLabel)
      if (refused) return { ok: false, error: refused }
      patchDoc('po', po.id, po, { locationId: po.locationId })
      const units = po.lines.reduce((a, l) => a + l.qtyRequested, 0)
      const what = `${po.id} for ${locationName(po.locationId)} — ${po.lines.length} items, ${units} units`
      get().record({
        kind: 'order',
        action: po.status === 'draft' ? 'order.drafted' : 'order.raised',
        summary: po.status === 'draft' ? `Saved a draft order ${what}` : `Raised ${what}`,
        entityId: po.id,
        locationId: po.locationId,
        detail: po.priority === 'urgent' ? 'Marked urgent' : undefined,
      })
      return { ok: true }
    },

    deleteDraftOrder: (poId) => {
      const po = get().purchaseOrders.find((p) => p.id === poId)
      if (!po) return { ok: false, error: 'That order no longer exists.' }
      if (po.status !== 'draft') return { ok: false, error: 'An order that has been sent is not deleted.' }
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (orderEditMode(who, getSession()?.locationId, po) === 'none') {
        return { ok: false, error: 'Only the store that saved this draft can delete it.' }
      }
      remove('po', [poId])
      get().record({
        kind: 'order',
        action: 'order.draft_deleted',
        summary: `Deleted the draft order ${poId} for ${locationName(po.locationId)}`,
        entityId: poId,
        locationId: po.locationId,
      })
      return { ok: true }
    },

    transitionPo: ({ poId, to, actor, role, note, approvedQty, packedQty }) => {
      const po = get().purchaseOrders.find((p) => p.id === poId)
      if (!po) return { ok: false, error: 'That order no longer exists.' }
      if (!can(role).canEdit) return { ok: false, error: 'Your sign-in is read-only.' }
      if (!canTransition(po.status, to, role)) {
        return { ok: false, error: `A ${role} cannot move an order from ${po.status} to ${to}.` }
      }
      if (to === 'rejected' && !note?.trim()) {
        return { ok: false, error: 'Rejecting an order needs a reason.' }
      }
      const given = to === 'approved' ? approvedQty : to === 'packed' ? packedQty : undefined
      const bad = Object.entries(given ?? {}).find(([, q]) => !Number.isInteger(q) || q < 0)
      if (bad) return { ok: false, error: `${skuLabel(bad[0])} needs a whole number, 0 or more.` }

      const lines = po.lines.map((l) => {
        if (to === 'approved') return { ...l, qtyApproved: approvedQty?.[l.skuId] ?? l.qtyRequested }
        if (to === 'packed') {
          return { ...l, qtyShipped: packedQty?.[l.skuId] ?? l.qtyApproved ?? l.qtyRequested }
        }
        return l
      })
      const at = new Date().toISOString()
      const events = [...po.events, { status: to, actor, role, at, note }]
      // A draft counts as raised when it is sent, not when it was first saved.
      const next: PurchaseOrder = { ...po, status: to, lines, events, ...(po.status === 'draft' ? { createdAt: at } : {}) }
      const refused = lockedOrderRefusal(role, po, next, lockedLabel)
      if (refused) return { ok: false, error: refused }
      patchDoc('po', poId, next, { locationId: po.locationId })

      const trimmed =
        to === 'approved'
          ? lines.filter((l, i) => l.qtyApproved !== po.lines[i].qtyRequested).length
          : to === 'packed'
            ? lines.filter((l, i) => l.qtyShipped !== (po.lines[i].qtyApproved ?? po.lines[i].qtyRequested)).length
            : 0
      get().record({
        kind: 'order',
        action: `order.${to}`,
        summary: `${PO_ACTION_WORD[to]} ${poId} for ${locationName(po.locationId)}`,
        entityId: poId,
        locationId: po.locationId,
        detail:
          note?.trim() ||
          (trimmed > 0
            ? `${trimmed} ${trimmed === 1 ? 'line' : 'lines'} ${to === 'packed' ? 'packed short' : 'trimmed'}`
            : undefined),
        actor: { id: getAuditActor() ?? 'unknown', name: actor, role },
      })
      return { ok: true }
    },

    editPurchaseOrder: ({ poId, lines, notes, priority }) => {
      const po = get().purchaseOrders.find((p) => p.id === poId)
      if (!po) return { ok: false, error: 'That order no longer exists.' }
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      const mode = orderEditMode(who, getSession()?.locationId, po)
      if (mode === 'none') {
        return {
          ok: false,
          error:
            po.status === 'submitted' || po.status === 'rejected'
              ? 'You cannot change this order.'
              : 'Kelly has approved this order, so it can no longer be changed. Ask for anything else on a new one.',
        }
      }
      if (lines.length === 0) return { ok: false, error: 'An order needs at least one item.' }
      const bad = lines.find((l) => !Number.isInteger(l.qty) || l.qty < 1)
      if (bad) return { ok: false, error: `${skuLabel(bad.skuId)} needs a quantity of at least 1.` }
      if (new Set(lines.map((l) => l.skuId)).size !== lines.length) {
        return { ok: false, error: 'Each item goes on the order once.' }
      }

      const nextLines: PoLine[] = lines.map((l) => ({
        skuId: l.skuId,
        qtyRequested: l.qty,
        qtyApproved: null,
        qtyShipped: null,
      }))
      const changes = describeOrderChanges(po, { lines: nextLines, notes, priority })
      if (mode === 'edit' && changes.length === 0) return { ok: false, error: 'Nothing has been changed.' }
      const at = new Date().toISOString()
      const next: PurchaseOrder = {
        ...po,
        lines: nextLines,
        notes,
        priority,
        editedBy: who.name,
        editedAt: at,
        ...(mode === 'resend'
          ? {
              status: 'submitted' as const,
              events: [
                ...po.events,
                { status: 'submitted' as const, actor: who.name, role: who.role, at, note: 'Changed and sent again' },
              ],
            }
          : {}),
      }
      const refused = lockedOrderRefusal(who.role, po, next, lockedLabel)
      if (refused) return { ok: false, error: refused }
      patchDoc('po', poId, next, { locationId: po.locationId })
      get().record({
        kind: 'order',
        action: mode === 'resend' ? 'order.resubmitted' : 'order.edited',
        summary: `${mode === 'resend' ? 'Sent again' : 'Changed'} ${poId} for ${locationName(po.locationId)}`,
        entityId: poId,
        locationId: po.locationId,
        detail: changes.length ? changes.join(' · ') : 'Sent again unchanged',
      })
      return { ok: true }
    },

    clearAccounts: ({ poId, actor, role, note }) => {
      const po = get().purchaseOrders.find((p) => p.id === poId)
      if (!po) return { ok: false, error: 'That order no longer exists.' }
      if (!canClearAccounts(po, role)) return { ok: false, error: 'Only Finance can clear an approved order.' }
      const at = new Date().toISOString()
      const next: PurchaseOrder = {
        ...po,
        financeClearedBy: actor,
        financeClearedAt: at,
        events: [...po.events, { status: 'accounts_cleared', actor, role, at, note }],
      }
      patchDoc('po', poId, next, { locationId: po.locationId })
      get().record({
        kind: 'order',
        action: 'order.accounts_cleared',
        summary: `Cleared ${poId} for ${locationName(po.locationId)}`,
        entityId: poId,
        locationId: po.locationId,
        detail: note?.trim() || undefined,
        actor: { id: getAuditActor() ?? 'unknown', name: actor, role },
      })
      return { ok: true }
    },

    // ── Logins ───────────────────────────────────────────────────────
    addUser: async (person, password) => {
      const result = await backend().addPerson(getSessionToken(), person, password)
      if (!result.ok) return result
      people = [...people, { ...person, passwordChanges: 0 }]
      set(rebuild(get().today))
      get().record({
        kind: 'login',
        action: 'login.created',
        summary: `Created a login for ${person.name}, ${ROLE_LABEL[person.role]}`,
        entityId: person.id,
        locationId: person.locationId,
        // The password is never written to the log, here or anywhere else.
        detail: 'Issued them a starting password',
      })
      return result
    },

    updateUser: (id, changes, opts) => {
      const before = get().users.find((u) => u.id === id)
      people = people.map((u) => (u.id === id ? { ...u, ...changes } : u))
      set(rebuild(get().today))
      void backend()
        .updatePerson(getSessionToken(), id, changes)
        .then((r) => {
          if (!r.ok) {
            fail(r.error ?? 'The server refused that change.')
            void get().sync(true)
          } else backend().notify()
        })
      if (opts?.silent || !before) return
      const fields = Object.keys(changes).filter(
        (k) => before[k as keyof Person] !== changes[k as keyof Person],
      )
      if (fields.length === 0) return
      get().record({
        kind: 'login',
        action: 'login.updated',
        summary: `Edited the login for ${before.name}`,
        entityId: id,
        detail: fields.map((f) => FIELD_LABEL[f] ?? f).join(', ') + ' changed',
      })
    },

    setUserActive: (id, active) => {
      const target = get().users.find((u) => u.id === id)
      get().updateUser(id, { active }, { silent: true })
      if (!target) return
      get().record({
        kind: 'login',
        action: active ? 'login.enabled' : 'login.disabled',
        summary: `${active ? 'Let' : 'Stopped'} ${target.name} ${active ? 'sign in again' : 'signing in'}`,
        entityId: id,
      })
    },

    setPassword: async ({ actor, targetId, password }) => {
      const result = await backend().setPassword(getSessionToken(), targetId, password)
      if (!result.ok) return result
      // The server writes the log line and the "set by"; reflect it here at once.
      people = people.map((u) =>
        u.id === targetId
          ? {
              ...u,
              passwordChanges: u.passwordChanges + 1,
              passwordSetAt: new Date().toISOString(),
              passwordSetBy: actor.name,
            }
          : u,
      )
      set(rebuild(get().today))
      void get().sync()
      return result
    },

    revealPassword: async ({ targetId }) => {
      const result = await backend().revealPassword(getSessionToken(), targetId)
      // The look-up is logged by the server; pull the line so the screen shows it.
      if (result.ok) void get().sync()
      return result
    },

    // ── Promotions ───────────────────────────────────────────────────
    addPromotion: (promotion) => {
      patchDoc('promotion', promotion.id, promotion)
      get().record({
        kind: 'promotion',
        action: 'promotion.recorded',
        summary: `Recorded the promotion “${promotion.name}” — ${promotion.detail}`,
        entityId: promotion.id,
        detail: `${formatDate(promotion.from)} to ${formatDate(promotion.to)}, planned by ${promotion.plannedBy}`,
      })
    },

    updatePromotion: (id, changes) => {
      const before = get().promotions.find((p) => p.id === id)
      if (!before) return
      patchDoc('promotion', id, { ...before, ...changes })
      const toldIt = changes.informedIt === true && !before.informedIt
      get().record({
        kind: 'promotion',
        action: toldIt ? 'promotion.it_informed' : 'promotion.updated',
        summary: toldIt
          ? `Marked Imran as told about “${before.name}”`
          : `Edited the promotion “${before.name}”`,
        entityId: id,
      })
    },

    // ── Dealers and consignment ──────────────────────────────────────
    savePartnerSales: ({ month, figures }) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!PARTNER_KEYERS.includes(who.role)) {
        return { ok: false, error: 'Only Davy, Kelly, Chloe, Finance or Dealer & Consignment Sales can key in dealer and consignment sales.' }
      }
      if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'Choose a month.' }
      if (month > monthKey(get().today)) return { ok: false, error: 'That month has not started yet.' }

      const before = new Map(
        get().partnerSales.filter((p) => p.month === month).map((p) => [p.locationId, p]),
      )
      const at = new Date().toISOString()
      const put: PutDoc[] = []
      const gone: string[] = []
      const changes: string[] = []
      for (const f of figures) {
        const where = locationById(f.locationId)
        if (!where || (where.channel !== 'dealer' && where.channel !== 'consignment')) {
          return { ok: false, error: 'Only dealers and consignment partners are keyed in here.' }
        }
        const was = before.get(f.locationId)
        if (f.revenueMYR === null) {
          if (was) {
            gone.push(`${f.locationId}::${month}`)
            changes.push(`${where.shortName}: ${rm(was.revenueMYR)} → taken off`)
          }
          continue
        }
        if (!Number.isFinite(f.revenueMYR) || f.revenueMYR < 0) {
          return { ok: false, error: `${where.shortName} needs a figure of 0 or more.` }
        }
        const value = Math.round(f.revenueMYR * 100) / 100
        if (was && was.revenueMYR === value) continue
        const doc: PartnerSales = {
          locationId: f.locationId,
          month,
          revenueMYR: value,
          enteredBy: who.name,
          enteredAt: at,
        }
        put.push({
          kind: 'partner_sales',
          id: `${f.locationId}::${month}`,
          locationId: f.locationId,
          day: `${month}-01`,
          doc,
        })
        changes.push(`${where.shortName}: ${was ? rm(was.revenueMYR) : 'nothing'} → ${rm(value)}`)
      }
      if (changes.length === 0) return { ok: false, error: 'Nothing has been changed.' }

      if (put.length) write(put)
      if (gone.length) remove('partner_sales', gone)
      get().record({
        kind: 'partner',
        action: 'partner.keyed',
        summary: `Keyed in ${monthLabel(month)} sales for ${changes.length} ${changes.length === 1 ? 'partner' : 'partners'}`,
        detail: changes.join(' · '),
      })
      return { ok: true }
    },

    // ── The warehouse's own stock (16 December) ──────────────────────
    countWarehouse: ({ counts, note }) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!can(who.role).canEdit || !WAREHOUSE_KEEPERS.includes(who.role)) {
        return { ok: false, error: 'Only the warehouse team, Kelly or Davy can change the warehouse stock.' }
      }
      if (counts.length === 0) return { ok: false, error: 'Type what is on the shelf for at least one product.' }
      const seen = new Set<string>()
      for (const c of counts) {
        if (seen.has(c.skuId)) return { ok: false, error: `${skuLabel(c.skuId)} is in the count twice.` }
        seen.add(c.skuId)
        if (!Number.isInteger(c.counted) || c.counted < 0) {
          return { ok: false, error: `${skuLabel(c.skuId)} needs a whole number, 0 or more.` }
        }
      }
      const said = note?.trim()
      if (said && said.length > NOTE_MAX) return { ok: false, error: `Keep the note shorter than ${NOTE_MAX} characters.` }

      const before = new Map(selectWarehouseStock(get()).map((r) => [r.skuId, r]))
      const at = new Date().toISOString()
      const entryId = newId()
      const moves: WarehouseMove[] = counts.map((c) => ({
        id: newId(),
        entryId,
        skuId: c.skuId,
        reason: 'count',
        qty: c.counted,
        ...(said ? { note: said } : {}),
        by: who.name,
        at,
      }))
      write(moves.map((m) => ({ kind: 'warehouse_move' as const, id: m.id, day: get().today, doc: m })))
      const units = counts.reduce((a, c) => a + c.counted, 0)
      get().record({
        kind: 'warehouse',
        action: 'warehouse.counted',
        summary: `Counted ${counts.length} ${counts.length === 1 ? 'product' : 'products'} at the warehouse — ${num(units)} ${units === 1 ? 'unit' : 'units'}`,
        entityId: entryId,
        detail: counts
          .map((c) => {
            const was = before.get(c.skuId)
            return `${skuLabel(c.skuId)}: ${was?.counted ? `${num(was.onHand)} → ` : ''}${num(c.counted)}`
          })
          .join(' · '),
      })
      return { ok: true }
    },

    recordWarehouse: ({ reason, lines, direction, partnerId, note }) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!can(who.role).canEdit || !WAREHOUSE_KEEPERS.includes(who.role)) {
        return { ok: false, error: 'Only the warehouse team, Kelly or Davy can change the warehouse stock.' }
      }
      const kind = WAREHOUSE_REASONS.find((r) => r.reason === reason)
      if (!kind) return { ok: false, error: 'Choose why the stock moved.' }
      const sign = kind.sign || direction
      if (sign !== 1 && sign !== -1) {
        return { ok: false, error: 'Say whether the correction adds to the figure or takes off it.' }
      }
      const partner = reason === 'dealer' || reason === 'consignment' ? (partnerId ? locationById(partnerId) : undefined) : undefined
      if (reason === 'dealer' && partner?.channel !== 'dealer') return { ok: false, error: 'Say which dealer it went to.' }
      if (reason === 'consignment' && partner?.channel !== 'consignment') {
        return { ok: false, error: 'Say which consignment partner it went to.' }
      }
      if (lines.length === 0) return { ok: false, error: 'Add at least one product.' }
      const seen = new Set<string>()
      for (const l of lines) {
        if (seen.has(l.skuId)) return { ok: false, error: `${skuLabel(l.skuId)} is on it twice.` }
        seen.add(l.skuId)
        if (!Number.isInteger(l.qty)) return { ok: false, error: `${skuLabel(l.skuId)} needs a whole number of units.` }
        if (l.qty <= 0) return { ok: false, error: `${skuLabel(l.skuId)} needs a quantity of more than 0.` }
      }
      const said = note?.trim()
      if (said && said.length > NOTE_MAX) return { ok: false, error: `Keep the note shorter than ${NOTE_MAX} characters.` }

      const at = new Date().toISOString()
      const entryId = newId()
      const moves: WarehouseMove[] = lines.map((l) => ({
        id: newId(),
        entryId,
        skuId: l.skuId,
        reason,
        qty: sign * l.qty,
        ...(partner ? { partnerId: partner.id } : {}),
        ...(said ? { note: said } : {}),
        by: who.name,
        at,
      }))
      write(moves.map((m) => ({ kind: 'warehouse_move' as const, id: m.id, day: get().today, doc: m })))
      const units = lines.reduce((a, l) => a + l.qty, 0)
      get().record({
        kind: 'warehouse',
        action: 'warehouse.recorded',
        summary: `${kind.label}${partner ? `, ${partner.shortName}` : ''} — ${num(units)} ${units === 1 ? 'unit' : 'units'} of ${lines.length} ${lines.length === 1 ? 'product' : 'products'}`,
        entityId: entryId,
        detail: [
          ...moves.map((m) => `${skuLabel(m.skuId)} ${m.qty > 0 ? '+' : '−'}${num(Math.abs(m.qty))}`),
          ...(said ? [`Note: ${said}`] : []),
        ].join(' · '),
      })
      return { ok: true }
    },

    // ── The range (client, 20 October) ───────────────────────────────
    lockProduct: (skuId) => setLock(skuId, true),
    unlockProduct: (skuId) => setLock(skuId, false),

    saveProduct: (input) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!can(who.role).canEdit || !can(who.role).manageCatalogue) {
        return { ok: false, error: 'Only Davy, Kelly or Chloe can change the products.' }
      }
      const existing = input.skuId ? skuById(input.skuId) : undefined
      if (input.skuId && !existing) return { ok: false, error: 'That product is no longer on the list.' }
      const promotion2 = input.promotion2MYR && input.promotion2MYR > 0 ? input.promotion2MYR : undefined

      let entry: CatalogueEntry
      /** The collection being made with it, if one is. */
      let madeCollection = ''
      if (existing) {
        const { promotion2MYR: _p, canGoFree: _f, ...kept } = entryOf(existing)
        void _p, _f
        entry = {
          ...kept,
          retailPriceMYR: input.retailPriceMYR,
          promotionPriceMYR: input.promotionPriceMYR,
          ...(promotion2 ? { promotion2MYR: promotion2 } : {}),
          ...(input.canGoFree ? { canGoFree: true } : {}),
          reorderPoint: input.reorderPoint,
          caseSize: input.caseSize,
        }
      } else {
        const variant = input.variant ?? 'retail'
        const size = variant === 'vial' ? '3ml' : (input.size ?? '').trim()
        let productId = input.productId ?? ''
        let product: CatalogueEntry['product']
        if (input.newProduct) {
          const { newCollection, collectionId } = input.newProduct
          const name = input.newProduct.name.trim()
          if (!name) return { ok: false, error: 'A new product needs a name.' }
          const same = products.find((p) => p.name.toLowerCase() === name.toLowerCase())
          if (same) return { ok: false, error: `${same.name} is already on the range — choose it from the list.` }
          let collection: MadeCollection | undefined
          if (newCollection !== undefined) {
            const title = newCollection.trim()
            if (!title) return { ok: false, error: 'A new collection needs a name.' }
            if (title.length > MAX_COLLECTION_NAME) {
              return { ok: false, error: `Keep the collection’s name to ${MAX_COLLECTION_NAME} letters.` }
            }
            const there = collections.find((c) => c.name.toLowerCase() === title.toLowerCase())
            if (there) return { ok: false, error: `${there.name} is already a collection — choose it from the list.` }
            collection = { id: unique(slug(title), (id) => collections.some((c) => c.id === id)), name: title }
            madeCollection = title
          } else {
            collection = collections.find((c) => c.id === collectionId)
            if (!collection) return { ok: false, error: 'Choose the collection, or make a new one.' }
          }
          productId = unique(slug(name), (id) => products.some((p) => p.id === id))
          product = { id: productId, name, ...collectionRecord(collection) }
        }
        if (!productId) return { ok: false, error: 'Choose the product, or make a new one.' }
        if (!size) return { ok: false, error: 'Give the size, like 30ml or Set.' }
        const twin = skus.find(
          (s) => s.productId === productId && s.variant === variant && s.size.toLowerCase() === size.toLowerCase(),
        )
        if (twin) {
          return {
            ok: false,
            error: twin.removed
              ? `${twin.label} was taken off the range — bring it back instead.`
              : `${twin.label} is already on the range.`,
          }
        }
        // A vial is given free and a tester is never sold: neither has a price.
        const priced = variant !== 'vial' && variant !== 'tester'
        entry = {
          skuId: unique(`${productId}-${variant}-${slug(size)}`, (id) => skus.some((s) => s.id === id)),
          ...(product ? { product } : {}),
          productId,
          variant,
          size,
          code: newCodeFor(productId, variant, size),
          retailPriceMYR: priced ? input.retailPriceMYR : 0,
          promotionPriceMYR: priced ? input.promotionPriceMYR : 0,
          ...(priced && promotion2 ? { promotion2MYR: promotion2 } : {}),
          ...(priced && input.canGoFree ? { canGoFree: true } : {}),
          reorderPoint: input.reorderPoint,
          caseSize: input.caseSize,
        }
      }
      const refused = catalogueRefusal({ kind: 'product', id: entry.skuId, doc: entry })
      if (refused) return { ok: false, error: refused }

      const changes: string[] = []
      if (existing) {
        const was = (label: string, a: number | undefined, b: number | undefined) => {
          if ((a ?? 0) !== (b ?? 0)) changes.push(`${label} ${a ? rm(a) : 'none'} → ${b ? rm(b) : 'none'}`)
        }
        was('Retail', existing.retailPriceMYR, entry.retailPriceMYR)
        was('Promotion', existing.promotionPriceMYR, entry.promotionPriceMYR)
        was('Promotion 2', existing.promotion2MYR, entry.promotion2MYR)
        if (Boolean(existing.canGoFree) !== Boolean(entry.canGoFree)) {
          changes.push(entry.canGoFree ? 'Can be given free' : 'No longer given free')
        }
        if (existing.reorderPoint !== entry.reorderPoint) changes.push(`Reorder at ${existing.reorderPoint} → ${entry.reorderPoint}`)
        if (existing.caseSize !== entry.caseSize) changes.push(`Case size ${existing.caseSize} → ${entry.caseSize}`)
        if (changes.length === 0) return { ok: false, error: 'Nothing has been changed.' }
      }

      write([{ kind: 'product', id: entry.skuId, doc: entry }])
      const label = skuLabel(entry.skuId)
      get().record({
        kind: 'product',
        action: existing ? 'product.changed' : 'product.added',
        summary: existing ? `Changed ${label}` : `Added ${label} to the range`,
        entityId: entry.skuId,
        detail: existing
          ? changes.join(' · ')
          : `${madeCollection ? `New collection ${madeCollection} · ` : ''}${
              entry.variant === 'vial'
                ? 'Given free, counted every night'
                : entry.variant === 'tester'
                  ? 'A tester: ordered, never sold or counted'
                  : `Retail ${rm(entry.retailPriceMYR)} · Promotion ${rm(entry.promotionPriceMYR)}${
                      entry.promotion2MYR ? ` · Promotion 2 ${rm(entry.promotion2MYR)}` : ''
                    }`
            }`,
      })
      return { ok: true }
    },

    removeProduct: (skuId) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!can(who.role).canEdit || !can(who.role).manageCatalogue) {
        return { ok: false, error: 'Only Davy, Kelly or Chloe can change the products.' }
      }
      const sku = skuById(skuId)
      if (!sku) return { ok: false, error: 'That product is no longer on the list.' }
      if (sku.removed) return { ok: false, error: `${sku.label} is already off the range.` }
      write([{ kind: 'product', id: skuId, doc: { ...entryOf(sku), removed: true } }])
      get().record({
        kind: 'product',
        action: 'product.removed',
        summary: `Took ${sku.label} off the range`,
        entityId: skuId,
        detail: 'No longer sold, counted or ordered. Every sale, count and order already made keeps it.',
      })
      return { ok: true }
    },

    restoreProduct: (skuId) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!can(who.role).canEdit || !can(who.role).manageCatalogue) {
        return { ok: false, error: 'Only Davy, Kelly or Chloe can change the products.' }
      }
      const sku = skuById(skuId)
      if (!sku) return { ok: false, error: 'That product is no longer on the list.' }
      if (!sku.removed) return { ok: false, error: `${sku.label} is on the range already.` }
      const { removed: _r, ...back } = entryOf(sku)
      void _r
      write([{ kind: 'product', id: skuId, doc: back }])
      get().record({
        kind: 'product',
        action: 'product.restored',
        summary: `Put ${sku.label} back on the range`,
        entityId: skuId,
      })
      return { ok: true }
    },

    saveProductOrder: (skuIds) => {
      const who = me()
      if (!who) return { ok: false, error: 'Sign in again.' }
      if (!can(who.role).canEdit || !can(who.role).manageCatalogue) {
        return { ok: false, error: 'Only Davy, Kelly or Chloe can change the order of the products.' }
      }
      const refused = productOrderRefusal({ kind: 'product_order', id: PRODUCT_ORDER_ID, doc: { skuIds } })
      if (refused) return { ok: false, error: refused }
      const gone = skuIds.find((id) => !skuById(id))
      if (gone) return { ok: false, error: 'A product in that order is no longer on the list. Open Products again.' }
      const before = skus.filter((s) => !s.removed).map((s) => s.id)
      if (before.join() === skuIds.join()) return { ok: false, error: 'Nothing has been changed.' }

      write([{ kind: 'product_order', id: PRODUCT_ORDER_ID, doc: { skuIds } }])
      const moved = movedLines(before, skuIds).map((id) => skuLabel(id))
      get().record({
        kind: 'product',
        action: 'product.order_changed',
        summary: 'Changed the order of the products',
        detail: moved.length
          ? `Moved ${moved.slice(0, 6).join(', ')}${moved.length > 6 ? ` and ${moved.length - 6} more` : ''}`
          : undefined,
      })
      return { ok: true }
    },

    // ── Alerts & housekeeping ────────────────────────────────────────
    markAlertRead: (id) => {
      const alert = get().alerts.find((a) => a.id === id)
      if (!alert || alert.read) return
      const by = getSession()?.personId ?? 'unknown'
      write([{ kind: 'alert_read', id, doc: { id, by, at: new Date().toISOString() } }])
      get().record({
        kind: 'alert',
        action: 'alert.read',
        summary: `Read the alert: ${alert.message}`,
        entityId: id,
        locationId: alert.locationId,
      })
    },

    markAllAlertsRead: () => {
      const unread = get().alerts.filter((a) => !a.read)
      if (unread.length === 0) return
      const by = getSession()?.personId ?? 'unknown'
      const at = new Date().toISOString()
      write(unread.map((a) => ({ kind: 'alert_read' as const, id: a.id, doc: { id: a.id, by, at } })))
      get().record({
        kind: 'alert',
        action: 'alert.read_all',
        summary: `Cleared ${unread.length} ${unread.length === 1 ? 'alert' : 'alerts'}`,
      })
    },

    setTarget: (locationId, month, amountMYR) => {
      const before = get().targets.find((t) => t.locationId === locationId && t.month === month)
      const target: Target = { locationId, month, amountMYR }
      patchDoc('target', `${locationId}::${month}`, target, { locationId })
      get().record({
        kind: 'target',
        action: before ? 'target.changed' : 'target.set',
        summary: `Set the ${month} target for ${locationName(locationId)} to ${rm(amountMYR)}`,
        entityId: `${locationId}::${month}`,
        locationId,
        detail: before ? `Was ${rm(before.amountMYR)}` : undefined,
      })
    },

    clearAllData: async () => {
      const result = await backend().clearAllData(getSessionToken())
      if (result.ok) {
        docs.clear()
        since = undefined
        await get().sync(true)
        backend().notify()
      }
      return result
    },

    // ── Sync ─────────────────────────────────────────────────────────
    applySnapshot: (snapshot, full) => {
      since = new Date(new Date(snapshot.now).getTime() - OVERLAP_MS).toISOString()
      useLastSync.setState({ at: snapshot.now })
      // Most polls bring nothing. Rebuilding anyway handed every screen new
      // arrays, and every screen drew itself again and redid its sums every
      // twenty seconds — most of a second on a phone, with nothing changed
      // (16 November).
      const nothingNew =
        !full && snapshot.docs.length === 0 && !snapshot.people && snapshot.today === get().today
      if (nothingNew) {
        if (get().syncStatus !== 'ready') set({ syncStatus: 'ready' })
        return
      }
      if (full) docs.clear()
      for (const d of snapshot.docs) docs.set(docKey(d.kind, d.id), d)
      if (snapshot.people) people = snapshot.people
      set({
        ...rebuild(snapshot.today),
        syncStatus: 'ready',
      })
    },

    sync: async (full = false) => {
      const token = getSessionToken()
      if (!token) return
      if (inflight) return inflight
      if (get().syncStatus === 'idle') set({ syncStatus: 'loading' })
      inflight = (async () => {
        try {
          const wantFull = full || !since
          const snapshot = await backend().load(token, wantFull ? undefined : since)
          get().applySnapshot(snapshot, wantFull)
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e)
          set((s) => ({
            syncStatus: 'offline',
            lastError: s.syncStatus === 'offline' ? s.lastError : `No connection to the server — ${message}`,
            errorSeq: s.syncStatus === 'offline' ? s.errorSeq : s.errorSeq + 1,
          }))
        } finally {
          inflight = null
        }
      })()
      return inflight
    },

    startSync: () => {
      const b = backend()
      void get().sync(true)
      // Another device's write is a reason to fetch what changed, once there
      // is a copy here to change. Until the first full load lands, the timer
      // and the focus check try it again. Every device hears the signal at the
      // same moment, so retrying on it sent every device still waiting back to
      // the server together, to be turned away together (16 November).
      const stopSignal = b.onChange(() => {
        if (since) void get().sync()
      })
      const timer = setInterval(() => void get().sync(), POLL_MS)
      const onFocus = () => {
        if (document.visibilityState === 'visible') void get().sync()
      }
      document.addEventListener('visibilitychange', onFocus)
      window.addEventListener('focus', onFocus)
      window.addEventListener('online', onFocus)
      return () => {
        stopSignal()
        clearInterval(timer)
        document.removeEventListener('visibilitychange', onFocus)
        window.removeEventListener('focus', onFocus)
        window.removeEventListener('online', onFocus)
      }
    },

    clearSession: () => {
      docs.clear()
      applyCatalogue([])
      since = undefined
      useLastSync.setState({ at: null })
      set({ ...empty(), unfiledLines: {}, syncStatus: 'idle' })
    },

    resetDemo: (today = DEMO_TODAY) => {
      const lb = localBackend()
      if (!lb) return
      lb.seed(today)
      since = undefined
      const token = getSessionToken()
      if (token) get().applySnapshot(lb.loadSync(token), true)
      else set({ ...empty(), today, unfiledLines: {} })
    },
  }
})

export const useToday = () => useData((s) => s.today)
export const useAlerts = (): Alert[] => useData((s) => s.alerts)
