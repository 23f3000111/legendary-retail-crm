import { useMemo, useState } from 'react'
import { Panel, PanelBody, PanelHeader, Rule } from '../../components/ui/Panel'
import { Button, IconButton } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { Field, NumberInput, SegmentedControl, Select, TextArea } from '../../components/ui/Field'
import { Modal } from '../../components/ui/Modal'
import { Notice } from '../../components/ui/Notice'
import { StatTile } from '../../components/ui/StatTile'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { Icon } from '../../components/ui/icons'
import { OrderableOptions } from '../../components/po/OrderableOptions'
import { useData } from '../../store/useData'
import { useCurrentUser } from '../../store/useAuth'
import { useToasts } from '../../components/ui/Toast'
import { partnersIn } from '../../store/selectors'
import { selectWarehouseHistory, selectWarehouseStock, sentAt, type WarehouseEvent, type WarehouseRow } from '../../store/warehouse'
import { NOTE_MAX, WAREHOUSE_KEEPERS, WAREHOUSE_REASON_LABEL, WAREHOUSE_REASONS } from '../../lib/warehouse'
import { can } from '../../data/people'
import { locationName } from '../../data/locations'
import { skuById } from '../../data/products'
import { formatTimestamp, monthKey, todayInMalaysia } from '../../lib/dates'
import { num } from '../../lib/format'
import type { WarehouseReason } from '../../data/types'

/**
 * The warehouse's own stock (16 December: "warehouse should also have feature
 * to manually edit the products … because online sales data is not connected
 * to this CRM … addition and minus both").
 *
 * Every product on the range, testers and vials too. A count sets a product's
 * figure; store orders come off by themselves when the warehouse sends them;
 * everything else — e-commerce, dealers, consignment, stock arriving — is
 * recorded here with a reason. Nothing recorded is changed or deleted: a
 * mistake is put right with a correction. The warehouse team, Kelly and Davy
 * record; Chloe and the Director read. Units only, never money (Q35).
 */
