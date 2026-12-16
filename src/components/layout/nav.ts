import { can, type Role } from '../../data/people'
import type { IconName } from '../ui/icons'

export interface NavItem {
  to: string
  label: string
  icon: IconName
  /** Matched exactly, so child routes keep the parent highlighted. */
  end?: boolean
  /**
   * Reached through the "More" menu rather than sitting in the bar.
   *
   * Davy can open eleven screens, and eleven pills do not fit on a laptop —
   * they end up in a horizontal scroller nobody notices. So the bar carries
   * what somebody opens most days and the rest sit one click away. This is
   * presentation only: `allowedPaths` does not care, and neither does the
   * route guard.
   */
  secondary?: boolean
}

/**
 * What each role sees. The founder's list is identical to the Managing
 * Director's — he can reach everything — but every screen renders read-only for
 * him, because the capability set and not the navigation decides what he can do.
 */
export const NAV: Record<Role, NavItem[]> = {
  director: [
    { to: '/overview', label: 'Overview', icon: 'grid', end: true },
    { to: '/locations', label: 'Stores', icon: 'globe' },
    { to: '/analytics', label: 'Analytics', icon: 'chart' },
    { to: '/closings', label: 'Closings', icon: 'clipboard' },
    { to: '/orders', label: 'Orders', icon: 'doc' },
    { to: '/stock', label: 'Stock', icon: 'box' },
    { to: '/warehouse/stock', label: 'Warehouse stock', icon: 'truck', secondary: true },
    { to: '/promotions', label: 'Promotions', icon: 'sparkle', secondary: true },
    { to: '/targets', label: 'Targets', icon: 'trophy', secondary: true },
    { to: '/activity', label: 'Activity', icon: 'clock', secondary: true },
  ],
  md: [
    { to: '/overview', label: 'Overview', icon: 'grid', end: true },
    { to: '/locations', label: 'Stores', icon: 'globe' },
    { to: '/analytics', label: 'Analytics', icon: 'chart' },
    { to: '/closings', label: 'Closings', icon: 'clipboard' },
    { to: '/orders', label: 'Orders', icon: 'doc' },
    { to: '/stock', label: 'Stock', icon: 'box' },
    { to: '/alerts', label: 'Alerts', icon: 'bell' },
    { to: '/partners', label: 'Dealer sales', icon: 'wallet', secondary: true },
    // The warehouse's own stock (16 December): Davy and Kelly record it too.
    { to: '/warehouse/stock', label: 'Warehouse stock', icon: 'truck', secondary: true },
    // Davy, Kelly and Chloe keep the product list (client, 20 October).
    { to: '/catalogue', label: 'Products', icon: 'sparkle', secondary: true },
    { to: '/promotions', label: 'Promotions', icon: 'sparkle', secondary: true },
    { to: '/targets', label: 'Targets', icon: 'trophy', secondary: true },
    { to: '/users', label: 'Logins', icon: 'users', secondary: true },
    { to: '/activity', label: 'Activity', icon: 'clock', secondary: true },
  ],
  ops: [
    { to: '/operations', label: 'Today', icon: 'grid', end: true },
    { to: '/closings', label: 'Closings', icon: 'clipboard' },
    { to: '/orders', label: 'Orders', icon: 'doc' },
    { to: '/stock', label: 'Stock', icon: 'box' },
    { to: '/alerts', label: 'Alerts', icon: 'bell' },
    // The client calls the overview "Davy's, Kelly's and Chloe's page"
    // (fifth revision): Kelly keeps her own home and reaches it from More,
    // where it does not push Alerts off the end of the bar.
    { to: '/overview', label: 'Overview', icon: 'chart', secondary: true },
    { to: '/locations', label: 'Stores', icon: 'globe', secondary: true },
    { to: '/partners', label: 'Dealer sales', icon: 'wallet', secondary: true },
    { to: '/warehouse/stock', label: 'Warehouse stock', icon: 'truck', secondary: true },
    { to: '/catalogue', label: 'Products', icon: 'sparkle', secondary: true },
    { to: '/promotions', label: 'Promotions', icon: 'sparkle', secondary: true },
    { to: '/users', label: 'Logins', icon: 'users', secondary: true },
    { to: '/activity', label: 'Activity', icon: 'clock', secondary: true },
  ],
  pa: [
    { to: '/overview', label: 'Overview', icon: 'grid', end: true },
    { to: '/locations', label: 'Stores', icon: 'globe' },
    { to: '/analytics', label: 'Analytics', icon: 'chart' },
    { to: '/catalogue', label: 'Products', icon: 'sparkle' },
    // Adding, removing and re-pricing products and the stock export are on
    // "Kelly, Chloe and Davy's page" (22 November): the Stock page.
    { to: '/stock', label: 'Stock', icon: 'box' },
    { to: '/promotions', label: 'Promotions', icon: 'trophy' },
    // Her overview lists the orders in flight and the stores that did not
    // file, so she can open both. She approves neither (the company chart).
    { to: '/orders', label: 'Orders', icon: 'doc', secondary: true },
    { to: '/closings', label: 'Closings', icon: 'clipboard', secondary: true },
    { to: '/partners', label: 'Dealer sales', icon: 'wallet', secondary: true },
    { to: '/warehouse/stock', label: 'Warehouse stock', icon: 'truck', secondary: true },
    { to: '/users', label: 'Logins', icon: 'users', secondary: true },
    { to: '/activity', label: 'Activity', icon: 'clock', secondary: true },
  ],
  finance: [
    // Dealer sales is folded into Revenue for Finance, the dealers beside the
    // consignment partners (20 November). Kelly, Davy and Chloe keep the page.
    { to: '/finance', label: 'Revenue', icon: 'wallet', end: true },
    { to: '/locations', label: 'Stores', icon: 'globe' },
    { to: '/analytics', label: 'Analytics', icon: 'chart' },
    { to: '/orders', label: 'Orders', icon: 'doc' },
  ],
  warehouse: [
    { to: '/warehouse', label: 'Despatch', icon: 'truck', end: true },
    // Its own stock (16 December), beside the stores'.
    { to: '/warehouse/stock', label: 'Warehouse stock', icon: 'clipboard' },
    { to: '/stock', label: 'Store stock', icon: 'box' },
  ],
  promoter: [
    { to: '/today', label: 'Today', icon: 'grid', end: true },
    { to: '/sell', label: 'Record a sale', icon: 'plus' },
    { to: '/close', label: 'Close the day', icon: 'clipboard' },
    { to: '/stock', label: 'Stock', icon: 'box' },
    { to: '/orders', label: 'My orders', icon: 'doc' },
    { to: '/history', label: 'History', icon: 'clock' },
  ],
  // Apple Yap (16 December): "only key in consignments and sales data".
  partners: [{ to: '/partners', label: 'Dealer sales', icon: 'wallet', end: true }],
  it: [
    { to: '/users', label: 'Logins', icon: 'users', end: true },
    { to: '/locations', label: 'Stores', icon: 'globe' },
    // Chloe's last step is to tell Imran about a promotion (Q59), so he needs
    // somewhere to read what he has been told.
    { to: '/promotions', label: 'Promotions', icon: 'sparkle' },
    { to: '/activity', label: 'Activity', icon: 'clock' },
  ],
}

/** Every path a role may open, including detail pages not shown in the bar. */
export const allowedPaths = (role: Role): string[] => {
  const base = NAV[role].map((n) => n.to)
  // Order detail is reachable from any list that shows an order.
  if (base.some((p) => p === '/orders' || p === '/warehouse')) base.push('/orders/')
  // One store's own page. Anybody who can see the estate can open a store in
  // it — the store cards and rows are links now, and a link that bounces you
  // is worse than no link.
  if (base.includes('/locations') || base.includes('/overview') || base.includes('/operations')) {
    base.push('/stores/')
  }
  // Kelly and Davy open a store's closing to change it, or to see a
  // correction in full before deciding it.
  if (can(role).approveCorrections && !base.includes('/close')) base.push('/close')
  return base
}

export const canOpen = (role: Role, pathname: string): boolean =>
  allowedPaths(role).some((p) =>
    p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`),
  )
