# A login for dealer and consignment sales, and stock kept at the warehouse — 16 December 2026

Two requests from the client, passed on by the developer on 16 December.

## 1. Apple Yap: dealer and consignment sales, and nothing else

> "Client want to add one more staff that named AppleYap, and that staff will
> only deal with dealers and consignments sales data. So for now, Kelly have to
> add sales data manually for consignments and dealer … create another staff
> called Appleyap that only have sales data of consignments and dealer, and
> does that staff do Kelly job and put in the sales data manually."

And, on the design: "app should not see other data, only key in consignments
and sales data."

**What was there.** The Dealer & consignment sales page takes one figure per
partner per month, for the 6 consignment partners and 44 dealers. Davy, Kelly,
Chloe and Finance key in. On the live server Kelly had keyed in 12 figures by
16 December: 10 for September, none for October, 2 for November. Every
head-office login was sent every store's documents at sign-in, so a Finance
login would have shown Apple every store's sales.

**What changed.**

- **A new kind of login, Dealer & Consignment Sales** (role `partners`). Its
  home, and its only page, is Dealer & consignment sales, where it keys in any
  month exactly as Kelly does.
- **The server sends it the partners' figures and nothing else**: no main-store
  sale, closing, order, target, promotion, product or line of the activity
  log, and no warehouse stock. Its browser never holds another store's sales.
  The command palette offers it no stores and no orders either.
- **It may write dealer and consignment figures and nothing else**, and change
  its own password. Davy, Kelly, Chloe and Imran set and read its password, as
  they do Finance's and the warehouse's.
- **Nobody loses anything**: Davy, Kelly, Chloe and Finance still key in.
- **The login itself** is added on the Logins screen by Chloe, Kelly, Davy or
  Imran, as Dealer & Consignment Sales, username `appleyap`. It is not seeded,
  so its first password is the one they choose and hand over.

## 2. Warehouse stock, kept by the warehouse

> "Warehouse should also have feature to manually edit the products … because
> online sales data is not connected to this CRM. So they are not recorded …
> if any sales happen in e-commerce, addition and minus both for the product,
> like fully editable for products in warehouse also."

**What was there.** The CRM kept no warehouse stock. The warehouse login had
Despatch (pick, pack and send store orders) and the stores' Stock page. At the
start the client said warehouse stock is kept in SQL Accounting (discovery,
Q10). And e-commerce is not the only stock that leaves without the CRM knowing:
every one of the 60 orders in the CRM is a main store's, so every dealer and
consignment delivery leaves outside it too.

**What changed.** A Warehouse stock page, beside Despatch, covering every
product on the range — testers and vials too, since the stores order them.

- **It starts from a count.** Every box starts empty and is typed (KLIA T2
  showed what a figure without a real count is worth). A product not yet
  counted reads *Not counted*. A count sets the figure; anything before it is
  already in it. A count can be done again at any time, for some products or
  all.
- **Store orders come off by themselves** when the warehouse sends them —
  marked on its way on Despatch — at the quantity packed.
- **Everything else is typed, with a reason**: stock in and returned (+);
  e-commerce sale, sent to a dealer, sent to a consignment partner, damaged,
  and sample or gift (−); correction (+ or −). A dealer or consignment line
  names the partner. A note takes the order number or anything else.
  Several products go in one entry.
- **Every change stays on record**, with who made it and when, in the
  product's history. None is changed or deleted: a mistake is put right with a
  correction, so the history always adds up to the figure.
- **Who.** The warehouse team, Kelly and Davy record; Chloe and the Director
  see it. Units only — nothing is valued (Q35), and SQL Accounting stays the
  book of record.
- **The server checks the same**: who may write, the reason, the sign of the
  quantity, the partner, and that nothing on record is rewritten or deleted.

## Left for later

- Website orders straight into the warehouse figure. Imsuya runs the website,
  so its orders could come off without typing; Shopee, Lazada and TikTok would
  still be typed.
- The warehouse figure beside each line when Kelly approves an order.
- Starting from SQL Accounting's stock report instead of a count.

## Checked

- 708 tests, among them who opens what, the password rules for the new
  login, what each login is sent, and every rule on what the warehouse
  records, in the app and in the server's twin.
- The server's own checks on the live server, inside a transaction that is
  rolled back: 93 of 93. A Dealer & Consignment Sales login keys in a dealer's
  month, is sent the 23 partner documents and nothing else, rings up no sale
  and raises no order; Kelly sets its password. The warehouse records an
  e-commerce sale, signed and timed by the server; it is never rewritten or
  deleted; a sale that adds stock and a delivery to no dealer are refused;
  Finance, a promoter and Dealer & Consignment Sales cannot record; a counter
  is never sent it. 32,094 documents before and after.
- On the sample data, in a browser: Chloe adds Apple Yap on Logins; Apple
  lands on Dealer & consignment sales, every other page sends her back, her
  browser holds the partners' 3,978 closings and none of the 807 main-store
  ones, and her figure is saved under her name. The warehouse counts two
  products from empty boxes, records an e-commerce sale and a dealer
  delivery, sends an order from Despatch, and Orchid goes 120 → 118 → 106 →
  77, its history listing all four. Chloe sees it and cannot change it.