export function WarehouseStock() {
  const data = useData()
  const user = useCurrentUser()
  const keeps = Boolean(user && can(user.role).canEdit && WAREHOUSE_KEEPERS.includes(user.role))
  const rows = useMemo(() => selectWarehouseStock(data), [data])
  const [counting, setCounting] = useState(false)
  const [recording, setRecording] = useState(false)
  const [item, setItem] = useState<WarehouseRow | null>(null)

  const counted = rows.filter((r) => r.counted)
  const units = counted.reduce((a, r) => a + r.onHand, 0)
  const thisMonth = monthKey(data.today)
  const inMonth = (iso: string) => todayInMalaysia(new Date(iso)).slice(0, 7) === thisMonth
  const online = (data.warehouseMoves ?? [])
    .filter((m) => m.reason === 'ecommerce' && inMonth(m.at))
    .reduce((a, m) => a - m.qty, 0)
  const toStores = data.purchaseOrders
    .filter((po) => {
      const at = sentAt(po)
      return at ? inMonth(at) : false
    })
    .reduce((a, po) => a + po.lines.reduce((s, l) => s + (l.qtyShipped ?? l.qtyApproved ?? l.qtyRequested), 0), 0)

  const columns: Column<WarehouseRow>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <>
          <p className="text-[13px] leading-tight text-ink">{r.label}</p>
          <p className="readout text-[10.5px] text-ink-3">{r.code}</p>
        </>
      ),
    },
    {
      key: 'onHand',
      header: 'In the warehouse',
      align: 'right',
      width: '130px',
      render: (r) =>
        r.counted ? (
          <span className="readout text-[13px] font-semibold text-ink">{num(r.onHand)}</span>
        ) : (
          <Badge tone="warn">Not counted</Badge>
        ),
    },
    {
      key: 'since',
      header: 'Since the count',
      align: 'right',
      width: '130px',
      render: (r) =>
        r.counted && (r.cameIn || r.wentOut) ? (
          <span className="readout text-[12px] text-ink-2">
            {r.cameIn ? <span className="text-good">+{num(r.cameIn)}</span> : null}
            {r.cameIn && r.wentOut ? ' ' : null}
            {r.wentOut ? <span className="text-critical">−{num(r.wentOut)}</span> : null}
          </span>
        ) : (
          <span className="text-[12px] text-ink-3">—</span>
        ),
    },
    {
      key: 'countedAt',
      header: 'Counted',
      // Right, like the figures beside it: the headers carry no padding of their own.
      align: 'right',
      width: '170px',
      render: (r) =>
        r.countedAt ? (
          <span className="text-[12px] text-ink-2">
            {formatTimestamp(r.countedAt)}
            <span className="block text-[11px] text-ink-3">{r.countedBy}</span>
          </span>
        ) : (
          <span className="text-[12px] text-ink-3">—</span>
        ),
    },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Warehouse</p>
          <h1 className="page-title mt-1">Warehouse stock</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-ink-2">
            What is in the warehouse, product by product. Store orders come off by themselves when they are sent; record
            everything else that comes in or goes out here — e-commerce sales, dealers, consignment, new stock.
          </p>
        </div>
        {keeps && !counting && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon="clipboard" onClick={() => setCounting(true)}>
              Count
            </Button>
            <Button variant="primary" icon="plus" onClick={() => setRecording(true)}>
              Record stock in or out
            </Button>
          </div>
        )}
      </div>

      {counted.length === 0 && !counting && (
        <Notice tone="warn" icon="alert">
          <b>Nothing has been counted at the warehouse yet.</b> Count every product once to start: until a product is
          counted it has no figure, whatever is recorded for it.{keeps ? ' Press Count, type what is on the shelf, and save.' : ''}
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="In the warehouse" value={units} format={(n) => num(Math.round(n))} footnote="units, of what is counted" tone="teal" icon="box" />
        <StatTile label="Products counted" value={counted.length} format={(n) => `${Math.round(n)} of ${rows.length}`} tone="plain" icon="clipboard" />
        <StatTile label="E-commerce this month" value={online} format={(n) => num(Math.round(n))} footnote="units recorded" tone="plain" icon="wallet" />
        <StatTile label="Sent to stores this month" value={toStores} format={(n) => num(Math.round(n))} footnote="units, on their orders" tone="plain" icon="truck" />
      </div>

      {counting ? (
        <CountPanel rows={rows} onDone={() => setCounting(false)} />
      ) : (
        <Panel>
          <PanelHeader
            eyebrow="Every product"
            title={`${num(rows.length)} products`}
            meta="Tap a product to see every count, everything recorded and every store order sent."
          />
          <Rule />
          <PanelBody>
            <DataTable columns={columns} rows={rows} rowKey={(r) => r.skuId} onRowClick={setItem} dense />
          </PanelBody>
        </Panel>
      )}

      {keeps && <RecordForm open={recording} rows={rows} onClose={() => setRecording(false)} />}

      <Modal
        open={item !== null}
        onClose={() => setItem(null)}
        title={item?.label ?? ''}
        subtitle={item ? `${item.code} · ${item.counted ? `${num(item.onHand)} in the warehouse` : 'not counted at the warehouse yet'}` : undefined}
        width="max-w-lg"
      >
        {item && <ItemHistory row={item} />}
      </Modal>
    </div>
  )
}

