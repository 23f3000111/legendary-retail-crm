# An approved order's items stay as Kelly approved them — 24 December 2026

Found while adding the product lock (Revision #11), and agreed with the
developer the same day.

**What was there.** Once Kelly approves an order the app lets nobody change its
items. The server held an order's status to its chain, but not its items: a
request made by hand, with a store's login, could change what was asked for,
approved or sent, or receive more than the warehouse had sent.

**What changed.**

- **The server refuses it.** From approval on, a store's write must carry the
  order's items exactly as they are on record, at every step and as it receives
  them. It is told what the app already says: *Kelly has approved this order, so
  it can no longer be changed. Ask for anything else on a new one.*
- **Nothing else moves.** Kelly still trims as she approves, the warehouse still
  packs short, Finance still clears, and a store still changes an order while it
  waits, or after a no.
- **The product lock looks only at what a store sends.** After approval this
  rule covers every item, locked or not.

**Nobody appears to have used it.** On the live server's 53 received orders, all
81 approvals and packings whose log line carries a count agree with the order as
it stands.

## Receiving, tested before it went live

Receiving is the one thing a store does to an order after approval, so it was
tested first, and the rule applied to the live server only after it passed.

- **In every version of the app** since the shared server began, a store hands
  the items back as it was given them.
- **Every order on the live server**, inside a transaction that was rolled back:
  all 53, 960 items at 10 stores, received by their own store through the app's
  own code. 106 changed requests refused. The order then waiting with Kelly
  approved, packed, sent and received.
- **On the screens**, against the server's own rules on a test database with
  sample data, the store at phone size: ordered, trimmed to 18, packed 10,
  received as 10, and added to the closing. Then received from the list and from
  the order's page, in this version, the one live until today and the first one,
  of 22 September; on two phones at once; and by Kelly for the store.
- 741 tests, 10 of them new. The server's own checks on the live server, rolled
  back: 118 of 118, 11 of them new, with 35,401 documents before and after.
