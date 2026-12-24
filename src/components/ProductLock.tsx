import { Badge } from './ui/Badge'
import { IconButton } from './ui/Button'
import { useToasts } from './ui/Toast'
import { useData } from '../store/useData'
import type { Sku } from '../data/products'

/** On a line head office has locked: no store can order it (24 December). */
export function LockedBadge() {
  return (
    <Badge tone="warn" icon="lock">
      Locked
    </Badge>
  )
}

/** Locks a line, or unlocks it, and says so. One tap, as it is as easily undone. */
export function useProductLock(): (sku: Sku) => void {
  const lockProduct = useData((s) => s.lockProduct)
  const unlockProduct = useData((s) => s.unlockProduct)
  const push = useToasts((s) => s.push)
  return (sku) => {
    const result = sku.lock ? unlockProduct(sku.id) : lockProduct(sku.id)
    if (!result.ok) return push(result.error ?? 'That did not work.', 'critical')
    push(sku.lock ? `${sku.label} unlocked: stores can order it again` : `${sku.label} locked: no store can order it`, 'good')
  }
}

/** The padlock on a product's row, for Davy, Kelly and Chloe: amber while it is locked. */
export function LockButton({ sku }: { sku: Sku }) {
  const toggle = useProductLock()
  return (
    <IconButton
      name="lock"
      label={sku.lock ? `Unlock ${sku.label}: let stores order it again` : `Lock ${sku.label}: stop stores ordering it`}
      aria-pressed={Boolean(sku.lock)}
      className={sku.lock ? 'bg-warn/10 !text-warn' : ''}
      onClick={(e) => {
        e.stopPropagation()
        toggle(sku)
      }}
    />
  )
}
