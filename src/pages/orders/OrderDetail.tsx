import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Panel, PanelBody, PanelHeader, Rule } from '../../components/ui/Panel'
import { Button } from '../../components/ui/Button'
import { Badge, StatusChip } from '../../components/ui/Badge'
import { Field, NumberInput, TextArea } from '../../components/ui/Field'
import { Modal } from '../../components/ui/Modal'
import { EmptyState } from '../../components/ui/DataTable'
import { Icon } from '../../components/ui/icons'
import { PoTimeline } from '../../components/po/PoTimeline'
import { PoLines } from '../../components/po/PoLines'
import { OrderEditor } from '../../components/po/OrderEditor'
import { useData } from '../../store/useData'
import { useCan, useCurrentUser } from '../../store/useAuth'
import { useToasts } from '../../components/ui/Toast'
import { poUnits, poValue, selectOnHandAtOrder } from '../../store/selectors'
import { availableTransitions, canClearAccounts, isApproverNote, STATUS_LABEL, STATUS_OWNER } from '../../lib/po-machine'
import { orderEditMode } from '../../lib/editing'
import { locationById, CHANNEL_LABEL } from '../../data/locations'
import { skuById } from '../../data/products'
import { formatDateShort, formatTimestamp } from '../../lib/dates'
import { num, rm } from '../../lib/format'
import type { PoStatus } from '../../data/types'

/**
 * One order, everything about it.
 *
 * Which buttons appear is decided entirely by the state machine and the signed-in
 * role, so this screen cannot offer a move the workflow does not allow — and a
 * read-only sign-in sees no buttons at all.
 *
 * An order can be changed while it waits for Kelly, and changed and sent again
 * after she turns it down (`lib/editing.ts`). Kelly can trim quantities as she
 * approves, and the warehouse can pack short — each box starts at the figure
 * before it, so only a difference is typed.
 */
