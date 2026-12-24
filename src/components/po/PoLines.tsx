import { Badge } from '../ui/Badge'
import { LockedBadge } from '../ProductLock'
import { priceOf, skuById } from '../../data/products'
import { basisOf } from '../../data/locations'
import { num, rm } from '../../lib/format'
import { formatDateShort } from '../../lib/dates'
import { effectiveQty } from '../../lib/po-machine'
import type { DateStr, PoLine, PurchaseOrder } from '../../data/types'

/** The store's count when it sent the order, for Davy, Kelly and Chloe (Revision 10). */
export type OnHandAtOrder = { day: DateStr; counts: Map<string, number> } | null

/**
 * Order lines. Requested, approved and shipped sit side by side so a trimmed
 * quantity is visible as a difference rather than hidden behind a single total.
 *
 * On a phone the table becomes a stack of cards. The client reported that this
 * table could not be swiped sideways on a phone, and they were right that it
 * was unusable — but a five-column table on a 390px screen is the wrong shape
 * even when the swipe works. Below `sm` each line gets its own card and there
 * is nothing to swipe; from `sm` up it is the table it always was.
 *
 * With `onHand`, an On hand column shows what the store had of each line when
 * it sent the order (Revision 10), for whoever approves it. Until it is
 * approved, a line locked since is marked (24 December).
 */