/** One product: its figure, and everything that made it, newest first. */
function ItemHistory({ row }: { row: WarehouseRow }) {
  const data = useData()
  const history = useMemo(() => selectWarehouseHistory(data, row.skuId), [data, row.skuId])
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <p className="eyebrow mb-1">In the warehouse</p>
          <p className="readout text-[17px] font-semibold text-ink">{row.counted ? num(row.onHand) : '—'}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <p className="eyebrow mb-1">Came in since</p>
          <p className="readout text-[17px] font-semibold text-good">+{num(row.cameIn)}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <p className="eyebrow mb-1">Went out since</p>
          <p className="readout text-[17px] font-semibold text-critical">−{num(row.wentOut)}</p>
        </div>
      </div>
      <p className="text-[12px] text-ink-3">
        {row.counted
          ? `Counted ${formatTimestamp(row.countedAt!)} by ${row.countedBy}; since then, what came in and went out — store orders included.`
          : 'Not counted yet: what is recorded is kept, but only a count says what is on the shelf.'}
      </p>
      {history.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-ink-3">Nothing recorded for it yet.</p>
      ) : (
        <ol className="max-h-[320px] space-y-1 overflow-y-auto">
          {history.map((e, i) => (
            <li
              key={`${e.at}-${i}`}
              className={`flex items-start gap-3 rounded-lg px-2 py-1.5 odd:bg-surface-2 ${e.inFigure ? '' : 'opacity-60'}`}
            >
              <span className="readout w-[92px] shrink-0 text-[11.5px] text-ink-3">{formatTimestamp(e.at)}</span>
              <span className="min-w-0 flex-1 text-[12.5px] text-ink-2">
                {describe(e)}
                {e.by && <span className="block text-[11px] text-ink-3">{e.by}{!e.inFigure && e.kind !== 'counted' ? ' · before the count' : ''}</span>}
              </span>
              <span
                className={`readout shrink-0 text-[12.5px] font-semibold ${
                  e.change > 0 ? 'text-good' : e.change < 0 ? 'text-critical' : 'text-ink-3'
                }`}
              >
                {e.kind === 'counted' ? num(e.counted ?? 0) : e.change > 0 ? `+${num(e.change)}` : `−${num(-e.change)}`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

const describe = (e: WarehouseEvent): string => {
  if (e.kind === 'counted') return `Counted${e.note ? ` · ${e.note}` : ''}`
  if (e.kind === 'sent') return `Sent to ${locationName(e.locationId ?? '')} · ${e.poId}`
  const where = e.partnerId ? ` · ${locationName(e.partnerId)}` : ''
  return `${WAREHOUSE_REASON_LABEL[e.reason ?? 'correction']}${where}${e.note ? ` · ${e.note}` : ''}`
}

/**
 * The count: a box for every product, empty to start, so every figure saved is
 * one somebody typed. A box left empty is not counted this time, and keeps its
 * figure.
 */
function CountPanel({ rows, onDone }: { rows: WarehouseRow[]; onDone: () => void }) {
  const countWarehouse = useData((s) => s.countWarehouse)
  const push = useToasts((s) => s.push)
  const [boxes, setBoxes] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const typed = rows.filter((r) => (boxes[r.skuId] ?? '').trim() !== '')

  const save = () => {
    setError(null)
    const bad = typed.find((r) => !(Number.isInteger(Number(boxes[r.skuId])) && Number(boxes[r.skuId]) >= 0))
    if (bad) return setError(`${bad.label} needs a whole number, 0 or more.`)
    const result = countWarehouse({
      counts: typed.map((r) => ({ skuId: r.skuId, counted: Number(boxes[r.skuId]) })),
      note,
    })
    if (!result.ok) return setError(result.error ?? 'That count could not be saved.')
    push(`Counted ${typed.length} ${typed.length === 1 ? 'product' : 'products'} at the warehouse`, 'good')
    onDone()
  }

  return (
    <>
      <Panel>
        <PanelHeader
          eyebrow="Count the warehouse"
          title="Type what is on the shelf"
          meta="Every box starts empty. Count each product and type what you find; a box left empty is not counted this time and keeps its figure."
          action={<Badge tone={typed.length ? 'active' : 'neutral'}>{typed.length} typed</Badge>}
        />
        <Rule />
        <PanelBody className="space-y-1.5 pb-28">
          {rows.map((r) => (
            <div key={r.skuId} className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] leading-tight text-ink">{r.label}</p>
                <p className="mt-0.5 text-[11px] text-ink-3">
                  <span className="readout">{r.code}</span>
                  {' · '}
                  {r.counted ? `${num(r.onHand)} on record` : 'not counted yet'}
                </p>
              </div>
              <div className="w-[96px] shrink-0">
                <NumberInput
                  aria-label={`On the shelf: ${r.label}`}
                  min={0}
                  step={1}
                  className="text-right"
                  value={boxes[r.skuId] ?? ''}
                  onChange={(e) => setBoxes((b) => ({ ...b, [r.skuId]: e.target.value }))}
                />
              </div>
            </div>
          ))}
          <Field label="Note (optional)" hint="Who counted, or anything worth knowing." className="pt-3">
            <TextArea value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="Year-end count, two of us." />
          </Field>
        </PanelBody>
      </Panel>

      {/* Pinned to the window: the page body clips sideways, so sticky never takes hold. */}
      <div className="fixed inset-x-4 bottom-2 z-30 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface/95 px-4 py-3 shadow-lift backdrop-blur sm:inset-x-6 sm:bottom-12">
        <p className="min-w-0 flex-1 text-[12.5px] text-ink-2">
          {error ? (
            <span className="flex items-start gap-2 text-critical">
              <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </span>
          ) : typed.length ? (
            `${typed.length} ${typed.length === 1 ? 'product' : 'products'} to save.`
          ) : (
            'Type what is on the shelf, then save.'
          )}
        </p>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" icon="check" disabled={typed.length === 0} onClick={save}>
          Save the count
        </Button>
      </div>
    </>
  )
}

interface Line {
  skuId: string
  qty: string
}

/** Stock in or out that the CRM cannot see for itself: one reason, one or more products. */
function RecordForm({ open, rows, onClose }: { open: boolean; rows: WarehouseRow[]; onClose: () => void }) {
  const recordWarehouse = useData((s) => s.recordWarehouse)
  const push = useToasts((s) => s.push)
  const [reason, setReason] = useState<Exclude<WarehouseReason, 'count'>>('ecommerce')
  const [direction, setDirection] = useState<'add' | 'take'>('take')
  const [partnerId, setPartnerId] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [adding, setAdding] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const kind = WAREHOUSE_REASONS.find((r) => r.reason === reason)!
  const partnerChannel = reason === 'dealer' || reason === 'consignment' ? reason : null
  const figure = new Map(rows.map((r) => [r.skuId, r]))

  const reset = () => {
    setReason('ecommerce')
    setDirection('take')
    setPartnerId('')
    setLines([])
    setAdding('')
    setNote('')
    setError(null)
  }
  const close = () => {
    reset()
    onClose()
  }
  const add = (skuId: string) => {
    if (!skuId) return
    setLines((ls) => (ls.some((l) => l.skuId === skuId) ? ls : [...ls, { skuId, qty: '1' }]))
    setAdding('')
  }

  const save = () => {
    setError(null)
    const sent = lines.map((l) => ({ skuId: l.skuId, qty: Number(l.qty) }))
    const result = recordWarehouse({
      reason,
      lines: sent,
      ...(kind.sign === 0 ? { direction: direction === 'add' ? 1 : -1 } : {}),
      ...(partnerChannel ? { partnerId } : {}),
      note,
    })
    if (!result.ok) return setError(result.error ?? 'That could not be saved.')
    const units = sent.reduce((a, l) => a + l.qty, 0)
    push(`${kind.label} recorded — ${num(units)} ${units === 1 ? 'unit' : 'units'}`, 'good')
    close()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Record stock in or out"
      subtitle="Store orders come off by themselves when they are sent. This is for everything else."
      width="max-w-xl"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" icon="check" disabled={lines.length === 0} onClick={save}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="What happened" hint={kind.hint}>
          <Select
            aria-label="What happened"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value as Exclude<WarehouseReason, 'count'>)
              setPartnerId('')
            }}
          >
            {WAREHOUSE_REASONS.map((r) => (
              <option key={r.reason} value={r.reason}>
                {r.label} ({r.sign === 1 ? 'adds' : r.sign === -1 ? 'takes off' : 'adds or takes off'})
              </option>
            ))}
          </Select>
        </Field>

        {kind.sign === 0 && (
          <SegmentedControl
            options={[
              { value: 'take', label: 'Take off the figure' },
              { value: 'add', label: 'Add to the figure' },
            ]}
            value={direction}
            onChange={setDirection}
          />
        )}

        {partnerChannel && (
          <Field label={partnerChannel === 'dealer' ? 'Which dealer' : 'Which consignment partner'}>
            <Select aria-label="Partner" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">Choose…</option>
              {partnersIn(partnerChannel).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <Field label="Add a product">
          <Select aria-label="Add a product" value={adding} onChange={(e) => add(e.target.value)}>
            <option value="">Choose a product…</option>
            <OrderableOptions />
          </Select>
        </Field>

        {lines.length > 0 && (
          <ul className="space-y-2">
            {lines.map((l) => {
              const row = figure.get(l.skuId)
              return (
                <li key={l.skuId} className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] leading-tight text-ink">{skuById(l.skuId)?.label ?? l.skuId}</p>
                    <p className="mt-0.5 text-[11px] text-ink-3">
                      {row?.counted ? `${num(row.onHand)} in the warehouse` : 'not counted at the warehouse yet'}
                    </p>
                  </div>
                  <div className="w-[88px] shrink-0">
                    <NumberInput
                      aria-label={`Units: ${skuById(l.skuId)?.label ?? l.skuId}`}
                      min={1}
                      step={1}
                      className="text-right"
                      value={l.qty}
                      onChange={(e) => setLines((ls) => ls.map((x) => (x.skuId === l.skuId ? { ...x, qty: e.target.value } : x)))}
                    />
                  </div>
                  <IconButton
                    name="x"
                    label={`Take ${skuById(l.skuId)?.label ?? l.skuId} off`}
                    onClick={() => setLines((ls) => ls.filter((x) => x.skuId !== l.skuId))}
                  />
                </li>
              )
            })}
          </ul>
        )}

        <Field label="Note (optional)" hint="The order number, or anything worth knowing.">
          <TextArea
            value={note}
            maxLength={NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            placeholder={reason === 'ecommerce' ? 'Shopee 2412-0099' : ''}
          />
        </Field>

        {error && (
          <p className="flex items-start gap-2 rounded-xl border border-critical/25 bg-critical/6 px-3 py-2 text-[12.5px] text-critical">
            <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