export function OrderDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const user = useCurrentUser()
  const capability = useCan()
  const po = useData((s) => s.purchaseOrders.find((p) => p.id === id))
  const closings = useData((s) => s.closings)
  const transitionPo = useData((s) => s.transitionPo)
  const clearAccounts = useData((s) => s.clearAccounts)
  const editPurchaseOrder = useData((s) => s.editPurchaseOrder)
  const push = useToasts((s) => s.push)

  const [pending, setPending] = useState<{ to: PoStatus; label: string } | null>(null)
  const [note, setNote] = useState('')
  // The text in each box, so one can be cleared and retyped.
  const [qty, setQty] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deleteDraftOrder = useData((s) => s.deleteDraftOrder)
  // The warehouse folds every note but Kelly's away, and the choice stays on
  // the device (16 November).
  const [hideOthers, setHideOthers] = useState(() => {
    try {
      return localStorage.getItem('lgd.hideOtherNotes') === '1'
    } catch {
      return false
    }
  })
  const toggleNotes = () =>
    setHideOthers((v) => {
      try {
        localStorage.setItem('lgd.hideOtherNotes', v ? '0' : '1')
      } catch {
        // Nothing to keep it in: it lasts as long as the page.
      }
      return !v
    })
  // What the store had of each line when it sent the order: for Davy, Kelly,
  // Chloe and the founder (Revision 10).
  const seesStock = Boolean(user && ['md', 'ops', 'pa', 'director'].includes(user.role))
  const onHand = useMemo(
    () => (po && seesStock ? selectOnHandAtOrder({ closings }, po) : null),
    [po, closings, seesStock],
  )

  if (!po || !user) {
    return (
      <Panel>
        <EmptyState
          icon="doc"
          title="That order is not here"
          body="It may have been cleared, or the link is out of date. Head back to the list to pick another."
          action={<Button onClick={() => navigate(-1)}>Go back</Button>}
        />
      </Panel>
    )
  }

  const location = locationById(po.locationId)
  const moves = capability.canEdit ? availableTransitions(po, user.role) : []
  const hasApproverNote = po.events.some(isApproverNote)
  const hasOtherNotes = Boolean(po.notes?.trim()) || po.events.some((e) => e.note?.trim() && !isApproverNote(e))
  // Finance's move sits beside the chain: it is offered whenever the order has
  // been approved and not yet cleared, whatever the warehouse has done since.
  const canClear = capability.canEdit && canClearAccounts(po, user.role)
  const editMode = orderEditMode(user, user.locationId, po)
  /** Quantities are asked for when Kelly approves and when the warehouse packs. */
  const asksQty = pending?.to === 'approved' || pending?.to === 'packed'

  const openMove = (to: PoStatus, label: string) => {
    setPending({ to, label })
    setNote('')
    setError(null)
    setQty(Object.fromEntries(po.lines.map((l) => [l.skuId, String(l.qtyApproved ?? l.qtyRequested)])))
  }

  const confirm = () => {
    if (!pending) return
    if (pending.to === 'accounts_cleared') {
      const result = clearAccounts({ poId: po.id, actor: user.name, role: user.role, note: note.trim() || undefined })
      if (!result.ok) return setError(result.error ?? 'That move is not allowed.')
      push(`${po.id} cleared`, 'good')
      setPending(null)
      return
    }
    let counts: Record<string, number> | undefined
    if (asksQty) {
      const blank = po.lines.find((l) => qty[l.skuId] === '' || !(Number(qty[l.skuId]) >= 0))
      if (blank) return setError(`Type a number for ${skuById(blank.skuId)?.label ?? blank.skuId} — 0 leaves it out.`)
      counts = Object.fromEntries(po.lines.map((l) => [l.skuId, Math.floor(Number(qty[l.skuId]))]))
    }
    const result = transitionPo({
      poId: po.id,
      to: pending.to,
      actor: user.name,
      role: user.role,
      note: note.trim() || undefined,
      approvedQty: pending.to === 'approved' ? counts : undefined,
      packedQty: pending.to === 'packed' ? counts : undefined,
    })
    if (!result.ok) {
      setError(result.error ?? 'That move is not allowed.')
      return
    }
    const said: Partial<Record<PoStatus, string>> = {
      submitted: `${po.id} sent to HQ`,
      approved: `${po.id} approved`,
      rejected: `${po.id} rejected`,
      accounts_cleared: `${po.id} cleared for picking`,
      packed: `${po.id} marked packed`,
      in_transit: `${po.id} dispatched`,
      received: `${po.id} confirmed received`,
    }
    push(said[pending.to] ?? `${po.id} updated`, pending.to === 'rejected' ? 'critical' : 'good')
    setPending(null)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" icon="chevronLeft" onClick={() => navigate(-1)}>
          Back
        </Button>
        <h1 className="readout font-display text-[22px] font-bold">{po.id}</h1>
        <StatusChip status={po.status} />
        {po.priority === 'urgent' && (
          <Badge tone="critical" icon="alert">
            Urgent
          </Badge>
        )}
        {po.status === 'draft' ? (
          <span className="text-[12px] text-ink-3">Not sent yet — only your store can see it</span>
        ) : (
          po.status !== 'received' &&
          po.status !== 'rejected' && (
            <span className="text-[12px] text-ink-3">
              Waiting on <span className="text-ink-2">{STATUS_OWNER[po.status]}</span>
            </span>
          )
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {editMode === 'edit' && (
            <Button variant="secondary" size="sm" icon="pencil" onClick={() => setChanging(true)}>
              {po.status === 'draft' ? 'Change draft' : 'Change order'}
            </Button>
          )}
          {po.status === 'draft' && editMode === 'edit' && (
            <Button variant="danger" size="sm" icon="x" onClick={() => setDeleting(true)}>
              Delete draft
            </Button>
          )}
          {editMode === 'resend' && (
            <Button variant="primary" size="sm" icon="pencil" onClick={() => setChanging(true)}>
              Change and send again
            </Button>
          )}
          {moves.map((m) => (
            <Button
              key={m.to}
              variant={m.to === 'rejected' ? 'danger' : 'primary'}
              size="sm"
              onClick={() => openMove(m.to, m.label)}
            >
              {m.label}
            </Button>
          ))}
          {canClear && (
            <Button size="sm" variant="primary" icon="wallet" onClick={() => openMove('accounts_cleared', 'Clear for accounts')}>
              Clear for accounts
            </Button>
          )}
          {po.financeClearedAt && (
            <Badge tone="active" icon="check">
              Cleared by Finance
            </Badge>
          )}
          {!capability.canEdit && (
            <Badge tone="neutral" icon="alert">
              View only
            </Badge>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Panel>
            <PanelHeader
              eyebrow="Order lines"
              title={`${num(poUnits(po))} units across ${po.lines.length} products`}
              meta={`Raised by ${po.createdBy} · ${formatTimestamp(po.createdAt)}${
                po.editedBy && po.editedAt ? ` · changed by ${po.editedBy} at ${formatTimestamp(po.editedAt)}` : ''
              }`}
            />
            <Rule />
            <PanelBody>
              <PoLines po={po} onHand={seesStock ? onHand : undefined} />
            </PanelBody>
          </Panel>

          {po.notes && (
            <Panel>
              <PanelHeader
                eyebrow="Note from the store"
                title="Why they asked"
                action={
                  hideOthers ? (
                    <Button size="sm" variant="ghost" onClick={toggleNotes}>
                      Show
                    </Button>
                  ) : undefined
                }
              />
              {!hideOthers && (
                <>
                  <Rule />
                  <PanelBody>
                    <p className="whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{po.notes}</p>
                  </PanelBody>
                </>
              )}
            </Panel>
          )}

          <Panel>
            <PanelHeader eyebrow="Destination" title={location?.name ?? po.locationId} />
            <Rule />
            <PanelBody className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                { label: 'Channel', value: location ? CHANNEL_LABEL[location.channel] : '—' },
                { label: 'Region', value: location?.region ?? '—' },
                { label: 'Store code', value: location?.code ?? '—' },
                { label: 'Value', value: rm(poValue(po)) },
              ].map((f) => (
                <div key={f.label}>
                  <p className="eyebrow">{f.label}</p>
                  <p className="readout mt-1 text-[13.5px] text-ink">{f.value}</p>
                </div>
              ))}
            </PanelBody>
          </Panel>
        </div>

        <Panel className="h-fit">
          <PanelHeader
            eyebrow="Lifecycle"
            title="Where this order has been"
            meta={hasApproverNote ? 'Notes from Kelly or Davy are in green: the ones to follow.' : undefined}
            action={
              hasOtherNotes ? (
                <Button size="sm" variant={hideOthers ? 'secondary' : 'ghost'} onClick={toggleNotes}>
                  {hideOthers ? 'Show every note' : 'Hide other notes'}
                </Button>
              ) : undefined
            }
          />
          <Rule />
          <PanelBody>
            <PoTimeline po={po} hideOthers={hideOthers} />
          </PanelBody>
        </Panel>
      </div>

      <OrderEditor
        open={changing}
        onClose={() => setChanging(false)}
        po={po}
        resend={editMode === 'resend'}
        draft={po.status === 'draft'}
        forApprover={capability.approvePurchaseOrders}
        onSave={(changes) => {
          const result = editPurchaseOrder({ poId: po.id, ...changes })
          if (result.ok) push(editMode === 'resend' ? `${po.id} sent to Kelly again` : `${po.id} changed`, 'good')
          return result
        }}
      />

      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete the draft ${po.id}?`}
        subtitle="It has not been sent, so nobody else has seen it. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleting(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon="x"
              onClick={() => {
                const result = deleteDraftOrder(po.id)
                setDeleting(false)
                if (!result.ok) return push(result.error ?? 'That draft could not be deleted.', 'critical')
                push(`Draft ${po.id} deleted`, 'info')
                navigate('/orders')
              }}
            >
              Delete draft
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          {po.lines.length} {po.lines.length === 1 ? 'item' : 'items'} on it. To keep it, close this and send it when you
          are ready.
        </p>
      </Modal>

      <Modal
        open={pending !== null}
        onClose={() => setPending(null)}
        title={pending?.label ?? ''}
        subtitle={
          pending
            ? pending.to === 'accounts_cleared'
              ? `${po.id} · ${location?.shortName ?? po.locationId} · recorded as cleared by Finance`
              : `${po.id} · ${location?.shortName ?? po.locationId} · moves to ${STATUS_LABEL[pending.to]}`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant={pending?.to === 'rejected' ? 'danger' : 'primary'}
              size="sm"
              onClick={confirm}
            >
              {pending?.label}
            </Button>
          </>
        }
      >
        {asksQty && (
          <div className="mb-4 space-y-2.5">
            <p className="text-[12.5px] text-ink-2">
              {pending?.to === 'approved'
                ? 'Trim anything you cannot send in full. There is no back-order — the store re-requests what it still needs.'
                : 'Each box is what Kelly approved. Change one only if you are packing less — the store sees what actually went.'}
            </p>
            {po.lines.map((l) => (
              <div key={l.skuId} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-ink">{skuById(l.skuId)?.label}</p>
                  <p className="text-[11px] text-ink-3">
                    {pending?.to === 'approved' && skuById(l.skuId)?.lock && (
                      <span className="font-semibold text-warn">locked · </span>
                    )}
                    requested {num(l.qtyRequested)}
                    {pending?.to === 'packed' && l.qtyApproved !== null ? ` · approved ${num(l.qtyApproved)}` : ''}
                    {pending?.to === 'approved' && seesStock && onHand
                      ? ` · ${onHand.counts.has(l.skuId) ? num(onHand.counts.get(l.skuId)!) : 'none counted'} on hand ${formatDateShort(onHand.day)}`
                      : ''}
                  </p>
                </div>
                <div className="w-24 shrink-0">
                  <NumberInput
                    aria-label={`Units of ${skuById(l.skuId)?.label ?? l.skuId}`}
                    min={0}
                    value={qty[l.skuId] ?? ''}
                    onChange={(e) => setQty((q) => ({ ...q, [l.skuId]: e.target.value }))}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        <Field
          label={pending?.to === 'rejected' ? 'Reason' : 'Note (optional)'}
          hint={
            pending?.to === 'rejected'
              ? 'The store sees this, so say what to change before they resubmit.'
              : 'Anything the next person should know.'
          }
          error={error}
        >
          <TextArea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              pending?.to === 'rejected'
                ? 'Quantities above the quarter allocation — resubmit with the bestsellers only.'
                : ''
            }
          />
        </Field>

        {pending?.to === 'accounts_cleared' && (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-[12px] text-ink-2">
            <Icon name="wallet" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            The printed order form comes out of SQL Accounting. The warehouse already has this
            order; clearing here records that accounts has it too.
          </p>
        )}
      </Modal>
    </div>
  )
}
