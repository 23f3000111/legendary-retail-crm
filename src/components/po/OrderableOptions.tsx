import { sellableSkus, testerSkus, vialSkus, type Sku } from '../../data/products'

/**
 * Everything a store can ask HQ for, grouped the way it sits in the stockroom:
 * what is sold and counted, the 3ml vials, and the testers, each in the
 * range's own order (Revision 10). For a `<select>`.
 *
 * With `holdLocked`, a line head office has locked is listed and cannot be
 * chosen (24 December), so a store sees why rather than thinking it is gone.
 */
export function OrderableOptions({ holdLocked = false }: { holdLocked?: boolean }) {
  const option = (k: Sku) => {
    const held = holdLocked && Boolean(k.lock)
    return (
      <option key={k.id} value={k.id} disabled={held}>
        {held ? `${k.label} (locked, no stock)` : k.label}
      </option>
    )
  }
  return (
    <>
      <optgroup label="Bottles, sets and travel kits">
        {sellableSkus.filter((k) => k.variant !== 'vial').map(option)}
      </optgroup>
      <optgroup label="3ml vials">
        {vialSkus.map(option)}
      </optgroup>
      <optgroup label="Testers">
        {testerSkus.map(option)}
      </optgroup>
    </>
  )
}