export function PoLines({ po, onHand }: { po: PurchaseOrder; onHand?: OnHandAtOrder }) {
  const showOnHand = onHand !== undefined
  const had = (skuId: string) => {
    const n = onHand?.counts.get(skuId)
    return n === undefined ? '—' : num(n)
  }
  const onHandHeader = onHand ? `On hand · ${formatDateShort(onHand.day)}` : 'On hand'
  const showApproved = po.lines.some((l) => l.qtyApproved !== null)
  const showShipped = po.lines.some((l) => l.qtyShipped !== null)
  const trimmedAny = po.lines.some(
    (l) => l.qtyApproved !== null && l.qtyApproved < l.qtyRequested,
  )

  const undecided = po.status === 'draft' || po.status === 'submitted' || po.status === 'rejected'

  const valueOf = (l: PoLine) => effectiveQty(l) * priceOf(skuById(l.skuId), basisOf(po.locationId))

  return (
    <div>
      {/* ── Phone: one card per line ──────────────────────────────────── */}
      <ul className="space-y-2 sm:hidden">
        {po.lines.map((l) => {
          const sku = skuById(l.skuId)
          const trimmed = l.qtyApproved !== null && l.qtyApproved < l.qtyRequested
          return (
            <li
              key={l.skuId}
              className="rounded-xl border border-line bg-surface-2 px-3.5 py-3"
            >
              <p className="text-[13.5px] leading-tight text-ink">{sku?.label ?? l.skuId}</p>
              <p className="readout text-[10.5px] text-ink-3">{sku?.code}</p>
              {undecided && sku?.lock && (
                <p className="mt-1.5">
                  <LockedBadge />
                </p>
              )}

              <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                {showOnHand && (
                  <div>
                    <dt className="eyebrow">{onHandHeader}</dt>
                    <dd className="readout text-[13px] text-ink-2">{had(l.skuId)}</dd>
                  </div>
                )}
                <div>
                  <dt className="eyebrow">Requested</dt>
                  <dd className="readout text-[13px] text-ink-2">{num(l.qtyRequested)}</dd>
                </div>
                {showApproved && (
                  <div>
                    <dt className="eyebrow">Approved</dt>
                    <dd
                      className={`readout text-[13px] ${
                        l.qtyApproved === null
                          ? 'text-ink-3'
                          : trimmed
                            ? 'text-warn'
                            : 'text-ink'
                      }`}
                    >
                      {l.qtyApproved === null ? '—' : num(l.qtyApproved)}
                    </dd>
                  </div>
                )}
                {showShipped && (
                  <div>
                    <dt className="eyebrow">Shipped</dt>
                    <dd className="readout text-[13px] text-ink">
                      {l.qtyShipped === null ? '—' : num(l.qtyShipped)}
                    </dd>
                  </div>
                )}
                <div className="ml-auto text-right">
                  <dt className="eyebrow">Value</dt>
                  <dd className="readout text-[13px] font-semibold text-ink">{rm(valueOf(l))}</dd>
                </div>
              </dl>
            </li>
          )
        })}
      </ul>

      {/* ── From sm up: the table ─────────────────────────────────────── */}
      <div className="hidden sm:block">
        <div className="scroll-x">
          <table className="w-full min-w-[460px] border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="pb-2 text-left text-[10px] uppercase tracking-wide2 text-ink-3">
                  SKU
                </th>
                {showOnHand && (
                  <th
                    scope="col"
                    className="pb-2 text-right text-[10px] uppercase tracking-wide2 text-ink-3"
                    title="What the store had on its shelf when it sent the order: its last count before then."
                  >
                    {onHandHeader}
                  </th>
                )}
                <th scope="col" className="pb-2 text-right text-[10px] uppercase tracking-wide2 text-ink-3">
                  Requested
                </th>
                {showApproved && (
                  <th scope="col" className="pb-2 text-right text-[10px] uppercase tracking-wide2 text-ink-3">
                    Approved
                  </th>
                )}
                {showShipped && (
                  <th scope="col" className="pb-2 text-right text-[10px] uppercase tracking-wide2 text-ink-3">
                    Shipped
                  </th>
                )}
                <th scope="col" className="pb-2 text-right text-[10px] uppercase tracking-wide2 text-ink-3">
                  Value
                </th>
              </tr>
            </thead>
            <tbody>
              {po.lines.map((l) => {
                const sku = skuById(l.skuId)
                const trimmed = l.qtyApproved !== null && l.qtyApproved < l.qtyRequested
                return (
                  <tr key={l.skuId} className="border-b border-line/60 last:border-0">
                    <td className="py-2.5">
                      <p className="flex flex-wrap items-center gap-2 text-[13px] leading-tight text-ink">
                        {sku?.label ?? l.skuId}
                        {undecided && sku?.lock && <LockedBadge />}
                      </p>
                      <p className="font-mono text-[10.5px] text-ink-3">{sku?.code}</p>
                    </td>
                    {showOnHand && (
                      <td className="tnum py-2.5 text-right font-mono text-[13px] text-ink-2">{had(l.skuId)}</td>
                    )}
                    <td className="tnum py-2.5 text-right font-mono text-[13px] text-ink-2">
                      {num(l.qtyRequested)}
                    </td>
                    {showApproved && (
                      <td className="tnum py-2.5 text-right font-mono text-[13px]">
                        {l.qtyApproved === null ? (
                          <span className="text-ink-3">—</span>
                        ) : trimmed ? (
                          <span className="text-warn">{num(l.qtyApproved)}</span>
                        ) : (
                          <span className="text-ink">{num(l.qtyApproved)}</span>
                        )}
                      </td>
                    )}
                    {showShipped && (
                      <td className="tnum py-2.5 text-right font-mono text-[13px] text-ink">
                        {l.qtyShipped === null ? (
                          <span className="text-ink-3">—</span>
                        ) : (
                          num(l.qtyShipped)
                        )}
                      </td>
                    )}
                    <td className="tnum py-2.5 text-right font-mono text-[13px] text-ink">
                      {rm(valueOf(l))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showOnHand && !onHand && (
        <p className="mt-3 text-[11.5px] text-ink-3">On hand: this store had not filed a count before it sent the order.</p>
      )}

      {trimmedAny && (
        <p className="mt-3">
          <Badge tone="warn" icon="alert">
            One or more lines were trimmed at approval. There is no back-order — the store
            re-requests what it still needs.
          </Badge>
        </p>
      )}
    </div>
  )
}
