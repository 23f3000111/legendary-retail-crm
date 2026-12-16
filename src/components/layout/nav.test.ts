import { describe, expect, it } from 'vitest'
import { canOpen } from './nav'

/**
 * The route guard sends anybody who opens a page outside their role back to
 * their home page. So every link a page shows has to lead somewhere the person
 * looking at it may go, or the link sends them home instead.
 */
describe('where a link may take you', () => {
  it('lets Chloe open the orders and closings her overview links to', () => {
    // Her overview lists the orders in flight ("All orders", and each order),
    // and the stores that did not file yesterday (the closings monitor). She
    // can access all data (the company chart); she approves nothing.
    expect(canOpen('pa', '/orders')).toBe(true)
    expect(canOpen('pa', '/orders/PO-261004-QFCH')).toBe(true)
    expect(canOpen('pa', '/closings')).toBe(true)
  })

  it('still leaves changing a closing to Kelly and Davy', () => {
    expect(canOpen('pa', '/close')).toBe(false)
    expect(canOpen('ops', '/close')).toBe(true)
    expect(canOpen('md', '/close')).toBe(true)
  })

  it('keeps orders from those with no part in them', () => {
    // IT can open a store's page, so its order links must be hidden from him.
    expect(canOpen('it', '/stores/pavilion-5')).toBe(true)
    expect(canOpen('it', '/orders')).toBe(false)
    expect(canOpen('it', '/orders/PO-261004-QFCH')).toBe(false)
  })

  it('does not give Kelly analytics, so her overview must not offer the link', () => {
    expect(canOpen('ops', '/overview')).toBe(true)
    expect(canOpen('ops', '/analytics')).toBe(false)
  })
})

// 20 November, on Finance's Revenue: "we need to remove the dealer sales page
// and we put dealers section side by side of Consignment section". Finance
// keys the months in on Revenue now; Kelly, Davy and Chloe keep the page.
describe('where the partners’ months are keyed in (20 November)', () => {
  it('takes Dealer sales away from Finance alone', () => {
    expect(canOpen('finance', '/partners')).toBe(false)
    expect(canOpen('finance', '/finance')).toBe(true)
    for (const role of ['md', 'ops', 'pa'] as const) expect(canOpen(role, '/partners'), role).toBe(true)
  })
})

// 16 December: Apple Yap "only key in consignments and sales data".
describe('the Dealer & Consignment Sales login (16 December)', () => {
  it('opens Dealer sales and nothing else', () => {
    expect(canOpen('partners', '/partners')).toBe(true)
    for (const path of [
      '/overview', '/operations', '/finance', '/analytics', '/locations', '/stores/pavilion-5', '/closings',
      '/orders', '/orders/PO-261004-QFCH', '/stock', '/warehouse', '/warehouse/stock', '/alerts', '/catalogue',
      '/promotions', '/targets', '/users', '/activity', '/today', '/sell', '/close', '/history',
    ]) {
      expect(canOpen('partners', path), path).toBe(false)
    }
  })
})

// 16 December: the warehouse's own stock. The warehouse, Kelly and Davy record
// it, Chloe and the Director read it; Despatch stays the warehouse's.
describe('who opens Warehouse stock (16 December)', () => {
  it('lets the warehouse and head office open it, and not Finance, the stores, IT or Dealer & Consignment Sales', () => {
    for (const role of ['warehouse', 'md', 'ops', 'pa', 'director'] as const) {
      expect(canOpen(role, '/warehouse/stock'), role).toBe(true)
    }
    for (const role of ['finance', 'promoter', 'it', 'partners'] as const) {
      expect(canOpen(role, '/warehouse/stock'), role).toBe(false)
    }
    expect(canOpen('ops', '/warehouse')).toBe(false)
  })
})

describe('who keeps the product list (20 October)', () => {
  it('lets Davy, Kelly and Chloe open Products', () => {
    for (const role of ['md', 'ops', 'pa'] as const) expect(canOpen(role, '/catalogue'), role).toBe(true)
  })
})

// 22 November: adding, removing and re-pricing products, and the stock export,
// belong on "Kelly, Chloe and Davy's page" — the Stock page, which Chloe lacked.
describe('who opens Stock (22 November)', () => {
  it('lets Davy, Kelly and Chloe open it, and not Finance', () => {
    for (const role of ['md', 'ops', 'pa'] as const) expect(canOpen(role, '/stock'), role).toBe(true)
    expect(canOpen('finance', '/stock')).toBe(false)
  })
})
