# BL-Picklist

A phone/tablet-friendly pick-list app for open BrickLink orders. Netlify
Functions hold the BrickLink Store API credentials and sign every request
with OAuth 1.0a; the static frontend never sees them.

```
public/index.html                     → the app (order list → checklist)
netlify/functions/orders.js           → GET /api/orders
netlify/functions/order-items.js      → GET /api/orders/:id/items (flattened)
netlify/functions/colors.js           → GET /api/colors (cached)
netlify/functions/item-image.js       → GET /api/item-image?type=&no= (proxied photo)
netlify/functions/update-order-status.js → POST /api/update-order-status (writes to BrickLink)
netlify/functions/pick-state.js       → GET/POST /api/pick-state (durable "picked" state + Drive Thru/feedback completion, via ?key=state|actions)
netlify/functions/order-messages.js   → GET /api/orders/:id/messages
netlify/functions/send-drive-thru.js  → POST /api/send-drive-thru (writes to BrickLink)
netlify/functions/member-rating.js    → GET /api/member-rating?username=
netlify/functions/post-feedback.js    → POST /api/feedback (writes to BrickLink)
netlify/functions/feedback-list.js    → GET /api/feedback-list (bulk feedback given/received, for the orders list icons)
netlify/functions/order-status-check.js → GET /api/orders/:id/status-check (Drive Thru/feedback already done on BL? + buyer's feedback content)
netlify/functions/order-contact.js    → GET /api/orders/:id/contact (buyer email/address/payment method/tracking number)
netlify/functions/update-tracking.js  → POST /api/update-tracking (writes tracking number to BrickLink)
netlify/functions/inventory-create.js → POST /api/inventory-create (BrickScan CSV import, writes new listings to BrickLink)
netlify/functions/price-guide.js      → GET /api/price-guide?type=&no=&condition=&color= (active US listings, for pricing)
netlify/functions/lib/bricklink.js    → shared OAuth1.0a request helper
netlify/functions/lib/order-contact.js → shared BrickLink order → buyer-contact mapping
netlify/functions/lib/feedback-rating.js → shared Praise/Neutral/Complaint <-> 0/1/2 mapping
netlify/functions/order-stats.js       → GET /api/order-stats (full order history, for the Stats page)
```

A branch/commit checkpoint, `fork-point-pre-api-expansion`, marks the app
right before the four functions below were added (order messages, Drive
Thru, buyer rating, feedback) — see `CLAUDE.md` for how to roll back to it
if they end up making the app feel more complicated than useful.

## Setup

1. Register a consumer + access token at
   [bricklink.com/v2/api/register_consumer.page](https://www.bricklink.com/v2/api/register_consumer.page).
   Register the token against IP **`0.0.0.0`** — Netlify Functions don't
   have a fixed outbound IP, and BrickLink supports `0.0.0.0` as a wildcard
   for cloud-hosted apps.
2. Copy `.env.example` to `.env` and fill in the four values:
   ```
   BL_CONSUMER_KEY=
   BL_CONSUMER_SECRET=
   BL_TOKEN=
   BL_TOKEN_SECRET=
   ```
3. Install dependencies:
   ```
   npm install
   ```
4. Run locally with the Netlify CLI (loads `.env` automatically):
   ```
   npx netlify dev
   ```
   This serves `public/` and proxies `/api/*` to the functions.

## Deploy

Push to Netlify (via `netlify deploy` or a connected Git repo) and set the
same four `BL_*` variables as environment variables in the Netlify site
settings — **not** in the repo. Because the access token is registered
against the permissive `0.0.0.0` wildcard, treat the Consumer Secret and
Token Secret as sensitive as an API key that can move money.

## Notes

- `/api/orders` calls BrickLink with `direction=in` (orders where you're
  the seller) and, deliberately, no `filed` param — BrickLink then
  defaults to `filed=false` (unfiled orders only), which is what makes
  filing the mechanism that removes an order from this list. A `COMPLETED`
  order stays visible here — Ryan wants that, so anything actually wrong
  with it (a late buyer complaint, mis-shipped item, etc.) has a chance to
  surface before it's put away — right up until it's filed, whether that
  happens via BrickLink's own Orders Received page or via this app's own
  "File order" button (`/api/file-order`, `PUT /orders/{id}` with
  `{"is_filed": true}`). Either path sets the same `is_filed` flag on
  BrickLink's side, so either way the next `/api/orders` fetch simply
  won't include it anymore — no separate tracking needed on this app's
  side to notice the difference. (An earlier version of this instead used
  a 7-day timer off `date_status_changed`; Ryan asked to replace that with
  an explicit, no-expiry filing action instead, since a fixed window meant
  an order could still disappear before he'd gotten around to checking on
  it, or linger uselessly long after he already had.) The `is_filed` PUT
  field is confirmed by two independent client libraries: the Go wrapper's
  `Header` struct returns `IsFiled *bool` tagged `is_filed,omitempty` (the
  same field the `filed` query param already filters on for Get Orders),
  and the Python wrapper's `update_order()` sends exactly
  `{"is_filed": Boolean, ...}` in its `PUT /orders/{id}` body. Override
  with `/api/orders?status=paid,packed` etc. if you want a narrower set.
  Order cards and the detail view show a color-coded status badge
  (fresh/paid, packed, shipped/received, complete, cancelled/problem) —
  `complete` is a deliberately separate tone from `waiting`, even though
  they render with the same neutral gray, since conflating the two was
  exactly the kind of thing that caused the "Not Applicable" color bug
  earlier in this app's history.
  `/api/update-order-status` now also accepts `COMPLETED` as a target
  (alongside the existing `PACKED`/`SHIPPED`), so a "Mark as completed"
  button appears on the orders list and the order detail page once an
  order is `SHIPPED` or `RECEIVED` — Ryan's own way to close out an order
  without waiting on the buyer to do it from their end. On the orders
  list this sits in the same single-action-button slot Send Drive Thru
  already uses for a `SHIPPED` order, so it only shows once Drive Thru's
  already been sent (or immediately for `RECEIVED`); on the order detail
  page it's an independent row, so it appears alongside Send Drive Thru
  rather than replacing it. Once an order reaches `COMPLETED`, that same
  button slot (list card and detail page alike) switches to "File order",
  which POSTs to `/api/file-order` and then — since the order no longer
  matches the default `filed=false` fetch — removes it from the local
  `orders` array immediately rather than waiting on a refetch to notice
  it's gone (the detail page also navigates back to the orders list on
  success, since there's nothing left on that page to show once it's
  filed). The "Total value of orders in process" stat on the orders list
  explicitly excludes `COMPLETED` orders now that they can actually appear
  in the list, so a completed order's total doesn't keep counting as "in
  process" for as long as it happens to stay unfiled. A `COMPLETED` order's
  card also gets a dashed border in place of the usual solid one
  (`.order-card.is-complete`), and its picks progress bar is grayed out
  regardless of the bar's own fill color — overriding `.done`'s green,
  since pick state doesn't matter anymore once an order's actually
  complete. Ryan asked for this so a lingering completed order reads as
  visually "put away" among the still-active ones for as long as it stays
  on the list, rather than looking like just another normal card.
- The orders list's "to pick" stat tile is driven by actual pick
  completion (`orderPickProgress()`), not by order status — it used to
  just count orders sitting in `PAID` status, which meant an order Ryan
  had already picked every item on (just hadn't tapped "Mark as packed"
  yet) still counted as needing picked, while an order whose BrickLink
  status had moved on without every item actually being checked off here
  didn't show up at all. Now it's simply "not yet at 100% picked,
  according to this app's own pick state" for every order still worth
  counting — `COMPLETED` and cancelled/problem-status orders are excluded
  regardless of their own local pick state (same reasoning as the
  in-process total above: those are done or dead, never "still needs
  picking", even if this app never recorded picks for one — e.g. it was
  fulfilled before this app existed, or outside it). `orderPickProgress()`
  is the same picked-vs-known-total math each card's own progress bar
  already used, just pulled into one shared helper so the stat and the
  cards can't quietly disagree about what "done" means — falling back to
  `pickedCountFromState()`/`order.uniqueCount` for an order whose items
  haven't been fetched yet this session, the same fallback the card
  itself already leaned on before being opened.
- `/api/item-image?type=&no=&color=&nu=` fetches up to three independent
  BrickLink photo sources concurrently — the official Catalog API's
  `image_url`, the color-specific catalog photo
  (`img.bricklink.com/ItemImage/{TYPE}N/{color_id}/{no}.png`; the N isn't "New", used items use it too), and
  BrickLink's own "large" size variant (`www.bricklink.com/{TYPE}L/{no}.jpg`,
  the same one linked from BrickLink's own item pages) — and uses
  whichever comes back with the most bytes, since which source actually
  has the most detail varies by item. Falls back to a small generic photo
  (`img.bricklink.com/{TYPE}/{no}.jpg`, no color variants) only if all
  three fail. BrickLink's hotlink protection blocks these when a browser
  requests them directly as an `<img>` subresource (even with no
  `Referer` sent — it appears to key off `Sec-Fetch-*` request metadata,
  which can't be suppressed client-side), so this function fetches
  server-side and streams the bytes back under our own origin. The
  response carries `X-Image-Tier` and `X-Image-Bytes` headers; the
  lightbox fetches via JS (rather than a plain `<img src>`, which can't
  read headers) to show which source and size it got. Each `<img>` falls
  back to a placeholder icon on load failure; tapping a photo opens it
  full-size in an in-page lightbox with pinch/pan/double-tap zoom (built
  on Touch Events, not the browser's native pinch-zoom, which is
  disabled site-wide to avoid accidental zooming while picking).
- Colors are fetched once from `/api/colors` and cached indefinitely in
  `localStorage`, since BrickLink color IDs essentially never change.
- "Picked" state's durable copy lives in Netlify Blobs via `/api/pick-state`
  (a single JSON object, all orders' picks together, GET to read / POST to
  overwrite). `localStorage` is only a fast, offline-capable cache in front
  of it — every pick writes to both immediately, and the app pulls the
  remote copy on load and merges it in (a picked item stays picked if
  *either* side has it picked, so a sync can't accidentally erase
  progress). This is what actually matters on iOS: a standalone
  "Add to Home Screen" web app's `localStorage` can get evicted by iOS
  between launches (worse than a normal Safari tab), which used to look
  like picks resetting after a force-quit. Netlify Blobs isn't tied to a
  device, so it also means picks now sync across phone/iPad if you use
  both. Picked items are keyed by item number + color + condition (not
  list position), since BrickLink doesn't guarantee returning an order's
  items in the same order on every fetch — an old install's
  position-keyed picks get migrated to the new keying automatically the
  first time each order is reopened.
- Tapping an item to pick it toggles just that row's `.picked` class
  directly rather than re-rendering the whole order-detail view — it used
  to call the full render function on every tap, which rebuilds the
  entire item list (including re-running the per-row thumbnail sizing
  pass) each time. Harmless on desktop, but real-world testing on iOS
  turned up a visible bug from it: tapping an item near the bottom of a
  long list would jump to a different scroll position, consistent with
  WebKit's scroll-anchoring heuristics getting confused by the wholesale
  DOM replacement (`.item-row.picked`'s CSS — background, opacity,
  strikethrough, checkmark — has no layout-affecting properties, so the
  surgical class toggle needed no other changes to look right). A sticky
  progress bar in the header (`#topbarProgressRow`, visible only on the
  order-detail view) updates the same way, off the same
  `updatePickedProgress()` call, so picking progress stays visible while
  scrolling through a long list instead of only showing at the top of
  the page.
- Each item block on the order-detail page has a small "View on
  BrickLink ↗" link (`bricklinkCatalogUrl()`, the same deep-link builder
  Add Inventory's price-guide panel already used) that opens that exact
  item/color/condition's catalog page, scoped to US listings — a plain
  external link, not the embedded price-guide panel Add Inventory has;
  Ryan just wants to jump out to BrickLink's own page from here.
  `onclick="event.stopPropagation()"` keeps a tap on the link from also
  toggling the row's picked state, the same guard the price-guide link
  already used. This surfaced the same "Not Applicable" color-name bug
  fixed once before on the Add Inventory and Manage Inventory screens —
  BrickLink's own colors list has a real, non-zero-id color literally
  named "Not Applicable" (used for colorless items like minifigs, sets,
  instructions), so filtering on `colorId` truthiness alone doesn't
  catch it. The first fix filtered the exact string "Not Applicable",
  which the order-detail block was missing entirely — but Ryan's real
  data kept showing the tag afterward on all three item types anyway,
  on every screen, meaning the exact-string guard itself was wrong
  somewhere (BrickLink's actual value likely isn't the bare, unpunctuated
  string the earlier fix assumed). Replaced with one shared
  `isRealColorName()` (used by all three screens instead of three
  independent copies of the same check, which is exactly how the exact
  first fix quietly went stale) that matches on the substring
  "applicable" rather than the whole string — no real BrickLink color
  name would ever contain that word, so it's a punctuation-proof
  catch-all regardless of the exact wording BrickLink sends.
- Items with quantity > 1 don't pick in a single tap — Ryan's own idea,
  after flagging that it's too easy to mark a 6- or 12-piece lot picked
  after physically counting out only one. Each tap adds 1 to a per-lot
  counter (0/6 → 1/6 → … → 6/6), shown as its own small progress bar
  under the item, with a visibly bigger quantity badge and a distinct
  amber row tint while it's mid-count (vs. the usual green once actually
  complete) — three separate visual cues so a half-picked multi-piece
  lot never reads the same as either an untouched one or a done one.
  Tapping again after reaching the full count wraps back to 0 (a
  deliberate "start the count over" rather than picking past the end).
  A lot only counts toward the order's overall "X of Y lots picked" once
  its own counter is actually full — a qty-1 item's single tap still
  works exactly as it always did.
  Storage-wise, a pick is either the original bare `true`/`false`
  (unchanged for every qty-1 item, and every pick made before this
  feature existed) or `{n, of}` for a qty>1 item's count-in-progress.
  The remote sync's merge logic had to change alongside this: the
  original rule OR'd two sides together by truthiness, which — since a
  `{n, of}` object is truthy regardless of how small `n` is — would have
  silently flattened a genuinely-partial count (say 2 of 6 tapped) into
  a false "fully picked" the moment it synced from a device with no
  record of that lot yet. The merge now compares actual completeness
  (`n >= of`, or the legacy bare `true`) and takes the greater tap count
  when neither side is complete, preserving the same "never lose
  progress" guarantee the original boolean-only merge had.
- There's no auto-refresh; tap "Refresh" in the header to re-pull orders,
  which keeps usage well under BrickLink's 5,000 requests/day limit.
  The list is sorted newest to oldest by `date_ordered`, matching
  BrickLink's own Orders Received page — `/api/orders` doesn't guarantee
  an order, so this sorts client-side right after every fetch.
- **Buyer real name on each card** — Ryan asked for the shipping address's
  real name next to the BrickLink username on the orders list itself
  (`minifigmomma (Jane "JJ" Doe)`), not the order detail page (he sees it
  there already, in the "Ship to" block) — it's how PirateShip identifies
  the buyer when he switches over there to check shipping status, and the
  username alone doesn't match. The orders-LIST endpoint doesn't carry
  this field the way the per-order detail call does (see the contact
  block below), so there's no way to get it into the one `/api/orders`
  response — each card's name is instead filled in by a background
  `/api/orders/:id/contact` fetch per order (`fetchMissingBuyerRealNames()`),
  same "render fast, enrich after" pattern as the buyer rating badge on
  the order detail page. Reuses `contactCache` (the same cache `openOrder()`
  already populates), so a card's name costs one fetch the first time an
  order is seen — here or by opening it directly — and is free on every
  render or Refresh after that; a `contactCache[orderId] = null` claim
  happens synchronously before the fetch starts specifically to survive
  `renderOrdersList()` firing more than once in quick succession during
  initial load (a remote pick-state sync re-render lands shortly after
  the first), which without it would fire a duplicate fetch per order for
  every render that lands before the first one resolves. The card's
  "N lots · N items" line moved to its own row below the buyer/total line
  (`.order-lots-items`) once the real name started sharing that line —
  otherwise the two could wrap together in a cramped way on longer names.
  A few real BrickLink shipping names come back ALL CAPS (`titleCaseName()`,
  applied everywhere `contact.name` gets set — this card, the order detail
  page's Ship to block, and its "Copy name & address" text, since they all
  read off the same field), title-cased for readability. It only touches
  a name that's entirely uppercase; a name that's already mixed case (a
  nickname in quotes, like `Jane "JJ" Doe`) is left exactly as typed,
  since blindly re-casing every word would also lowercase a legitimate
  all-caps initialism like "JJ" inside an otherwise normally-cased name.
- The orders list can push a real status change back to BrickLink: a
  "Mark as packed" button on PAID orders and "Mark as shipped" on PACKED
  ones. `/api/update-order-status` only accepts those two target
  statuses (`PUT /orders/{id}/status` on BrickLink's side with
  `{"field":"status","value":...}`) — no free-form status picker, so a
  bad request can't push an order into an unexpected state. Each tap
  requires a confirm dialog first, since — unlike most of the app — this
  writes to a live, buyer-visible order. Once an order is SHIPPED (and
  Drive Thru hasn't been sent yet), that same card slot shows "Send
  Drive Thru" instead — Ryan's actual workflow is pack → ship → drive
  thru, so this makes shipping the natural next tap right after marking
  an order shipped, no trip into the order detail page needed. It's the
  same POST /api/send-drive-thru and the same durable "sent" tracking as
  the order detail page's own Drive Thru button (see below) — send it
  from either place and both stay in sync, and the button disappears
  from the list the same way "Mark as shipped" does once used.
- The order detail page also has three more BrickLink writes/reads, added
  so logging into BrickLink directly (blocked on at least one of Ryan's
  work networks, since it goes through lego.com) is needed less often:
  - **Send Drive Thru** — shown once an order is SHIPPED.
    `POST /orders/{id}/drive_thru?mail_me=false` (a query param, not a
    JSON body, unlike the other writes here). Confirm dialog first, same
    reasoning as the status buttons. "Sent" state lives in
    `/api/pick-state?key=actions`, the same durable Blobs store picks
    use (second key, same store), so the button correctly shows
    "Drive Thru Sent" (grayed out, disabled) on every device and after a
    reload — including when it was sent directly on BrickLink rather
    than through this app: opening an order also calls
    `/api/orders/:id/status-check`, which reads the order's own
    `drive_thru_sent` field (confirmed against a real client library's
    typed struct) and folds that in. That check only ever turns the flag
    *on*, never off, and any failure there just leaves things as
    whatever's already tracked.
  - **Order messages** — `GET /orders/{id}/messages`, shown read-only
    under the item list when an order has any. Fetched alongside items;
    a failure here doesn't block the rest of the order view.
  - **Buyer feedback rating** — `GET /members/{username}/ratings`, shown
    as a small `★ total (praise %)` next to the buyer's name (e.g.
    `★ 1842 (99.6%)`). Confirmed against a live response: the endpoint
    returns `{"rating": {"PRAISE": n, "NEUTRAL": n, "COMPLAINT": n}}`
    (counts, not an overall score), so the badge is a total feedback
    count and the praise percentage computed from those three.
  - **Leave feedback for buyer** — shown once an order is PACKED,
    SHIPPED, RECEIVED, or COMPLETED (PACKED included because Ryan marks
    an order packed as soon as its label is bought, often before it's
    physically picked — well before SHIPPED in his actual workflow):
    pick Praise/Neutral/Complaint, write a
    comment (pre-filled with Ryan's own standard feedback text, still
    editable), confirm (this posts public feedback visible to the buyer
    and everyone on BrickLink), `POST /feedback` with
    `{order_id, rating, comment}` — `rating` is sent as BrickLink's
    numeric code (Praise=0/Neutral=1/Complaint=2, `lib/feedback-rating.js`,
    shared with the reverse mapping used to display a buyer's own rating
    back in words), confirmed against a real client library's source,
    since sending the word itself gets `PARAMETER_MISSING_OR_INVALID`.
    Like Drive Thru, "already posted" state is tracked durably via
    `/api/pick-state?key=actions`, so the form correctly shows "Feedback
    sent" everywhere once it's been posted from any device.
  - **Buyer feedback display + feedback icons** — once BrickLink's
    feedback endpoints were confirmed live (via a temporary debug
    endpoint hit against Ryan's real account — `funwithbots/go-bricklink-api`'s
    documented shape held up exactly), two things: the order detail page
    shows the buyer's own feedback (rating + comment + date) read-only,
    right above the "Leave feedback for buyer" form, in a box tinted by
    rating (green Praise, blue-gray Neutral, red-bordered Complaint so it
    can't be missed); and the orders list shows two small icons per card
    next to the status badge — a check for "you left feedback", a star
    (tinted the same way) for "buyer left feedback" — the same thing
    BrickLink's own Orders Received page surfaces.
    The key thing the debug endpoint revealed: every `/orders/{id}/feedback`
    entry has a `rating_of_bs` field ("B" or "S") marking whether that
    entry rates the Buyer or the Seller — a much more reliable signal
    than the app's original guess (comparing `from` to the buyer's
    username), which this replaced. The bulk `GET /feedback?direction=in|out`
    endpoint (same in/out convention as `GET /orders`) is what actually
    powers the list icons in one call instead of one per order — but each
    direction mixes two different roles, since Ryan is both a seller
    (the orders this app manages) and, separately, a buyer on his own
    personal purchases elsewhere on BrickLink: `direction=in` returned
    entries with `rating_of_bs` of both "S" (a buyer rating Ryan as
    seller — what this feature wants) and "B" (some other store rating
    Ryan as *their* buyer, on an order this app has never heard of);
    `direction=out` mixed "B" (confirmed by every sampled entry's comment
    matching this app's own default feedback text — Ryan rating his own
    buyers) and "S" (Ryan rating a store he personally bought from).
    `feedback-list.js` filters each direction to the one role that's
    actually relevant before ever handing an order ID to the frontend,
    so a personal purchase can't get cross-matched against this app's
    orders. The per-order call `order-status-check.js` already made
    (originally just for the "already posted" check) now also returns
    the buyer's feedback content the same way, reusing that one call
    rather than adding another round trip when an order is opened.
- **Session resilience** — a 401 from any API call (an expired/missing
  session cookie mid-use, not just on first load) now shows an explicit
  message on the login gate ("your session needs to be refreshed... your
  in-progress work is still here") instead of silently bouncing back to
  it with no explanation. On successful re-login, the app now resumes
  whatever view was active (`resumeCurrentView()`) instead of always
  landing back on the orders list — added after Ryan's first real Add
  Inventory submit appeared to do nothing and nothing showed up on
  BrickLink: a mid-submit 401 does fire a real `window.alert` in testing
  (confirmed with Playwright), but with the login gate silently
  reappearing underneath it and no way back to the reviewed-but-
  unsubmitted batch except re-uploading the CSV, a dismissed or
  unnoticed alert could easily look exactly like "nothing happened" —
  consistent with this app's prior history of WebKit dialog/cookie
  flakiness on iOS. `handleInventorySubmit` also now treats a 200
  response with a missing/malformed `results` array as an error rather
  than silently doing nothing — that shape shouldn't be reachable given
  `inventory-create.js`'s own code, but if it ever happened it would
  otherwise look identical to this same silent-failure symptom.
- **USPS pickup reminder** — a highlighted banner on the orders list
  (only, never on an individual order page — Ryan's own workflow varies
  on when pickup gets scheduled relative to picking an order, so it
  isn't tied to any single order's state machine) showing a count of
  PACKED orders not yet confirmed, with a single "I've scheduled pickup"
  button. Deliberately not a link out to USPS or PirateShip's own
  sites — Ryan schedules pickup by hand through PirateShip's web app
  (having given up on pulling shipping/carrier data in after hitting a
  wall with UPS's API, with USPS looking harder still for the payoff),
  and an in-app link would likely open logged out anyway. The button is
  a manual "mental note cleared" acknowledgment, not a real action
  against any API. Tracked per order (`pickupScheduled`, keyed by
  orderId) via the same durable `/api/pick-state?key=actions` store and
  union-merge pattern as Drive Thru/feedback — clicking it marks every
  currently-unconfirmed PACKED order at once, but a *new* order reaching
  PACKED afterward surfaces the banner again for just that order, since
  an earlier confirmed pickup obviously doesn't cover it.
- **Order detail page layout** — top to bottom: order summary (with a
  "Mark as packed"/"Mark as shipped" button right there when the order
  is PAID/PACKED — the same `/api/update-order-status` write the orders
  list button does, just reachable without leaving the order; `order`
  is the same object reference the orders list reads, not a copy, so
  marking it here updates the list's badge/button too, no refetch
  needed), a "Jump to items ↓" button (only shown when the order has
  line items — scrolls straight past everything below to the item
  list), the address/tracking block, the payment/cost block, messages,
  Leave Feedback, then "Select all as picked"/"Clear picks for this
  order" — all before the item rows. Feedback and the pick-progress
  buttons both used to render after the items; feedback in particular
  isn't actually gated on pick progress (only order status), so moving
  it up just makes that visible. The same two pick-progress buttons
  still repeat at the very bottom of the page too, for after you've
  scrolled down while picking.
- **Buyer contact block** — shipping address and email, from
  `GET /api/orders/:id/contact` (`GET /orders/{id}` — the only endpoint
  that returns `buyer_email` and the fully-separated `shipping.address`
  fields; the list endpoint doesn't — mapped in `lib/order-contact.js`).
  The order-weight line above this block reads off `contact`, which can
  be `null` if the fetch failed (a deliberate "nice to have, don't block
  the order view" failure mode — see `openOrder()`), so it's guarded with
  a `contact &&` check rather than assuming it's always populated.
  Two buttons:
  "Copy name & address" copies a standard multi-line name/address block
  (ready to paste into PirateShip's manual address entry) and "Copy
  email" copies just the buyer's email. Uses the Clipboard API with a
  hidden-textarea `execCommand("copy")` fallback for any embedded webview
  that doesn't support it.
- **Tracking number entry** — also in that contact block. If BrickLink
  already has a tracking number on the order (`shipping.tracking_no`),
  it's shown read-only; otherwise there's a text field + Save button.
  `POST /api/update-tracking` writes it with `PUT /orders/{id}`
  (BrickLink's "Update Order" endpoint —
  https://www.bricklink.com/v3/api.page?page=update-order) and body
  `{"shipping":{"tracking_no":"..."}}` — confirmed against the real
  `go-bricklink-api` client library's `UpdateOrder` implementation, which
  sends exactly that shape (only the fields being changed; BrickLink
  ignores anything else in the body, so this can't accidentally touch
  status, payment, or cost). Saving switches the field to the same
  read-only display without needing to reopen the order. Once a
  tracking number exists (BrickLink's or one just saved here), it's a
  link that opens the carrier's tracking page in a new tab — UPS
  (numbers starting "1Z") or USPS (purely numeric, 10+ digits, which
  covers USPS's various service prefixes — 9300/9400/9205/9407/etc —
  without hardcoding just one of them). Anything that doesn't match
  either pattern (FedEx, DHL, a typo) stays plain text rather than
  guessing a carrier and linking to the wrong tracking page.
- **Payment/cost block** — a separate block from the address one (order
  detail page): payment method plus the order's cost breakdown
  (subtotal/shipping/insurance/tax/etc1/etc2/credit/coupon/grand total),
  from the same `order.cost` object `lib/order-contact.js` already reads
  off the order detail fetch. Optional charge rows only render when
  BrickLink actually returned a non-zero value, so a typical order shows
  just Payment/Subtotal/Shipping/Total, not a wall of "$0.00" rows. The
  sales-tax field is a soft guess (a real client library disagreed with
  itself on the field's name/casing/type across two different structs)
  — read-only display, so a miss just shows a blank Tax row, never a bad
  write.
- **Add Inventory** — a separate page (nav button above the orders list,
  "+ Add Inventory"), for adding new listings from a
  [BrickScan](https://apps.apple.com/app/brickscan) CSV export without
  needing to log into BrickLink's own site (blocked on Ryan's work
  network) or use its mobile-unfriendly upload/review flow. Upload a CSV
  → parsed client-side (a small hand-rolled RFC 4180 parser handles
  BrickScan's quoted fields, e.g. item names containing commas) → shown
  as a review screen reusing the order detail page's item-card styling
  (photo via the existing `/api/item-image`, same thumbnail/lightbox) →
  each row's qty/price/condition/color/remarks is editable and can be
  unchecked to skip it → only on "Submit" does anything reach BrickLink.
  `POST /api/inventory-create` creates each selected item individually
  (not one bulk call) via `POST /inventories` (BrickLink's "Create
  Inventory" endpoint), sequentially so one bad row can't take down the
  rest of the batch, and returns a per-row success/error result the
  review screen displays inline — a row that fails stays editable to fix
  and retry, one that succeeds locks and shows its new inventory ID. The
  submit button itself tracks only what's still pending (checked and not
  yet successfully submitted) rather than everything checked, so after a
  partial success it re-labels to "Submit N items" for just what's left
  and reads "All items added" (disabled) once nothing is — it used to
  count every checked row regardless of outcome, so it never grayed out
  and stayed clickable even with nothing left to actually submit. The
  running total (sum of price × qty across checked rows) got its own
  prominent bold line above the row count, instead of being buried as a
  clause in that small subheading text. Both the total and the submit
  button are also mirrored into a sticky row in the topbar header
  (`#topbarInventorySubmitRow`, kept in sync alongside the in-page
  copies — same dual pattern as the order-detail page's sticky
  pick-progress bar), so they stay reachable while scrolling a long
  review list instead of only living at the very top/bottom of it.
  There's no staging/review endpoint in BrickLink's Store API itself
  (unlike its website's own upload flow) — everything up to the actual
  `POST` happens entirely in this app, which is what makes the review
  step possible at all here.
  The CSV's `ITEMTYPE/ITEMID/COLOR/REMARKS/DESCRIPTION/QTY/CONDITION/PRICE`
  columns match BrickLink's own classic inventory-upload format exactly
  (confirmed against a real BrickScan export). The request body's
  `item.type` is the full uppercase word ("MINIFIG", "PART", ...). Ryan's
  first real submission got a bare `PARAMETER_MISSING_OR_INVALID` with no
  field-level detail (see the `blRequest` error-message fix below — at the
  time this app was only surfacing BrickLink's short `message`, not the
  more specific `description`), which was misdiagnosed as `item.type`
  needing BrickLink's single-letter code ("P", "M", "S", ...) — a mapping
  that exists in `item-image.js` for a different purpose (building catalog
  image CDN URLs) and was applied here on the mistaken assumption it also
  applied to this JSON field, cross-checked at the time only against a Go
  client library's constants file rather than another Create Inventory
  call site. That fix made things worse in a way that was newly
  diagnosable: with the `description` field now surfaced, BrickLink
  rejected the letter code explicitly as `Unparseable value or field:
  item.type`, i.e. not a recognized enum value at all — proving the
  letter code was never valid for this endpoint. Reverted to the full
  word, now corroborated by a real JS client library
  (`ryansh100/bricklink-api`'s `store/inventory.js`) whose Create
  Inventory request body matches this app's shape field-for-field and
  confirms the full word is correct. Verified by exercising the real
  `inventory-create.js` handler directly in Node with `blPost` mocked out
  (not just a hand-written stub) across all 9 item types, confirming each
  serializes as its full word — not by a live BrickLink write, since that
  would create real listings on Ryan's store. This is what the original
  submission was actually blocked on all along — the `description`-
  surfacing fix paid off immediately here, turning a bare
  `PARAMETER_MISSING_OR_INVALID` into `Parameter [is_retain] is missing`,
  a field this app's request body didn't send at all. `is_retain`
  ("whether the item retains in inventory after it is sold out") isn't
  optional/defaulted server-side despite being absent from most client
  library examples; the request body now always sends `is_retain: false`,
  matching BrickLink's own classic upload form default (remove the
  listing once it sells out rather than keep a 0-qty placeholder row).
  BrickLink then rejected the same way on `is_stock_room` ("Parameter
  [is_stock_room] is missing") — same story as `is_retain`, required but
  not defaulted server-side. Unlike `is_retain`, this one's a real choice
  Ryan sometimes wants (stock room = hidden from buyers, hold-only
  inventory), so each review card got a "Stock Room" dropdown (No / A / B
  / C) next to Color ID, defaulting to No/blank on every row but editable
  before submit. `is_stock_room` is derived server-side from whether a
  `stock_room_id` was picked (`is_stock_room: !!item.stockRoomId`) rather
  than tracked as a separate flag, and `stock_room_id` itself is only
  included in the request when non-blank.
- **Active listings price check** — a "See active US listings" toggle on
  each review card in Add Inventory. `GET /api/price-guide` wraps
  BrickLink's Get Price Guide endpoint (`GET /items/{type}/{no}/price`
  with `guide_type=stock`, i.e. currently-listed items, not past sales)
  filtered server-side to `country_code=US`. Confirmed against two
  independent real client libraries (`go-bricklink-api` and the Python
  `bricklink-py`, which agree on both the query param names and that the
  URL path's `{type}` is the same full uppercase word used everywhere
  else here) — the query param is `new_or_used`, not `condition`; the Go
  client's own internal option-builder actually gets that one wrong,
  caught by cross-checking a second source rather than trusting either
  alone. Still fetches both New and Used — always both, regardless of the
  row's own Condition dropdown, so Ryan can compare pricing across
  conditions before deciding how to list — but the two sides used to
  render as fully separate lists of up to 25 listings each, which on a
  phone meant a lot of scrolling to compare them or to get back to the
  toggle button afterward. The listing rows are now merged into one
  cheapest-first list, capped at 25 total across both conditions
  combined, with a small New/Used badge on each row next to its price
  instead of condition being implied by which section a row sat in (the
  backend still returns each condition's own cheapest-25 independently —
  merging and re-capping happens client-side). The min/avg/max/for-sale
  stats stay as two separate lines above the list, one per condition,
  since those are BrickLink's own aggregate across *all* of that
  condition's active listings, not just whichever of them made the
  merged top 25. A "▲ Collapse" button repeats at the bottom of the list,
  doing the same thing as tapping the toggle button back at the top —
  added after the merge still left up to 25 rows to scroll back up past
  otherwise. Tapping a listing fills that row's Price field and syncs the
  Condition dropdown to match whichever condition that row actually was,
  so a tapped price and the declared condition never end up mismatched.
  Cached per item+color+condition combination independently of the row's
  own Condition (editing color refetches both; changing Condition doesn't
  refetch anything, since both are already loaded; qty/price/remarks
  don't affect it either) so re-opening an already-checked panel doesn't
  re-hit the API. A single "View on BrickLink" link (there used to be one
  per condition — Ryan only wants the one, since he doesn't split his own
  browsing by condition either) sits in its own header row alongside the
  "See active US listings" toggle — link left-justified, toggle
  right-justified (`.price-guide-header-row`, `justify-content:
  space-between`) — above the collapsible panel itself, not inside it, so
  it's reachable without expanding anything. Originally lived inside the
  panel, below the toggle, alongside a now-removed "Active US listings"
  label line that was purely redundant with the toggle's own text; moved
  per Ryan's own ask once he was using it live, since a link that only
  shows up after expanding a "see more" toggle defeats a lot of the point
  of a quick link out. `viewOnBricklinkLinkHtml(row)` builds it once,
  called from the header row now instead of from inside
  `renderPriceGuidePanel()` (which used to build and return it, including
  a duplicate copy embedded in its own "Loading…" state — gone too, since
  the header row's copy is already visible throughout, loading state
  included). Pre-scoped to the row's color (if any) and US-only but *not*
  to a condition, so it opens BrickLink's own catalog page showing New and
  Used together. `bricklinkCatalogUrl(row, cond)`'s `cond` argument is
  optional for exactly this — passed by the order-detail and Manage
  Inventory item links (which do want one specific condition), omitted
  here, which drops the `"cond"` key from the URL's `O={...}` fragment
  entirely rather than sending an empty/invalid value. The URL shape
  (including the odd `O={...}` fragment encoding, and color showing up
  twice — once as its own `C=` param, once inside `O`) was confirmed
  against two real URLs Ryan captured live off bricklink.com, not
  reconstructed from guesswork — dropping the `cond` key for the
  combined-conditions case is an inference from that same shape, not
  independently confirmed against a captured no-condition URL.
  `country_code=US` filtering itself is
  confirmed working correctly against a real response (20 of 64 total
  listings), which ruled out an early bug's first suspect. The actual bug
  was a defensive client-side re-filter on `seller_country_code` — a
  field the Go client's `PriceDetail` struct claimed existed but doesn't:
  each `price_detail` entry really only has `quantity`, `unit_price`, and
  `shipping_available` (plus a redundant, identically-typo'd
  `"qunatity"` field BrickLink's own API ships). That re-filter matched
  nothing on every request and silently zeroed the whole list — caught
  by adding a temporary side-by-side raw-response debug endpoint (same
  technique as the order shipping-address/payment confirmations
  earlier), having Ryan hit it against a real item with 20+ known
  listings, and reading the actual field names instead of trusting the
  struct a second time.
- **Top nav** — three persistent category buttons, Orders, Inventory,
  and Stats, always visible (except while drilled into a single order's
  detail view, which keeps the old "< All orders" back button instead —
  a drill-down, not a top-level page switch). Everything else collapses
  under one of the three: Orders category = order list (default) + Label
  Prep; Inventory category = Manage Inventory (default) + Add
  Inventory; Stats has no sibling page. A single secondary "jump to the
  sibling page" link/button sits under the active category rather than a
  separate button per page — its label and click handler are swapped in
  JS per view (`setTopbarNav()`) instead of keeping several
  always-present buttons around, since only one sibling is ever relevant
  at a time. `setTopbarNav()`'s `subLabel`/`subHandler` are optional —
  Stats passes neither, and the sub-nav row just hides for that category
  rather than wiring a click handler to a sibling that doesn't exist.
- **Sort List** — the "Sort" tab under Inventory (header "Sort List"),
  for triaging acquired lots of sets. Type a set number (or tap
  "+ Add to sort list" on a set in Lookup) and a card appears at the top
  with its name, image and minifig list pulled from BrickLink
  (`item-lookup` for name + catalog weight, `item-subsets` for the figs,
  `price-guide?guide=sold` for what the set and each fig actually sold
  for, plus current listings as a fallback and for the cheapest price to
  buy a missing fig). Per set Ryan enters what he paid, completeness
  (% of the non-fig pieces), quality 0-10, box 0-10 and manual 0-10
  (0 = not present), and for each fig how many he has and their
  condition. The card then compares three routes — "Sell complete" (buy the missing
  figs, then sell the set), "Sell as-is" (sell it with the figs on hand; with figs
  missing, complete is picked only when it earns more than as-is, a tie going to
  as-is) and part out
  (figs sold singly, never worth less than their weight at the fig-parts
  $/lb, plus the leftover non-fig weight to bulk: general parts at the
  general $/lb, and a "loose accessories per fig" allowance, 4 g by default,
  at the fig-parts $/lb, since the set's weight has no per-part breakdown) —
  picks the highest profit, and shows value, profit and ROI. Selling fees and time spent
  are deliberately not modeled (fees hit every route alike; it's a hobby,
  so time is Ryan's own call). The list is newest first and can be
  re-ranked by ROI, profit or total value. Each set gets Ryan's spreadsheet
  ID — the set number without its "-1", then `-` and which copy he owns,
  then `_` and a two-letter theme code, e.g. `75342-3_SW` — from a
  "Copy #" and "Theme code" box on the card. `SORT_THEMES` holds Ryan's
  spreadsheet codes (shown as suggestions); a new set gets the next free
  copy number and a theme code guessed from its BrickLink category path
  (`SORT_THEME_RULES`/`SORT_CITY_RULES`, best guesses from BrickLink's
  category names), falling back to `GE` — and once a code is typed by
  hand it's never overwritten by the guess. The card shows the BrickLink
  category the guess came from; the Theme box follows the guess as it lands;
  entries still on an automatic code are re-guessed when the page opens; a
  category the page's remembered list doesn't know triggers one fresh fetch;
  and an empty category list from BrickLink is never remembered (it used to
  be, which would have left every guess on `GE` and Manage Inventory's
  themes blank until the device's copy was cleared). The same set can be on the
  list more than once. A
  card warns if another set already has the same ID. Every rate and
  assumption (the three $/lb figures,
  box/manual premiums, quality floor, fig-condition factors) is editable
  in the page's "Rates & assumptions" block. Each fig row also says whether
  that fig is already in Ryan's own BrickLink inventory and at what price(s)
  (same matching and wording as Lookup: quantity on hand, each distinct listed
  price, any stock room), or "Not in your inventory". The cost of filling a
  missing fig is, per spot, the cheaper of buying one (the plain average of its
  25 cheapest current US used listings, from `price-guide`) and using one of
  Ryan's own: a live listing costs the price it would have sold for (the sale
  given up — never what he paid), a stock room copy costs nothing since it
  isn't on the market. One "Refresh prices" button at the top of the list
  re-fetches every set, one at a time, from clean prices. The list and settings are
  stored in the same Blobs store as everything else under the pick-state
  keys `sortList` and `sortSettings`; a failed load never falls back to an
  empty list, since the next save would then overwrite the real one.
  Defaults (box +15%, manual +5%, quality floor 60%, fig
  condition 100/80/60%) were picked as starting points, not measured.
  Below the Recommendation box the open card (not the edit view) has two small
  boxes, "Figs kept" (the figs checked off) and "Figs needed" (the ones still to
  buy), each a row of minifig pictures with the part number and a price under them
  (the average of the fig's 25 cheapest US listings, or — shown in blue — the price
  typed into that fig's "Your cost to buy, each" box in the edit view, which takes
  precedence for the figs still needed) and a count badge where there's more than
  one copy; the edit view has the full checklist.
  The recommendation is explained in a "Recommendation" box under the tiles of
  the open card (so it shows as soon as a card is expanded, and stays at the top in
  the edit view, where the fields, figs and the detailed breakdowns follow): the pick in large type with its profit/ROI, a one-sentence
  "Reason" (what buying the missing figs costs against what they add, or which route
  earns more, or that demand tipped it), then smaller supporting lines (what parting out
  would earn, the figs you have, the manual), a note when your Decision differs from
  the suggestion, and brief warnings (no Paid, no price data). Selling complete includes buying
  the manual for a set with Manual 0: its estimated price (the 25 cheapest US
  `INSTRUCTION` listings) is a cost of that route, in the set's value/profit/ROI and
  the "Manuals to buy" list, and counts against Sell complete when it's compared with
  Sell as-is. Sell as-is means nothing more is bought — no figs, no manual — and
  carries no manual cost; part out has none either. Once a Decision is picked, the card's verdict chip turns solid and shows it (the
  app's own suggestion stays an outline). Each card also has a **Decision** dropdown (Sell complete / Sell as-is / Part out /
  Save for later — hold a partial set until a missing fig turns up in a future
  lot; held sets get a "Saving for later" list of what each is missing and
  don't feed the buy/pull lists — / Add to collection — keep the set for yourself,
  complete or not, one copy or several; those get an "In your collection" list
  (figs on hand out of needed, what was paid, total paid in the heading) and a
  count in the tally card, and feed none of the sell lists or totals) —
  Ryan's call, separate from the app's recommendation chip — and the page
  ends with lists built from those decisions: *Ready to sell* (quickest first, by QT Score, which each row shows; Sell as-is sets with whatever figs they have, and Sell complete,
  every fig checked off), *Figs to buy* (every missing fig across the
  Sell-as-set sets, totaled, with the low-25 average price and which sets;
  "Add all to Wanted list" sends them to the Wanted list once), *Manuals to
  buy* (a manual per Sell complete set whose Manual rating is 0, with the average
  of the 25 cheapest US listings of its `INSTRUCTION` item as the estimate;
  "Add all to Wanted list" adds them as instruction items; also in the email),
  *Pull from your inventory* (own copies that fill those gaps — a stock room copy first,
  then a live listing if it beats buying, with one pool of his copies shared
  across all sets), and *Sets going to bulk* (the figs checked off, to list
  individually, plus the leftover weight in lbs split general vs fig parts,
  with a total). "Email these lists" opens a plain-text email of all four.
  Demand also leans the recommendation: a route's value is scaled by up to
  ±"Demand tips the pick by" % (setting, 20 by default, 0 = ignore demand) —
  set demand for the Sell complete / Sell as-is routes, the rarity of the figs you actually have (checked
  off) for the fig part of Part out, bulk untouched, unknown = neutral — and the
  higher-scoring route is the pick. Value, profit and ROI stay the real numbers;
  when demand changes the pick, the edit view says so. A **Demand** number (0–100) sits on the front of each card and can be ranked
  by (the dropdown's "Demand"). It harmonizes Ryan's two spreadsheet measures
  onto one scale, both of the form x / (x + 1): for the set, sold / (sold +
  listed) — pieces sold in the price guide's window (about six months) against
  everything listed worldwide (`price-guide?scope=all`); BrickLink's API has no
  want/own counts, so this sell-through stands in for wanted / (wanted + owned).
  For a fig, his rarity index age / sets-it-comes-in (age = years since
  `year_released`, at least 1; the set count comes from the minifig's supersets
  via `item-lookup?sets=1`), squashed the same way. The card's number blends the two
  weighted by dollars — the rest of the set against its figs. The edit view shows
  the pieces: each fig's rarity, sold/listed, and a Demand block in the math. Numbers
  appear once a set's prices are refreshed. Cards in the list are collapsed by default to about a third of the height —
  thumbnail, ID, category path, name, verdict chip and fig counter, and all five numbers
  (Value, Profit, ROI, Demand, QT Score, always in that order, the ranked one bold),
  each colored green / yellow / red (green at or above the first threshold, yellow
  at or above the second; the same colors on the full card's tiles). The ten
  thresholds are editable in Rates & assumptions ("Value: green at", "Value: yellow
  at", and so on; defaults Value $40/$15, Profit $15/$5, ROI 100%/30%, Demand 60/35,
  QT 70/50) — with a ▾ caret beside the name that
  opens the full card (▴ in the same spot closes it; the header is laid out identically
  in both views, and the page is re-anchored so the card you tapped doesn't move on
  screen), and "Expand all" / "Collapse all" at the top of the list does every card
  at once. The list header is a tidy two-row grid: Expand all and Refresh prices,
  then the set count and ranking dropdown. Edit still opens the edit view, and a newly added set starts in it.
  Which cards are open is remembered with the rest of the page state. The full card's front is a grid: ID, then the set's BrickLink category path
  (e.g. "Star Wars › Episode 7") in small type, name, verdict chip and fig counter, then a
  large **featured tile** for whatever the list is ranked by (Demand, ROI, Profit,
  QT Score; Value for the other rankings) with a couple of short phrases beneath it
  — for Demand "Set slow · 42 sold / 100 listed" and "Figs rare · rarity 61", for
  ROI the profit, paid and as-is → complete, for QT Score completeness, figs, manual
  and piece count — and the other four numbers as small tiles below, then the
  Decision/Edit row; the route, Paid, as-is vs complete, fig money, "Sold (6 mo)" line,
  notes, Look up set and Remove all show once the card is opened. The dropdown's **Set number** option lists sets lowest number first
  (numerically, so 9999 comes before 10179), copies of one set in copy order. The ranking dropdown's **Quick turn** ranks sets by their **QT Score**, 0–100,
  highest first (value only breaks ties): completeness 25, share of figs on hand
  25, assembly 10 (unassembled = all 10, fully built = 0, half marks if not rated),
  fewer pieces 15 (log scale, 50 pieces = full marks, 3,000 = none; the count
  is the sum of the set's parts from `item-subsets`, falling back to weight ÷
  0.55 g for sets not refreshed since that was added), manual 10 (Ryan doesn't
  sell sets without one, so none costs all 10), quality 8, box 4 and demand 3
  (recent sales of the set). The score shows on each card as "QT Score N" while
  that ranking is selected, and the edit view breaks it down point by point (a
  set whose figs haven't loaded gets neutral, not full, figs marks). A tally card at the top of the page totals the Sell complete and Sell as-is sets (count and value each),
  the Part out sets (count and value) and, from those, the figs to sell and the
  bulk (lbs and value). Each set counts under its Decision, or under the app's
  suggestion until one is picked; Save for later sets and sets with no prices yet
  are left out (and noted). The list sections below carry running tallies in their
  headings too (e.g. "Ready to sell (2 · $600.00)"). Under each card's verdict badge a counter shows figs checked off out of figs
  needed (e.g. "2/3 figs"), green once they're all accounted for. Each missing fig also has a "Your cost to buy, each" box (the estimate is its
  placeholder): a price typed there is kept on that set's fig only, replaces the
  estimate for every missing copy of it in that set, and means those copies are
  being bought — none of your own are pulled for them. It survives Refresh
  prices and feeds the per-set math and the Figs to buy list. For a set with
  missing figs, the card also shows "As is" (the set
  sold today, without buying anything) next to "Complete" (every missing fig
  bought and added), each as profit · ROI — or just value until Paid is entered.
  The main Value/Profit/ROI follow the chosen route. A card in the list shows only the essentials (verdict chip, Value, Profit,
  ROI, and "Figs to buy" / "Figs on hand" dollar amounts); the route name, Paid,
  the cost to buy the missing figs, the value of the figs you have and the other
  notes show in the edit view. The per-set math is a line-by-line breakdown, and the long "how it's
  figured" explanation lives in the Rates & assumptions block. A fig row's underlined "In your inventory" line is a link into Manage Inventory
  searched on that fig, with a "Sort List" back button. Two buttons act on
  the lists, both behind a confirmation: *Move live ones to stock room…*
  (pick Stock Room A/B/C) lists exactly what will change first — a live
  lot taken whole just gets its stock room set (`inventory-update`,
  `quantityChange` 0); one taken in part is split: the live lot's quantity is
  lowered first (so a failure can never list the same figs twice), then a new
  stock room listing with the same price, condition and notes is created
  (`inventory-create`). It refuses while Manage Inventory has unsaved edits
  (the inventory is reloaded afterwards) and reports each lot's outcome,
  including a lowered lot whose stock room listing failed. *Send figs to Add
  Inventory…* puts the checked-off figs of the Part out sets into Add
  Inventory as Used minifig rows (priced from the fig's market value) to
  review and submit there — nothing reaches BrickLink until then, and figs
  already handed over aren't added twice.
- **Sale prices on orders** — an item line in an order shows what the buyer
  pays when BrickLink's `unit_price_final` for the line is below its listed
  `unit_price` (a sale percentage or discount): the final price on the
  top line, and a "N% off · was $X" line beneath it (kept off the top line so it
  never runs into the pick checkmark). Otherwise just the price.
  `order-items` now passes `unitPriceFinal` through. Not yet checked against a
  live discounted order from this sandbox.
- **Sets that can't load (BrickLink down)** — if BrickLink doesn't answer when a
  set is added, it stays on the Sort list as a card marked "Needs BrickLink data —
  filled in by hand" instead of failing. Its edit view has Set name, Set value ($)
  and Weight (g) boxes next to the usual fields, and the ranking, recommendation and
  lists all work from what's typed. A "Fetch missing data (N)" button in the list
  header re-fetches just those sets once BrickLink is back, replacing the hand-typed
  values with real ones and clearing the marker. (Figs can't be added by hand yet; a
  Rebrickable fallback for them is planned.)
- **Combining copies of a set (Nov 18, 2026)** — copies of the *same set number* on the
  Sort list (75292-1, -2, -3) can trade what the others have so one copy ends up
  complete. Missing pieces are ignored (they come from bulk); it's about **complementing
  figs and moving the manual** (and box). A card with another copy that would complete
  it (or earn at least "Suggest combining when it earns at least" ($10)) shows a hint
  — "75192-1 gets 2 figs (sw2, sw3) + the manual from 75192-2" — with a one-tap
  **Combine** button; or choose **Combine** in the Decision dropdown and tick the copies
  to include (`combo` is the group id kept on each copy, `decision` is `combine`,
  `comboLead` marks a copy picked as the target). Nothing is stored beyond that: the
  trade is worked out each time (`sortComboApply`). The **target** (the copy that ends
  up best, or the one chosen with "Make … the complete one") takes each fig it's missing
  from the others, best condition first (its fig condition becomes the worst of what it
  had and what it received; it adopts a donor's version for alternates), plus the
  manual and box if it has none (they leave the donor). Copies keep their IDs; each then
  takes its own best route (Sell complete / Sell as-is / Part out), so the target
  normally lands in Ready to sell, the donors carry on as-is or go to bulk, the figs
  still missing feed Figs/Manuals to buy, and the tally counts every copy once. Add
  Inventory gets "(from 75192-2_SW)" in the remarks of the completed copy. A **Combined
  sets** section under Ready to sell shows each group: which copy is the one to sell and
  what it gets from whom, what each donor keeps and its route, what the copies would
  earn separately vs. after trading (usually close — the same figs are bought either
  way — so the real win is one copy ready now and fewer items to chase), what was paid
  (pooled, split across the copies by value as cost basis) with profit/ROI, a "Make … the
  complete one" button per other copy and "Break up". A small **⇄ icon** at the right of
  a card's head (collapsed or open; hover/long-press says "Could combine with
  75300-2_SW: 75300-1_SW gets 2 figs (f3, f4) from 75300-2_SW — saves buying 5 items,
  complete") is a *recommendation*, not just a possibility (`sortComboSuggestion`). Moving
  the same figs between copies doesn't change their total worth, so a pair is only
  advised when trading leaves **fewer figs / manuals to buy** across the copies that
  would be sold complete (e.g. the donor was going to bulk or as-is anyway, or its
  manual is what the other copy would have bought), or earns at least the "Suggest
  combining" amount, and never costs more than $1. So a copy that's already complete
  isn't raided just to shift its shortage onto another copy, and three complete copies
  aren't offered to each other; with several candidates the one that saves the most
  buying wins. A **looser mode** (setting **Also suggest swaps that just complete a
  copy**, 1 = yes by default, 0 = only the strict rule above) also offers a pair when
  one copy would end up with every fig it was missing even though the buying only moves
  between the two ("completes it; buying only moves between the copies") — or leaves it
  only a fifth of its figs (at least one) short ("leaves it 1 fig short of 4"), or it
  already has every fig and the trade hands it the manual it lacked ("makes it complete —
  all figs and the manual"; e.g. one copy with the manual and no figs next to one with all
  the figs and no manual), provided it
  costs no more than half the "Suggest combining" amount and the other copy wasn't
  already complete. The icon shows on undecided and decided sets alike (setting
  **Combine icon on decided sets**, 1 = yes, 0 = only undecided ones), never on sets
  marked Keep or already combined, and an edit to one copy refreshes its sibling copies. (An earlier version merged pieces
  into one set and had an "Incomplete-set value curve" setting; both were removed.)
- **Parts picker on Sort and Collect cards (Dec 25, 2026)** — an opened card has a **Parts check**
  box (progress bar, "412 of 774 pieces · 31 of 120 lots", and **Open the parts picker ›** /
  **Continue the parts check ›**). The picker is a full page of its own (← Back returns to the same
  spot in the list) built like the order pick list: BrickLink's parts list for the set (the same
  `item-subsets` call Lookup uses — loose parts only, no minifigs or counterparts, lots of the same
  part and color merged), with a progress bar in the header, grouped by color (or sorted by part
  number / most pieces first), a search box, and **Left to find / Found / All** chips. Tap a row
  to count a piece (a 3-piece lot counts 1, 2, 3, then wraps to 0 — as on the order page). The box
  on the right does the same multi-tap count (`2/3`, then a green tick when the lot is complete), with a small
  **All / None** button under it to fill or clear a big lot at once; **Select all** and **Reset** (asks first) do the
  whole list. Large sets show 60 lots at a time with a **Show more** button. What you've ticked is
  remembered on the set (`parts`: lot → pieces found, only lots you've touched; `partsInfo`: the
  %, pieces and lots the card shows without loading the list), so it survives leaving and coming
  back and is saved with the list like everything else. **Finish check — set to X%** (a green-outlined full-width button just under the progress line) locks the
  result in: until you press it, the card says "check in progress" and the set is still valued at its previous
  completeness (so the Sort ranking doesn't jump around mid-check); ticking anything again re-opens the check.
  Completeness is no longer typed in by hand — the card shows one read-only number, parts + minifigs together
  (every piece and every fig counts one; a set with no check yet keeps its old value, 100 by default), while
  the valuation keeps using only the parts share for the brick value because the figs are already counted
  through each fig's "have" count. A brick icon joins the box / manual / fig icons on
  the card: dim until every part is ticked, then lit (hover for the %). The Parts check bar on the card turns green at 100%.
- **No lookups for basic pieces (Jan 2027)** — plain legs, heads, hair and torsos and general accessories (`isBasicPiece`, from the name and number) are never looked up for the figs they're in, or included in **Get used prices**. They're still matched with figs already known, and a price a fig needs is kept 180 days.
- **Fig check before listing (Jan 2027)** — fig pieces on Add Inventory are checked against the BrickLink inventory, offline organizers, bench and the rest of the list (`addFig`): a better use in a fig shows on the card with Build / Keep in organizer / List it anyway, and again in the question before submitting. Up to 10 new pieces are looked up by themselves; bigger imports wait for **Check for figs**. Ideas now starts from any fig piece, not just torsos, and **My offline parts › Sell** moves an offline piece to Add Inventory (`row.fromStock`).
- **Dump a fig to fig bulk (Jan 2027)** — each fig under **Dumped to bulk** has View on BrickLink and active US listings, **Get its value** (a suggested price that **Use** makes its list price), a full-size picture on a tap, and **Dump to fig bulk…** for one that won't be listed: its weight counts as fig parts and the pieces it has go in an offline organizer (`figDumps`). **Put back** undoes both.
- **Figs from dumped sets (Jan 2027)** — **Dumped to bulk** lists the figs and manuals of its sets that aren't in Add Inventory yet: send them all, **Add to inventory** one at a time without leaving the page, or **Already listed** to drop one. What BrickLink accepts is now remembered with the set (`listed`), so clearing Add Inventory no longer makes a fig look unsent.
- **Pieces to pull (Jan 2027)** — a piece taken with Use mine (BrickLink inventory, stock room or offline organizer) goes on Figs › **Pull list** › To pull, by where it's kept, with the listing's remarks and the fig it's for, until it's ticked as pulled and cleared (`orderAssign.pulls`). It stays there if the fig is finished or taken apart first; unticking an offline piece takes it off.
- **Count offline parts without scanning (Jan 2027)** — My offline parts has three ways in: **Import** (BrickScan CSV), **Count parts** (a picture checklist of the legs, headgear, heads and accessories in every fig Ideas has looked up, most used first, plus a hip/leg color picker that checks the pair with BrickLink) and **Add by fig** (pick a fig, say how many, untick what's missing). A typed count replaces the count; a fig's pieces add to it and can be undone.
- **Fig ideas and offline parts (Jan 2027)** — Figs › **Ideas** compares the BrickLink inventory, offline organizers and bench with BrickLink's parts list for every fig the torsos are in, and groups figs by Ready, 1 short and 2 short, with what each gains over selling its pieces. Lookups only happen when **Find fig ideas** is tapped, resume where they stopped, pause at 1,500 a run (`IDEA_RUN_MAX`) and are saved (`figIdeas`). **My offline parts** takes BrickScan CSVs into themed organizers (`partStock`); the fig builder's Use mine, the bench and the pull list all see them.
- **Use a piece from your inventory in a fig (Jan 2027)** — on Figs › In progress, a piece you still need that's in your BrickLink inventory (same part and color) gets **Use mine**. After a confirmation it comes off the listing, is marked as in hand, and comes off the Wanted list if it was there. Unticking it or removing the fig moves it to the Fig bench (`figTakeLot`, `b.fromInv`; `takeFromInventory` is shared with the Sets page's Use mine).
- **BrickLink link and listings on set cards (Jan 2027)** — an open card on Sets and Collection has **View on BrickLink** and **See active US listings** for the set, the same block as the Want page (`partPriceHtml`). The collapsed card is unchanged, and listings are only fetched when opened.
- **Missing figs on a combined pile (Jan 2027)** — under **Pick the figs**, a fig the pile doesn't have gets **Build from pieces** (starts it on Figs › In progress for that set, where its missing pieces go to the Wanted list) and **+ Whole fig to Wanted** (`pileMissingHtml`). A finished fig joins the pile; taking the pile apart keeps figs built or wanted since (`late` copies).
- **Manuals to sell, and which to buy first (Jan 2027)** — a part-out's manual goes to Add Inventory with its figs, as its own listing priced from BrickLink with a description from its 0–10 rating (`manualDescription`). Typing a manual's number by hand fills in the "-1". On the Want page a manual shows the QT score of the set it's for (`wantedManualQt`), and **Manuals by QT score** sorts by it.
- **Put copies together, then sort (Jan 2027)** — Combine now ends in **Put together…** instead of Apply this trade. The copies become one card (`e.pile`) that feeds no list while you do one parts check for the pile and pick, copy by copy, which figs stay and which sell. **Finish sorting** then splits it: the set goes to Sell complete, the leftovers to Sets going to bulk under the other copy's ID with the spare figs checked off. **Take apart** puts the copies back as they were.
- **Combined sets say so (Jan 2027)** — once a trade is applied, the copy that was parted out reads **Combined into (ID)** on its card and in the bulk lists, and the one kept reads **Combined with (ID)** (`combinedInto`, `combinedWith`). Trades applied earlier are marked from `tradedFrom` when the list loads (`sortMarkOldCombined`).
- **Lists under the cards: one card each, bulk first (Jan 2027)** — every list is in its own bordered card (`sortOutCards`). Sets going to bulk and Dumped to bulk lead, and **Send figs to Add Inventory…** is inside the bulk card, which opens with **Move all**. Not finished yet comes last.
- **Only finished sets in the lists under the cards (Jan 2027)** — Ready to sell takes a Sell complete set once it has the green check (`sortLeftToDo`); a Sell as-is set goes straight in, no parts check needed. Figs to buy, Manuals to buy and Pull from your inventory cover every Sell complete set, checked or not. Decided sets that aren't there yet are under **Not finished yet** with what's left. Copies in a combined group feed none of the lists until the trade is applied: their routes were the app's, not a decision.
- **Real bulk weights, and item prices without shipping or tax (Jan 2027)** — each part-out has a **Weight, lb** box, there's one for the whole batch (shared out in proportion to the estimates), and a dumped set's can still be changed (`e.bulkLb`, then `bulked.actual`; `bulked.est` keeps the estimate). Pieces and figs bought on BrickLink now count at the item's own price: shipping and tax are tracked for the business as a whole, so they're no longer spread over items.
- **Checking part-outs off to bulk (Jan 2027)** — under **Sets going to bulk** at the bottom of the Sets page, **Move to bulk** moves one set and **Move all N to bulk…** moves them all. They leave the list and are counted under **Dumped to bulk** (sets, pounds, paid), with the sets and **Put back** under a fold. It warns when a set's checked-off figs aren't in Add Inventory. Saved in the same `sortList` slot with `bulked` set; after 60 days only what the totals need is kept.
- **Pieces' cost offered to Paid (Jan 2027)** — finishing a set's fig offers to add what its ordered pieces cost (or the cost typed on its card) to the set's Paid (`finishSetFigs`).
- **A set's profit uses the build cost for figs in progress (Jan 2027)** — instead of the whole fig's price, a missing fig being built costs what its pieces on order and still to buy come to (or the cost typed on its card). Pieces in hand add nothing, since the set's Paid covers them (`sortBuildToFinish`). The card says "1 fig to finish".
- **Figs being built show on the Sets page (Jan 2027)** — a missing fig that's in progress on the Figs page is blue in the card's icons and has a blue ring, and each missing fig's picture says **Building**, **Wanted** or **On order** (`sortFigBuilding`). Building wins when more than one applies. Figs being built are left out of **+ figs to Wanted** and **Figs to buy**.
- **Build a fig from its Search page (Jan 2027)** — a fig's page has **Build for (set)** for each of your sets still missing it (the one you came from first) and **Build as a loose fig**. Either starts it in Figs › In progress; pieces put on Wanted from that page go along as on the list. (The old **Temp add to stock** button on Search is gone: In progress keeps track of pieces in hand.) One already going shows as **In progress** and opens it.
- **Changing a set card no longer moves the page (Jan 2027)** — the field just changed (the Decision menu, Paid, a slider…) is held still while its card and the sections around it redraw (`sortHold`). iPhones don't do this by themselves, and with one search result the page could get too short to stay put.
- **Clear beside Add on the Sets page (Jan 2027)** — appears in the search / add box's row (Sets and Collection) while something is typed, like Manage's. It replaces the list's own Clear search.
- **Searches on the Sets page are kept (Jan 2027)** — opening a fig, set, order or any other page and coming back (Back or the Sets tab) keeps the search. Sets and Collection don't share it; tapping the tab you're on, or jumping to a particular set, clears it.
- **Blue count on verified sections (Jan 2027)** — on Manage, a section's lot count (item type, theme, All, Recently Added) gets a blue outline once every lot in it is verified.
- **Green check on ready sets (Jan 2027)** — on the Sets page, a ✓ follows the set number once its parts check is finished with no part missing, every fig is in hand, and its decision is Sell complete (which also needs its manual), Sell as-is or Part out.
- **Finished figs to their sets at once, smaller on laptops (Jan 2027)** — In progress also has one button that adds every finished set fig to its set (one the set has no place for is left alone). Screens worked with a mouse are enlarged 15%; iPads stay at 25%, phones unchanged.
- **All finished loose figs at once (Jan 2027)** — In progress has one button that sends every loose fig with all its pieces to Add Inventory for review (damage and your price included). Figs for sets are left alone.
- **Placed-order status stays in the app (Dec 2026)** — confirmed live: BrickLink's API answers RESOURCE_NOT_FOUND to a status change on an order placed as a buyer. That refusal no longer pops up an error; the card says BrickLink still has the old status and has **Update on BrickLink**. Other failures still pop up.
- **What a fig cost (Dec 2026)** — an in-progress fig's pieces in hand cost their share of its weight at Ryan's cost per lb (Costs & targets; $0.25 each until entered; separate from the Sets page's fig-parts $/lb, which is what they're worth). A fig for a set takes its share of the set's Paid, by its value against the complete set's. Pieces on order or to buy are added. A cost typed on the card replaces all of it.
- **Folding In progress, piece-count colors (Dec 2026)** — For sets and Loose figs fold with a tap (remembered; going to a fig opens its part), and a fig's pieces-in-hand badge is red at none, yellow at some, green at all.
- **Save at the top of a set card (Dec 2026)** — while a set card is being edited, a Save button sits where the collapse arrow goes; saving puts the arrow back. The bottom Save stays.
- **Numbers and sorting on the Figs page (Dec 2026)** — every fig shows Value (your price or the 6-month sold average), Profit, ROI and Sold, and Bench, Pull list › Verdicts and In progress each have a Sets-style sort (`figSorts`, remembered per tab). Pieces not in hand count as bought, ordered ones at what they cost. With over 25 loose pieces on the bench, their profit is only worked out when sorting by it, to spare the API.
- **Suggested and target prices (Dec 2026)** — open set cards and full fig cards show a suggested price (halfway between the 6-month sold average and the average of the 25 cheapest US used listings; a set's is adjusted for its condition, figs, box and manual) and a **Your price** box. A set's (`e.target`) replaces the price of the way it is being sold (complete or as-is) in Value / Profit / ROI, the pick and Add Inventory; the collection and combined copies ignore it. A fig's (`sortSettings.figTargets`, by number, for one in good shape) is shared by the Figs page and every set, and only counts where the fig is sold singly. `e.setLow25` fills in when a set's prices are refreshed.
- **Shorter Wanted cards (Dec 2026)** — the Set… / fig boxes only show on a line with nothing to say what it is for, behind a **+ For a set / fig** button. Lines from a set, a fig in progress or Search, and tagged ones, have none (tags keep their ✕); the add-by-number form still has them.
- **Bigger on tablets and laptops (Dec 2026)** — from 700px wide (and 500px tall, so not a phone on its side) `#app` is scaled with CSS `zoom` (`--ui`: 1.25; 1.4 was too big), and the column is 640px instead of 560px. Code that compares against screen positions multiplies by `uiZoom()`.
- **What parts cost (Dec 2026)** — every row in the parts picker and on the Wanted list has View on BrickLink and See active US listings, and both pages show a rough total (average of the 25 cheapest US listings × quantity, before shipping; the picker leaves out what is on order). A set card shows its missing-parts cost too, once its parts check has started; the parts lists it needs are kept on the device (`set-parts-v1`). Once the check is finished, Sell complete treats the priced missing parts as bought: the brick share goes up to full and their cost comes off the profit (`sortPartsToBuy`). Sell as-is, part out and the Add Inventory listing price still go by what is in hand. Prices load only when asked for, two BrickLink calls per lot, and are kept on the device (`part-prices-v1`), due again after 14 days.
- **Sets a fig comes in (Dec 2026)** — shown on Search and Figs cards and the fig rows in Sets / Collection, sets you have first in green. Tapping one opens your card for it, or Search.
  One BrickLink call per fig the first time, then kept on the device: renewed by the Sets page's Refresh prices, or after 30 days.
- **255-character descriptions (Dec 2026)** — BrickLink's limit. Add Inventory and Manage show a live count and stop typing at 255; longer
  text the app fills in (imports, damage, set write-ups) shows red and holds the submit until shortened, never silently cut.
- **+ Add in the Inventory row (Dec 2026)** — the green Add to inventory button moved from the top of Manage to the end of the
  Inventory button row, so it's on every Inventory page (shortened to "+" on phones under about 385px).
- **Figs in progress by purpose (Dec 2026)** — the cards are grouped **For sets** / **Loose figs**, finished ones first in each.
- **Navigation tidy-up (Dec 2026)** — top level is Orders, Inventory, Stats and a magnifying glass (**Search BrickLink**, formerly
  Lookup). Inventory holds Manage, Want, **Figs** (Bench / Pull list / In progress are tabs on its page), **Sets** (formerly Sort)
  and **Collection** (formerly Collect). Only the names changed: code and saved data still say `sort` / `lookup`, and older notes below use the old names.
- **Link a fig in progress to a set (Dec 2026)** — an open card has **Link to a set…** / **Change its set…**: sets missing that fig
  first, then any other set with a missing fig, asking which one it fills (`b.asFig`, for another version or a stand-in), or
  back to loose. Its pieces, ordered items, Wanted notes and the set's on-order mark follow.
- **Collapsible figs in progress (Dec 2026)** — cards under Figs › In progress start short (count, set, and how many pieces are
  needed / on order / on Wanted) and open with the same arrow and **Expand all** as Sort. A finished fig keeps its green button
  when short. A fig just started from the Bench, or jumped to from a set, is opened.
- **Add a fig by number on the Bench (Dec 2026)** — type a minifig number (no scan needed) to see what it sells for, its pieces and its
  verdict, then answer the pieces, add it to the pull list or build it. Figs your sets lack, and ones your bench pieces fit, are
  suggested while typing (by number or name). Kept in `figBench.checks` with no starting piece (`typed: true`, id `>sw0469`),
  listed under **Figs you added**.
- **Tracking on shipped placed orders (Dec 2026)** — a shipped order's card under Placed shows its tracking number, with a **Track**
  button for USPS / UPS numbers. BrickLink's order list leaves the number out, so each shipped order's details are loaded
  once (again on Refresh).
- **Contents summary on placed orders (Dec 2026)** — a placed order's page has the same summary as a received one: total weight,
  minifigs / fig parts / gen parts with the parts' weights, and how many lots are confirmed. `orders-placed.js` now passes on
  `weightG` and each item's `categoryId` and `weight`. A weight BrickLink doesn't give is left out rather than shown as 0.
- **Split a lot (Dec 2026)** — an ordered lot of more than one has **Split this lot…**: − / + for each set or fig it could go to,
  and stock, starting from what each still needs; leftovers stay to confirm. Each part then acts as an item of its own (key
  `akey~n`, sizes in `orderAssign.splits`): confirmed, checked in, undone, counted in the bar and split again separately.
  More pieces than one fig takes start another fig in progress. **Put the lot of n back together** (under Change) clears its
  parts. On the Bench, **Use one on order** now takes only what the fig needs from a bigger lot.
- **On the way and Ready on Sort / Collect (Dec 2026)** — an open set card lists what's coming under **On the way**: each placed order
  with its confirmed figs, parts or manual, and each fig being built with its piece count. A tap opens that order (Back returns
  to the list) or that fig. A **Ready** bar at the top lists figs with every piece in hand and sets that have everything they
  were waiting for: every fig in hand, no Wanted / on-order marks left, and something arrived (`gotAt`) since the set was last
  cleared (`readyDone`). Arrived items and figs in progress have **Go to set**, and Figs › In progress puts finished figs first.
- **Confirm all matches (Dec 2026)** — an ordered item is now matched to what the sets and figs in progress themselves say they're
  waiting for (`figsWanted`, `partsWanted`, `manualWanted`, a build's `wanted`, less what's already confirmed), not the Wanted
  line's text. **Confirm all matches (n)**, in each placed order and on **On the way**, lists the clear ones and confirms them
  together. Clear = one possible home: the only set / fig that has it on the Wanted list (or named in the line's note), else the
  only one missing it. Two homes, a lot bigger than the need, or a note naming something not on your lists is left to choose.
  Want page lines say **For** which sets / figs, in place of "Sort List".
- **Only real orders count as on order (Dec 2026)** — the Want page's **Mark as submitted** is now **Mark as uploaded**: it records
  how many of each line were uploaded and when (`upQty` / `upAt`; "2 of 3 uploaded", "1 to upload"; tap **Uploaded ✓** to undo)
  and no longer marks sets. A set shows on order once the item is confirmed under Orders Placed. Older marks stay, and a bar on
  the Want page, **On order, but no order confirmed**, lists the ones with no confirmed order: **Go to order** when an open order
  has it unconfirmed, **Not bought** (back to yellow if still on the Wanted list, else grey) or **Bought elsewhere** (kept, in
  `ordElse`). Also fixed: two loads of `orderAssign` at once could take a confirmed item off the Wanted list twice.
- **Confirmed items come off the Wanted list (Dec 2026)** — confirming what an ordered item is for takes that many off the Wanted
  list; **Clear**, **Change** or removing the fig in progress puts them back with their notes (kept on the assignment as `bank`).
  A line that names only other sets / figs stays, and **Just stock** only takes lines with no set or fig on them. A set's whole
  fig comes off too once a fig in progress for it has every piece in hand or on order. Items confirmed before this came off
  once, with a message on Placed; a line added again later is left. Sort's **Match to Wanted list** and the fig list check
  allow for pieces already taken off.
- **Spreadsheet log and confirmed bar on placed orders (Dec 2026)** — **Log in spreadsheet** / **Logged ✓** inside each placed
  order, with the same blue outline (not logged) and ✓ badge on its card as orders received; same `spreadsheetLogged` flags.
  Order Lookup's **Mark all as logged** works on its Placed side too, for placed orders only (cancelled ones are skipped).
  An open placed order shows the Add Inventory style bar in the top bar, "3/7 confirmed": lots with a confirmed place to go
  (a set, a fig in progress, or stock). Lots still to confirm have the blue outline a row waiting for its price has.
- **Received / Completed on placed orders (Dec 2026)** — **Mark as received** and **Mark as completed** on each paid, packed or
  shipped order under Placed (card and order page). BrickLink is asked first; a forum report says its API refuses status changes on
  placed orders, so a refusal keeps the status in the app only (`orderAssign.status`, with **Undo**) and says so. Either way, and
  when the status was changed on BrickLink itself (seen when Placed or Figs loads), everything confirmed from that order is marked
  **Got it**. Manuals still wait for a rating, and an item whose Got it was undone isn't checked in again.
- **Damage follows the piece (Dec 2026)** — the Add Inventory **Damage** picker is also on every piece in hand on Bench, Pull list
  and In progress (a loose torso offers torso, arms and hands). Damage belongs to one physical copy: with several of a part on the
  bench, each damaged copy is kept apart and a fig can use either. It moves into the fig in progress, back to the bench if that fig
  is removed, and into the set's fig (`f.dmg`, shown under Figs kept, moved by Combine). It is written into the description (and a
  fig's designation) when the piece, the fig or a parted-out fig reaches Add Inventory, with a damaged copy as its own listing;
  a set sold whole lists it as "Fig damage: …". A whole fig ordered for a set gets the picker too, once it's
  checked in with Got it under Orders Placed (one per copy; stored on the set's fig). Verdicts warn about damage but don't guess a lower price.
- **Figs: Bench, Pull list, In progress (Dec 2026)** — a new top-level **Figs** page. **Bench** loads a BrickScan CSV of loose
  pieces (loading the same export twice adds nothing) and shows, torsos first, the figs each piece could make with their used sold
  prices; a fig a Sort / Collect set is missing comes first. Opening a piece lists its figs with every part as **Got it** /
  **Don't have** / **Use one on order** (an unassigned item from Orders Placed, at its real cost), and notes parts already on the
  bench or in the store. The verdict is sold price less a flat cost per piece in hand (default $0.25) and the cost to buy missing
  ones: green at the good margin (default 30%) or better, yellow from break-even, red for a loss. It also gives the most to spend on
  missing pieces, and warns when the loose piece sells for as much, sales are few, or a part has no price. **Pull list** groups the
  chosen figs' parts by bin. **Build** starts a fig **In progress** (moved here from Placed), for a set or to sell. Exact parts
  only, never substitutes; fees and shipping aren't counted. Saved in the shared `figBench` slot.
- **What each ordered item is for (Dec 2026)** — every item under Placed gets a suggestion (from the sets on Sort / Collect still
  missing it, Wanted list notes, the figs BrickLink says the part belongs to, and other pieces ordered for the same fig) with
  **Confirm** / **Change**; Change is a pick list, never a number to type. Nothing is assigned until confirmed. A whole fig, manual
  or set part is then marked on order on its set, and **Got it** checks it in (a manual asks for its rating); **Undo** / **Clear** put
  the set back. Single fig pieces go to **Figs in progress** (Figs › **In progress**), for a set or loose: tick pieces you have, send the
  rest to Wanted, and add the finished fig to its set or to Add Inventory. An order has **Got it all**. Uses `/api/item-figs` and the shared `orderAssign` slot.
- **Orders Placed (Dec 2026)** — the Orders pages are now **Received** (was Order List), **Placed**, **Order Lookup** and
  **Label Prep**. **Placed** shows your open purchases as order cards, or every item **On the way** in one list; tapping an order
  shows its tracking, costs and items. Order Lookup
  has a **Received / Placed** switch covering the full history; BrickLink no longer has the items of purged orders. Read-only, via
  `/api/orders-placed` (`direction=out`). The sub-page buttons also fit narrower phones now.
- **Interrupted price fetches finish themselves (Dec 2026)** — a Sort / Collect set whose price fetch was cut off by closing the
  app is fetched again the next time the app opens. Its decision stays on the card, with **Prices incomplete** under the number
  if some prices still couldn't be loaded (this replaces the **Error** badge). Every opened card has its own **Refresh prices**.
- **Copy XML on the Wanted list (Dec 2026)** — **Copy XML** beside **Export XML** puts the same text on the clipboard, to paste
  into BrickLink's **wanted list** upload (its inventory upload rejects it: that wants `QTY` / `PRICE`). **Clear all** has its own row.
- **Damage picker on Add Inventory (Dec 2026)** — every **used** fig or part has a **Damage** bar. For a fig it opens the
  fig's own **parts list** (`/api/item-subsets`, with pictures; arms and hands get their own rows
  under the torso, as BrickLink counts them in with it). Tap a part, then its damage: each tap goes light, moderate, heavy, off (a light crack is always worded "hairline crack"), with optional sides
  (front, back, top, left, right, bottom; several at once is fine, and shows as one chip). If
  the list can't be loaded a general one is used; a loose part goes straight to the damage choices. The damage replaces the
  standard "Typical light playwear…" line in the **Description**, ending "Rest of the fig is in great condition." for
  one damaged piece (however much is wrong with it),
  "…good condition." for two, and nothing extra for three or more, always keeping "Fast shipping!". An imported note is kept,
  with the damage in front of it. A fig's **designation** is set from the two worst kinds of damage; the dropdown can still be
  changed. Each pick also shows as a red chip that removes it,
  with **Clear all** beside them and a **Clear** button inside each damaged part. Wording changed by hand is left alone. Picks are saved with the
  Add Inventory draft (`row.damage`); switching to New clears them.
- **XML comments on import (Dec 2026)** — an XML item with only `REMARKS` now moves that text to **Description** and leaves
  Remarks blank, the same as a CSV. An item with both `DESCRIPTION` and `REMARKS` keeps each in its own field.
- **Fig designations on Add Inventory (Dec 2026)** — (1) The guessed designation now ignores **"Includes …"** (also
  "including", "incl."): that's an extra item, not the fig's condition, so the phrase is skipped to the end of its sentence.
  (2) On **submit**, a used fig's selected designation is put into its BrickLink **Remarks** (before any remarks you typed,
  e.g. `CD - bin 4`). Nothing changes before then, so the dropdown can be changed freely; a failed line keeps its remarks
  as typed for the retry.
- **Verified lots on Manage Inventory (Dec 2026)** — for going through your inventory against the real thing: every lot card
  has a **Verified** toggle at the bottom right, opposite Delete (the same bordered button-label as Review / WIP on Sort cards), and a ticked card gets a blue outline (like a picked line on the pick
  list). Every page and sub-page — the types, a type's themes, a theme, All <type>, Recently Added and search results — has a
  line at the top reading e.g. **12 verified · 30 to go (42 lots)** with **Verify all** and **Clear all** buttons that act on
  just the lots on that page (each asks first and says how many it will change). Ticks are kept by BrickLink lot id: on this
  device at once and in the shared store (`inventoryVerified` in `/api/pick-state`, shared copy wins when it can be read), so
  they survive reloads — editing or refreshing a lot doesn't un-verify it, and lots that no longer exist are forgotten.
- **More sorting on Manage Inventory (Dec 2026)** — (1) **Items** (inside a theme, "All <type>", Recently Added): the sort
  dropdown gains **Name (A–Z)**, **Name (Z–A)**, **Theme / category (A–Z)** (grouped by the same top-level category the theme
  tiles use, names within) and **Color (A–Z)** (no color last) beside Item #, Price, Quantity and Newest / Oldest — handy on the
  parts pages. (2) **Search results** get a sort too, starting at **Best match**. (3) The **type tiles** and the **theme /
  category tiles** each have a **Sort:** dropdown — Most lots (the old order), A–Z, Most items, Total value, Avg price. The
  tile and item choices are remembered on this device.
- **The Add Inventory list survives a reload (Dec 2026)** — what's waiting on the review screen (an imported or pasted list,
  hand-added lines, sets and figs sent over from Sort, with every price / qty / description edit) is saved as you go: on
  this device right away, and in the same store the Wanted list uses (`inventoryDraft` in `/api/pick-state`). Opening
  the app again — on this device or another — puts the list back on Add Inventory with a note ("Picked back up where you
  left off — 12 items restored from your last session"). The shared copy wins when it can be read; this device's copy is
  only the fallback when the store can't be reached or has never been written to from here, so a stale copy can't bring
  back rows that another device has since sent to BrickLink. It loads when the app starts, so a device that's already
  open picks the list up the next time it's reopened. Rows BrickLink has accepted are
  dropped from the saved copy the moment they're submitted, **Start over** clears it, and a row that had failed is
  restored ready to retry. The remote copy needs the `pick-state` function deployed with the new key; until then the
  on-device copy does the job.
- **Want page controls tidied (Dec 2026)** — the Want page now reads top to bottom as: Import file / Paste, the add-by-number
  box (the same bolder 42px box and green-tinted **Add** as the Sort page — Add Inventory's add box matches too), one
  toolbar row with the count on the left and a **Sort:** dropdown on the right, then the actions as an even 2×2 grid —
  **Export XML** / **Email list**, **Mark as submitted** (green) / **Clear all** (red) — all 38px, with the
  "uploaded the list?" hint as a small line underneath.
- **Import / Paste buttons (Dec 2026)** — the Want page and the Add Inventory upload screen drop the file picker, the
  "Or paste CSV / XML" box and their intro text for two buttons, **Import file** and **Paste**, above the add-by-number
  box. Each drops down its own panel (the file chooser, or a text box with its Add / Load button) and tapping the
  other switches, tapping the same one closes it; a failed import re-opens the panel it came from with the error.
  The one-line hint in each panel keeps the "nothing goes to BrickLink until you approve it" note.
- **Sorting the Wanted list (Dec 2026)** — a **Sort** dropdown above the Want page's lines: **Newest added** (the default),
  **Oldest added**, **Part number** (numeric, so 3001 comes before 75192), **Type** (parts, then minifigs, sets, …, each by
  number), **Color**, **Name (A–Z)**, **Quantity (most first)** and **For set / source** (lines grouped by what they came
  from — a set label or note; lines with none last). Each line now records when it was last added to (`addedAt`; adding
  more of a part moves it back to the top of Newest); lines from before that count as oldest, in the order they were added.
  The choice is remembered on this device. The exported / emailed list keeps its own order.
- **Paste CSV / XML on the Wanted list (Dec 2026)** — the Want page's import area (the one with the file picker) now has the
  same **Or paste CSV / XML instead** box as Add Inventory: paste a BrickScan CSV export or a BrickLink wanted-list XML, tap
  **Add pasted list**, and it merges into the list exactly like a file would (same-part lines add their quantities).
  Empty or unreadable pastes say so instead of failing silently. Both the file and the paste go through one shared routine.
- **Search shares the add box (Jan 29, 2027)** — the box at the top of the Sort and Collect pages now also searches the list as
  you type: set number (`75192`), the full ID (`75192-1_SW`), name, theme code, category, or a fig number / name, with
  several words narrowing together (`ge garage`). The count reads "3 of 110 sets", a **Clear search ✕** button (or
  Escape) restores the list, and with no match it says so (a number with no match hints at **Add**). **Add** works as
  before — and empties the box; Enter adds only when what's typed is a set number, and Add on words explains that it
  needs a number. It works together with the Review / WIP filters.
- **Sliders for the 0–10 ratings (Jan 28, 2027)** — in a set's Edit view, **Quality**, **Assembly**, **Box** and **Manual**
  are sliders with tick marks from 0 to 10 (bigger ticks at 0, 5 and 10) and the value written beside them, updating as you drag
  (Box / Manual read "none" at 0; Assembly reads "unassembled" / "n/10 built" / "built"). Assembly starts as *not rated*:
  tap the slider (even without moving it) to rate it, and a small **clear** link puts it back to not rated. The number
  boxes they replaced are gone; Collect cards get the same sliders minus Assembly.
- **Assembly rating and quick turn (Jan 27, 2027)** — each Sort set has an **Assembly** field in its Edit view, on the same
  0–10 scale as Box / Manual / Quality: **0 = unassembled** (in its bags), **10 = fully built**, anything between for a
  partly built set; blank = not rated yet (not shown on Collect cards). It feeds the **QT Score**: assembly is worth 10 points
  (unassembled = 10, built = 0, not rated = 5), so an unassembled complete set turns quickest. To make room the other
  weights came down a little (pieces 20→15, quality 10→8, box 5→4, demand 5→3; total still 100). The rating shows on the
  card's QT line (`Manual 5/10 · 120 pcs · 3/10 built`) and as its own line in the point-by-point breakdown under
  "How it's figured". Existing sets are not rated, so they get the neutral 5 until you set them.
- **Pick the set from a dropdown (Jan 26, 2027)** — the "For" notes (on every Wanted line, and in the add-by-number
  form) now start with a **Set…** dropdown of the sets on your Sort list (not the Collect page), in number order, each
  with how many figs it's still missing — e.g. `75333 · Obi-Wan Kenobi's Jedi Sta… (1 missing)`. Pick a set, optionally
  type the fig / piece (`sw1220 legs`), and Add: the note is `Piece for 75333 sw1220 legs`. A set alone is enough, and
  typing without picking a set still works. (If the Sort list hasn't loaded yet, the Want page loads it and redraws.)
- **"For" notes on lines already on the Wanted list (Jan 25, 2027)** — every line on the Want page now has a small **For
  (set / fig)…** box and **Add** button (Enter works too), so a part that's already on the list — added from Lookup, an
  import, anywhere — can be tagged with what it's for. Each note shows as a removable chip (✕) next to the line's
  existing **From:**; the same part can carry several (one per fig); the notes are the line's REMARKS in the exported /
  emailed list.
- **"For" note on hand-added Wanted lines (Jan 24, 2027)** — for the odd piece you add to complete a fig (a leg piece, a
  head), the Want page's add-by-number form has an optional **For** box: type which set / fig it's for (e.g. `75333
  sw1220 legs`). The line then shows it as a **Piece for 75333 sw1220 legs** chip, and that text is the line's REMARKS in the
  exported / emailed list. Wanting the same part for two figs keeps both notes. Nothing else on the Sort page changed
  (these notes are ignored by **Match to Wanted list**, so one loose piece never makes a set's brick icon look covered).
- **"Check these off in the sets" now follows the Wanted / on-order marks (Jan 23, 2027)** — besides ticking the matched
  figs off in each set, the button now clears those pieces' *on the Wanted list* / *on order* marks on the sets (so they
  don't linger or hide a fig from the bottom Figs to buy list if you untick it later), and — if any were marked — asks
  a second question: **take them off the Wanted list too?** OK lowers or removes the matching Wanted-list lines (so the
  next export doesn't ask BrickLink for figs you now own); Cancel leaves the Wanted list alone. The note says which
  happened. (Figs that were on the Wanted list before the Sort page tracked it need **Match to Wanted list** first so the
  sets know about them.)
- **Fig check: a one-line summary to copy (Jan 22, 2027)** — the results of "Check a fig list against missing figs"
  open with a summary line and a green **Copy** button, sized for an eBay watchlist note (250 characters max), e.g.
  *$45.19 value; 2 figs for set 75333, 1 fig for set 75202 included*. The value is the **Used total** a scan page
  (BrickBuddy etc.) prints in the pasted text; if the paste has none it's every pasted fig at its used value from your
  sets' prices, and the small line under the summary says which. With nothing needed by a set it reads *$12.50 value;
  no figs for sets*. Figs no set needs aren't mentioned. A very long list is cut to fit with "+N more sets", and the
  summary shows its length (e.g. 118/250 characters). **Copy** puts exactly that line on the clipboard.
- **Fig check results: pictures and Go to set (Jan 21, 2027)** — in the Sort page's "Check a fig list against missing
  figs" results, each set row now shows small pictures of the figs that matched (with a ×N chip for more than one,
  like the opened card's tiles) and a **Go to set ↓** button that scrolls to that set's card in the list below, just
  under the sticky header, and flashes it. If the card is hidden by the Review / WIP filter it says so.
- **Lookup spacing evened out (Jan 20, 2027)** — the Lookup page had mismatched gaps (4px between the Set / Minifig
  toggles and the search row, 10px above the toggles). It now follows the Sort page's rhythm: 12px between blocks, 10px
  between the toggles and the search row, nothing doubled up (the back button and results follow the same 12px).
- **Sort page look carried to Collect, Lookup and Manage (Jan 19, 2027)** — Collect already shares the Sort page's add
  box and bars; its summary figures are now bordered tiles like Sort's, and its add box placeholder is shorter. **Lookup**:
  a bolder 42px search box, a green-tinted **Look up** button (red-tinted while it reads **Clear**), and calmer Set /
  Minifig (and Minifigs / Parts) toggles — plain outlines with a soft amber tint on the selected one instead of the solid
  amber fill. **Manage**: the same bolder search box, a red-tinted **Clear**, **Bulk Sale** as a thin bar, and the
  **+ Add to inventory** button is now a small (30px) green-tinted button at the top right instead of a full-width
  amber bar.
- **Original sets on the Collect page (Jan 18, 2027)** — an opened Collect card has an **Original** box beside Review
  and WIP for a set you've had since childhood. Ticked, the card gets a blue tint (and the box a blue outline); it's
  saved on the set (`original`) and only shows on the Collect page — a set moved back to Sort loses the tint.
- **Parts get the Wanted / on-order markers too (Jan 17, 2027)** — what the parts picker's **Add N missing to Wanted
  list** sends is now tracked like figs and manuals. The brick icon on the card is grey, **muted yellow** once the
  pieces still missing (from the picker's last totals) are on the Wanted list, and **white with a dot** once the list is
  marked as submitted; a partly covered set stays grey with a tooltip ("3 of 12 missing pieces on your Wanted
  list"), and a plain white brick still means every part is found. In the picker, a lot that's still missing pieces
  and is on the list carries a small **On Wanted list** / **On order** tag. **Mark as submitted** (Want page),
  **Clear Wanted / on-order marks** (card) and **Clear all**'s warning all include parts, and **Match to Wanted list**
  picks up PART lines whose source names the set (there's no parts list to check them against, so a line only counts
  for a set it names, and a set that already recorded its own share of that lot is skipped).
- **Figs from part-outs: repeat sends and removing the sets (Jan 16, 2027)** — **Send figs to Add Inventory…** (bottom
  of the Sort page) used to skip any fig number already waiting in Add Inventory. Each fig row now remembers which
  part-out sets its pieces came from, so sending again only adds what's new: another set parted out, or another
  piece checked off — a fig that's already waiting just has its quantity raised (the confirm says how many), and
  pressing it with nothing new says so. Add Inventory also gets a **Remove the N part-out sets from the Sort list once
  all their figs are added to BrickLink** box (above the rows, remembered on this device). After a submit, a
  part-out set whose every fig row went in is removed from the Sort list (only if it's still on Part out); a set with
  an unticked or failed row stays. The submit confirm says how many sets will leave, and a note confirms it.
- **Apply this trade (Jan 15, 2027)** — a combined group was only a calculation: the other copies stayed as they were
  and the master could only be sent from the bottom list. Now the group has an **Apply this trade** button (on the
  card, replacing the old disabled one, and in the bottom *Combined sets* row beside *Break up*). It asks first, listing
  each move and each copy's route, then makes it real: figs (and their condition / version), the manual and the box
  actually move between the saved sets, the master gets the route the combine gave it (Sell complete / Sell as-is),
  every other copy in the group — even one that gave nothing — is set to **Part out** (whatever it still holds,
  duplicate figs included, goes on the part-out lists; you can take pieces off it for the master first), and the group is broken up — so each card is ordinary again and the master can **Send to Add Inventory**
  from its own card. What was paid for each set is left alone. The master keeps a `tradedFrom` note, so its listing's
  remarks still say "(figs/manual from 75192-1_SW)".
- **The send button follows the decision (Jan 14, 2027)** — on a Sort card the last button in the action row now
  depends on what you've decided: **Sell complete** (once every fig is in hand) or **Sell as-is** → green **Send to
  Add Inventory…**; **Add to collection** → purple **Add to Collection…**, which moves the set to the Collect page
  (after the usual confirm). Anything else is a disabled button that says why: *Decide first to send* (no decision),
  *Waiting on N figs* (Sell complete with figs still missing — tick them in, or switch to Sell as-is), *Part out…* /
  *Combined…* / *Saved for later* (those go out from the lists at the bottom).
- **Opened card: compact action row + "Got it" ticks (Jan 13, 2027)** — the buttons that had piled up under the figs
  (add figs / manual to Wanted, clear marks, send to Add Inventory) are one wrapping row of small 28px buttons
  (`+ 2 figs to Wanted`, `+ Manual to Wanted`, `Clear marks`, `Send to Add Inventory…`) — two short lines on a phone
  instead of four tall ones. Each tile in **Figs needed** has the fig number above its picture (the link into Lookup), a small green ✓ on the picture's bottom-right corner (the ×N count badge keeps the top-left), and the price below — the two tap targets are at opposite ends of the tile: tap it when a fig
  arrives to mark one piece in hand (a 2-piece lot takes two taps); the fig turns plain white and the ✓ goes away
  once the lot is complete — no need to open Edit.
- **Match to Wanted list (Jan 12, 2027)** — figs and manuals that were already on the Wanted list before the Sort page
  tracked it (a Lookup tap, an import, an earlier bulk add) get their yellow marks from one green **Match to Wanted
  list** button in the summary's Jump to row. It reads the Wanted list and, for each set here that still lacks a fig
  or its manual, uses a matching line: a line counts for a set unless its sources name only *other* sets, every wanted
  piece is used once, and pieces a card already marks come off first. It asks before marking and is safe to run
  again (it finds nothing new). Matched pieces show yellow; tap **Mark as submitted** on the Want page to turn them
  white if they've already been uploaded.
- **Wanted / on-order markers on the Sort card (Jan 11, 2027)** — the minifig and manual icons in a card's strip now
  say where each missing piece stands: **grey** = not sent anywhere, **muted yellow** = on your Wanted list,
  **white with a small yellow dot** = on order (a lit white icon with no dot is a fig you have). The opened card's
  "Figs needed" tiles get the same yellow / white outline, and its tooltip reads e.g. "2 of 5 figs · 1 on order ·
  2 on your Wanted list". Marks are recorded per set (`figsWanted`, `figsOrdered`, `manualWanted`,
  `manualOrdered`) by every way of adding to Wanted: the card's **Add N missing figs** and new **Add manual to
  Wanted list** buttons, and the bottom lists' **Add all** buttons (which also leave out whatever a card already
  added). The workflow for "on order": on the **Want** page, after you've exported / emailed the list and uploaded it
  to BrickLink, tap **Mark as submitted** — everything from the Sort page that's on the list turns white (it can't
  tell when you actually buy something; this just says it's on order). **Clear all** warns if some figs are
  still only yellow, and each card has **Clear Wanted / on-order marks** to put its figs and manual back to grey.
- **Remove from the Sort list once it's in BrickLink (Jan 10, 2027)** — every set row that came over from the Sort page
  (per-card or bottom send) has a **Remove from the Sort list once it's added to BrickLink** box in Add Inventory.
  It starts unticked and remembers your last choice on this device; the submit confirm says how many will also
  leave the Sort list. The set is only removed after BrickLink accepts that row (a failed row stays on the Sort
  list), and the row then shows "Removed from your Sort list ✓".
- **Send one set to Add Inventory from its card (Jan 9, 2027)** — the card has a green **Send to Add Inventory…**
  button (under the Parts check box) that puts just that set in Add Inventory for review: complete when nothing is
  missing, otherwise as-is with the figs on hand (marked Incomplete, description lists what's missing); a set
  already waiting there isn't added twice. The bottom lists' sends (ready sets, figs from part-outs) are unchanged
  — they don't remove anything from the Sort list; a set leaves it only with its own **Remove** button or
  **Move these … to the Collection page…**. Add Inventory now has **← Back to Sort List** (back to the same
  spot) when you arrive from any of these sends.
- **Add one set's missing figs to Wanted (Jan 8, 2027)** — in the opened card's **Figs needed** box there's an
  **Add N missing figs to Wanted list** button (asks first; each lot goes on the Wanted list as a minifig labeled
  with the set; Rebrickable-only figs without a BrickLink number are skipped). It remembers what it sent on the set
  (`figsWanted`: fig → pieces), so pressing it again — or after finding a few — never doubles up. The overall
  **Figs to buy** list at the bottom still has its **Add all to Wanted list** button, but now leaves out whatever
  was added from a card (with a line saying how many), so the total and the Wanted list stay in step.
- **Sort page top: matching thin bars (Jan 7, 2027)** — "Check a fig list…" is now the same thin, muted bar as "Rates &
  assumptions" (32px), and the add-a-set box is taller (42px, larger text) so it's clearly the main control.
- **HTML codes in names fixed (Jan 6, 2027)** — BrickLink sends some text with codes in it (`&#40;` for `(`, `&amp;` for
  `&`); the Sort card's category line ("Icons &#40;Creator Expert…&#41;") showed them raw. Category paths are now
  decoded when they're built (BrickLink's list and Brickset's themes), and the saved list is tidied once on load
  (set names, category paths, fig names) and saved back, so existing cards fix themselves.
- **Sort page top tidied again (Jan 5, 2027)** — **Rates & assumptions** moved down to sit under the summary card and
  is a thinner, quieter bar; the add-a-set box has a stronger edge and a green-tinted **Add** button; in "Check a fig
  list…" **Check** is green-tinted and **Clear** red-tinted.
- **Sort summary in block style (Jan 4, 2027)** — the top of the Sort page is blocks and buttons rather than links:
  "Rates & assumptions" and "Check a fig list…" are full-width block buttons with a ›/⌄ marker, the summary figures
  are bordered tiles (still tappable, jumping to their list), and the jump links are a **Jump to** row of buttons
  (Combined sets, Figs to buy, Manuals to buy, Pull from inventory, Collection, Saved for later — the ones with a
  count only show when there's something in them). The ↑ Summary link on each list is a small bordered button.
- **Card buttons colored (Jan 3, 2027)** — on a Sort / Collect card, **Edit** has a purple outline, **Save** a green one and
  **Remove** stays red, so the three that act on the card itself stand apart from Review / WIP / Decision.
- **Fig links on the opened Sort card (Jan 2, 2027)** — on the opened card (no need to tap Edit) every fig tile in
  "Figs kept" / "Figs needed" has its number as a blue link that opens that fig in Lookup. The Lookup page now
  puts **← Back to Sort List** (or Collection) right at the top, above the search box, and it returns to the same
  spot in the list. Rebrickable-only figs (no BrickLink number yet) stay plain text.
- **Add Inventory add-by-number: set names (Dec 31, 2026)** — typing a bare set number (e.g. `31153`) and choosing
  Type = Set now looks up BrickLink's `31153-1` (and files the row under `31153-1`), as the Lookup page does, instead
  of finding nothing; and the name shown is cleared whenever the number or type changes, so a name from the
  earlier lookup (the form starts on Part, where `31153` is a Duplo accessory) can no longer stay under the wrong
  item. The Wanted List add-by-number form got the same two fixes.
  **Descriptions:** a set always starts with a **blank description**, new or used, whichever way it arrives (add by
  number, CSV or XML — unless the file carries its own note); parts and figs get "Taken straight out of
  packaging. Fast shipping!" when New and "Typical light playwear, otherwise excellent condition. Fast shipping!"
  when Used. Sets sent over from the Sort page still get the description written from the set's logged condition.
- **Sort and Collect remember their own ranking (Dec 30, 2026)** — the "Newest first / Rank by …" drop-down is
  kept separately for the Sort page and the Collect page, so changing one no longer changes the other (also
  kept apart when the app restores where you were).
- **Jump links on the Sort page (Dec 29, 2026)** — each figure in the summary card at the top is a tap target
  (marked ↓) that scrolls to the list that goes with it: Sell complete and Sell as-is → *Ready to sell*;
  Part out, Figs to sell and Bulk → *Sets going to bulk*; the footer's "combined sets", "in your collection"
  and "saved for later" → their own lists; and a "Jump to:" line reaches *Figs to buy*, *Manuals to buy* and
  *Pull from your inventory*. Every list title has a small **↑ Summary** link that scrolls back up. The scroll
  lands just under the sticky header; the last lists can't reach the top of the screen, so the page simply
  scrolls to its end. With nothing decided yet there are no lists, so the links go to the (hint) block.
- **Missing parts → Wanted list (Dec 26, 2026)** — the parts picker has **Add N missing to Wanted list**
  (asks first; adds every lot's not-yet-found pieces as parts, labelled with the set, and remembers what it
  sent so pressing again — or after finding a few more — never doubles up) and **Copy missing list** (one line
  per lot: `3001 · Red · ×2 · Brick 2 x 4`).
- **Review and WIP bookmarks (Dec 11 / Dec 24, 2026)** — an opened Sort or Collect card has two toggles
  in its button row (Edit / **Review** / **WIP** / Decision / Remove): **Review** (a yellow border —
  cards to circle back to) and **WIP** (a blue border — sets you're sorting through right now). A
  card can carry both (yellow with a blue ring). They're bookmarks only (`review` and `wip` on the
  entry, saved with the list): no numbers or lists change. Once any card is flagged the header
  shows **Only Review (N)** and/or **Only WIP (N)** buttons; tapping one hides every other card
  ("Showing WIP (N) ✕", tap again to clear), the other swaps the filter, and Expand all only touches
  the visible cards. The buttons and the count update the moment a flag is ticked (a flag's
  button appears with its first card and goes with its last). The filter is remembered on the device, and the header count reads "53 sets ·
  4 Review · 2 WIP".
- **Save keeps the card in view (Dec 12, 2026)** — closing a tall card (Save in the Edit view,
  or the ▴ "show less" caret) used to leave it above the screen: the page was anchored to
  where the card's top had been, which was far off-screen when you'd scrolled down to the
  Save button. `sortKeepAnchored` now brings a card that shrank, and whose top was above
  the page header, back to just under the header.
- **Status icons on every card (Dec 9, 2026)** — the top of each Sort card shows small
  icons: a box, a manual, and one minifig per fig in the set (`sortIconsHtml`). Present =
  lit (white / off-white), missing = dimmed; a fig is lit once you've checked it off. Up to
  8 figs are drawn, then "+N"; sets with more than 5 figs put the strip on its own row.
  The "x/y figs" text is gone from the card (the icons say it), the combine ⇄ icon sits
  right after the fig icons, and the verdict badge (Sell complete, Part out…) stays at the
  card's right edge. Hover / long-press gives the detail (box and manual
  ratings, "3 of 5 figs"). They sit beside the set number when there's room and drop to an evenly spaced row under it when there isn't (`fitSortIcons` measures each card, so it holds at any width / fig count and re-checks on resize). They show collapsed and open.
  Cards in a combined group are drawn as they'll be after the trade (`sortComboViewOf`):
  the icons, the Value / Profit / ROI numbers and the fig boxes come from the adjusted
  copy — the one that received figs / the manual / the box lights them up, the one they
  came from goes dim — and the copy something was taken from has its name and numbers
  slightly dimmed (the set number, icons and the "Combined: …" line stay at full strength).
  Combine suggestions also got stricter: a suggestion now needs figs or the manual to
  move (a box alone never counts), "nearly complete" means at most a fifth of the figs
  (at least one) still missing, and a pair is evaluated the same way whichever copy asks (when two ways to trade are worth the same, the one that moves the fewest things wins — a manual rather than three figs),
  so both cards of a pair carry the same tooltip.
- **Use mine — pull a fig from your inventory into a set (Dec 8, 2026)** — in a set's
  edit view, a missing fig that's in your BrickLink inventory has a **Use mine — take one
  off my inventory** button under its "In your inventory" line (`handleSortUseMine`). It
  picks a Stock Room copy first (not for sale anyway), then the cheapest live listing
  (after any sale rate) — the order the cost math already assumes, across a fig's
  alternate versions — and asks you to confirm exactly what changes on BrickLink: the
  listing is lowered by 1 (`inventory-update` with quantityChange −1), or removed
  (`inventory-delete`) if it was the last one. Only once BrickLink accepts that is the fig
  checked off in the set (and, for an alternate, its version remembered); a refusal is
  reported and nothing is checked off. The inventory is then reloaded, so the Pull from
  your inventory list and the costs update. It won't run with unsaved edits in Manage
  Inventory. The fig's row then carries a green note — "✓ Taken from your inventory:
  Stock Room A copy, Dec 8 · live listing at $9.99, Dec 8" (one entry per copy; `fromInv`
  on the fig, saved with the set and kept through a price refresh).
- **Paste CSV / XML into Add Inventory (Dec 5, 2026)** — under the file picker on the Add
  Inventory page, an "Or paste CSV / XML instead" box with a **Load pasted text** button.
  The file picker now also takes `.xml`. Both go through `loadInventoryFromText`:
  text starting with `<` is read as BrickLink inventory XML (one `<ITEM>` per lot; its
  fields — ITEMTYPE, ITEMID, COLOR, CONDITION, QTY, PRICE, … — are read like the CSV's
  columns, and the public DESCRIPTION is used as the description, falling back to
  REMARKS; the private REMARKS stays in Remarks), anything else as a BrickScan CSV. A
  set's SUBCONDITION / COMPLETE (C / I / S) and a STOCKROOMID of A–C carry over.
  BrickLink's XML has no item or color names (the CSV does), so rows without them are
  filled in after the review screen is up (`fillInventoryRowNames`: item names from
  BrickLink three at a time, color names from the color list; the screen redraws as
  they land, but never while a field is being edited). Unreadable XML or no rows gives a
  message instead of an empty screen.
- **Check a fig list against missing figs (Dec 4, 2026)** — a "🔎 Check a fig list
  against missing figs" panel at the top of the Sort page. Paste figs (one per line, or
  comma / tab / semicolon separated; a quantity as "x3", "3x" or a Qty column; extra
  text like names, prices and links is ignored — a scanner extension's output with a
  "#sw0792" line, BrickLink links and "Used: $10.51 34 sold" lines per fig works pasted as
  is: links are dropped first so each fig counts once per entry (two entries of the same
  fig = 2), and "No match" entries are skipped) or **Import CSV…** (a header row with a Qty column is
  understood; imports add to what's in the box), then **Check**
  (`sortParseFigList`, `sortFigMatch`). It matches the list against the figs still
  missing on the sets in the Sort list (either version of a fig with alternates counts;
  every set is checked, including ones set to Part out or Keep, since the list may be an
  eBay lot you haven't bought yet), filling the sets closest to done first, and shows
  each set it would help ("completes it" / "N still missing", which figs, its current
  decision), how many of the missing figs the list covers, and any figs in the list no
  set needs. Each set also shows how the figs would change its numbers — "Your decision,
  Part out $358 → with these figs, Sell complete $450 (+$92)" (or the app's own pick
  when undecided), with a count of sets that would change best route. Nothing
  changes until **Check these N off in the sets…** (confirmation first), which ticks the
  figs off, remembers which version of an alternate was found, saves, and clears the
  box — the Figs to buy / Ready to sell lists update from there.
- **Ready to sell → Add Inventory** — a "Send these sets to Add Inventory…" button
  under the Ready to sell list puts each set there as a row to review (confirmation
  first; nothing reaches BrickLink until it's submitted in Add Inventory). Each row is a
  Used set (qty 1) at the estimated sale price (what the set is worth before the cost
  of figs/manual to buy), Complete when every fig is there and the pieces are 100%
  complete and Incomplete otherwise (Sell as-is sets with figs missing), with the sort
  ID (e.g. `75342-3_SW`) in the private remarks and a description written from the
  Sort entry (`sortSetDescription`): "Set in {Quality}/10 condition", then either
  "with all figs accounted for in great/good/fair condition overall" (from the worst fig
  condition you set) or "Missing figs: sw0927 Han Solo, Tan Legs; sw0215 …" (each missing
  fig's number — both versions for alternates, "sw1334a/sw1334b" — and BrickLink's full
  description, separated by semicolons, with ×N for more than one; with three or more
  figs missing (copies counted) it's just their numbers — "sw0927, sw0215, sw0100 ×2"),
  "approximately N% of the pieces" when
  Completeness is under 100, then the manual and box ("Manual included (7/10) with no
  box." / "...and box (6/10)." / "No manual; box included (6/10)." / "No manual or box.")
  and "Fast shipping!". It's editable in Add Inventory before submitting. A set already handed over isn't added
  twice. This sits beside the existing "Send figs to Add Inventory…" for part-outs.
- **Alternate figs (Nov 15, 2026)** — BrickLink's set parts list groups figs that can
  stand in for each other (a set's sw1334a / sw1334b) under one match number;
  `item-subsets` now passes it through (`matchNo`). The Sort List used to drop the
  alternates and keep only the main version. Now the alternates hang off the main fig
  (`alts`) and count as one fig: its row has a "which do you have?" chooser with each
  version's price, tapping one says that's the one you have (and ticks the fig; tapping
  it again clears it), and `variant` remembers the choice across refreshes. A fig you
  have is valued at the version you chose (the row, "Figs kept", part-out value and
  weight all follow it); one you don't have yet is bought at the cheapest version (the
  "Figs needed" tile, the cost, Figs to buy and its Wanted list entry show that
  version), and its value in the set is the average of the versions' prices until you
  choose. Every version's prices are fetched. Limitation: your own inventory copies
  (the Pull list) are still looked up under the main version's number only.
- **Brickset and Rebrickable behind the Sort List (Nov 9, 2026)** — built during
  BrickLink's outage, and Brickset's counts now also feed Demand with BrickLink up.
  `netlify/functions/brickset-set.js` looks a set up on Brickset's v3 API (needs the
  `BRICKSET_API_KEY` env var in Netlify; written from Brickset's docs and not yet run
  against the live service): name, year, theme, pieces, weight and `ownedBy` /
  `wantedBy`. The Sort List keeps that on the set (refreshed at most every two weeks,
  since Brickset limits calls) and the **Demand** score's set half is now
  wanted / (wanted + owned) — Ryan's spreadsheet measure — falling back to
  BrickLink's sold-vs-listed when Brickset has nothing. When BrickLink doesn't answer
  for a new set, the card is filled from Brickset (name, theme code, pieces, weight)
  and its minifigs come from Rebrickable's CSV data,
  `public/data/rebrickable-set-figs.json` (9,457 sets; rebuilt with
  `python3 tools/build-rebrickable-figs.py`, which downloads Rebrickable's public CSV
  files — check their Downloads page for terms), not their overloaded API. Rebrickable's
  figs have their own numbers (`fig-004002`), so they're provisional: shown by name and
  Rebrickable picture, marked "pending", and left out of the Wanted / Add Inventory
  hand-offs. "Fetch missing data" later replaces them with BrickLink's and carries the
  ticks, condition and your own cost over by matching names within the set (at least
  half the words in common). Prices still need BrickLink (or hand entry). BrickLink
  answering with an empty item (no name — it does that while recovering) counts as a
  failed lookup, so the fallback runs then too; and whenever BrickLink leaves a set's
  name, weight, piece count or theme code blank, Brickset fills it, and if BrickLink
  lists no minifigs but Rebrickable knows some, Rebrickable's are used provisionally.
- **Picture fallback (Nov 9, 2026)** — every thumbnail that comes through BrickLink
  (`/api/item-image`) now has a second address tried when it won't load: for a set,
  Rebrickable's picture (`cdn.rebrickable.com/media/sets/{set number}.jpg`, so every
  set page in the app gets it), and for a minifig, the picture of its Rebrickable twin.
  The twin is found by matching names within the set against
  `rebrickable-set-figs.json` (at least half the words in common), done once per page
  load for figs on the Sort list that haven't been tried (and for sets as they're
  added or refreshed), and saved on the fig (`img`) so it works offline. Figs without
  a match, and parts, keep the plain placeholder.
- **Box sizes removed (Nov 1, 2026)** — the "Box used" picker on order pages and
  the "Box choices logged" tally on Sales Stats are gone. The saved per-order
  `boxChoice` data in the `actions` blob is left in place (and still synced), just
  not shown anywhere.
- **Mark all as logged** — when Order Lookup (browse view, not searching) has
  orders still counted as unlogged in the spreadsheet — from the full history or the
  open-orders list — a line at the top says how many and offers "Mark all as logged"
  (with a confirmation), which sets the explicit logged flag on every one. Built for
  backfilling after the order-action flags were lost (see below); orders before
  `SPREADSHEET_LOGGED_THRESHOLD` already count as logged without it.
- **Saved-state overwrite protection (Oct 31, 2026)** — after the order
  actions (drive thru / feedback sent flags, box sizes, logged flags) were found
  reset, the app no longer lets a device that hasn't read the stored copy write
  over it: picks, order actions and the Wanted bank each refuse to push until
  this page load has successfully read their stored copy (they retry the read
  and push the merged result once it works), and the `actions` write is merged
  into the stored copy server-side in `pick-state` (flag maps only grow; box
  choice / logged flags take the incoming value per order) so a near-empty
  write can't erase it. The original cause couldn't be proven — Netlify keeps
  about an hour of logs and Blobs contents can't be read from the sandbox — but
  this was the path that allowed it (e.g. a cleared phone cache followed by a
  push before the stored copy loaded).
- **Inventory quantity writes (fixed Oct 20, 2026)** — on BrickLink's Update
  Inventory call, `quantity` is a *difference to add* (negative to
  subtract), not the new total; both client libraries say so. From Oct 9
  until the fix, the app sent each listing's full quantity on every
  `inventory-update` write — price edits, quantity edits, bulk-sale
  starts/ends, per-card sale % edits — so each write added the listing's
  quantity to itself, silently inflating stock. The function now takes
  `quantityChange` (new minus the quantity the page loaded; 0 for any edit
  that isn't a deliberate quantity change), ignores a bare `quantity` from
  an old open page, and returns BrickLink's resulting quantity, which the
  page adopts (and flags if it differs from what was typed). Manage
  Inventory also has a "Quantity (high→low)" sort for finding inflated
  listings. Netlify only keeps about an hour of request logs on this plan,
  so which listings were hit can't be reconstructed from them.
- **Remembers where you were** — iOS drops a page that's been in the
  background a while (a home-screen icon is no different from a Safari tab
  in that), and the app then loads from scratch; before this it always
  opened on the Orders list, because "which page" only lived in memory.
  When the app goes to the background (`visibilitychange` → hidden /
  `pagehide`, the last moment iOS reliably gives a page) it writes a small
  snapshot to localStorage (`bl-assistant-ui-snapshot-v1`): the page, scroll
  position, the Manage Inventory browse level/sort/search, the active Lookup
  number, Order Lookup's search, the Sort List's ranking and open cards,
  and which order is open. The next fresh launch reads it once, after the
  login check, and goes back there (an open order waits for the order list
  to load first; scroll waits for the page's content, and gives up on the
  first touch). Snapshots older than 30 days, unreadable ones, and any
  junk values are ignored. Nothing is saved while the login screen is up,
  or while a restore is still in flight. Not kept on purpose: unsaved
  Manage Inventory edits, open sale drafts, Add Inventory work in progress.
  iOS can clear localStorage for home-screen apps, in which case there's
  just no snapshot and it opens on Orders as it always did.
- **Sales Stats** — a page under its own top-level "Stats" category:
  order count, total sales $, and average order value, broken down by
  year and month, "just for a quick reference" per Ryan's own framing —
  not a full sales dashboard. Deliberately kept to order-level fields
  only (date, status, grand total, item count) rather than pulling each
  historical order's line items too — Ryan explicitly didn't want this
  brushing up against BrickLink's 5,000 requests/day limit, and per-item
  data (which is what a theme/category breakdown would need) means one
  extra API call per historical order, versus the single call this page
  actually costs. `GET /api/order-stats` wraps `GET /orders?direction=in`
  — but no status filter alone isn't enough for true full history:
  BrickLink's Get Orders also splits orders into "filed" (archived off
  the Orders Received page — Ryan's own normal habit for keeping that
  page manageable) and "unfiled" (still showing there), independent of
  status, via a `filed` query param that defaults to unfiled-only (two
  independent client libraries agree on this). First shipped without it
  and Ryan immediately caught the gap ("only pulling in the orders that
  are on the orders page") — fixed by firing both `filed=false` and
  `filed=true` calls and merging/de-duping the results by `order_id`,
  rather than assuming "no status filter" alone meant "everything" (it
  doesn't — `filed` is a separate, independent axis this app's own
  `/api/orders` never needed to touch, since a pick list only wants
  current/unfiled work anyway, so that endpoint was deliberately left
  alone). Two unpaginated calls total for full order history either way,
  not one per order or per year. Aggregation by
  year/month happens client-side (`computeOrderStats()`), same
  "backend fetches, frontend rolls up" split Manage Inventory's stats
  banner already uses. Every returned order — including
  `CANCELLED`/`PURGED`/`NPB`/`NPX`/`NRS`/`NSS`/`OCR` statuses — is folded
  directly into the year/month order/item/revenue sums; there's no
  separate exclusion path. This was a deliberate reversal of an earlier
  version that excluded those statuses as "never a real sale": Ryan
  pointed out they aren't a special "problem" bucket needing their own
  callout at all — BrickLink purges orders from its own UI after 6
  months regardless of status, so for anything that old, the date and
  amount still coming back from this API call is often the only
  surviving record, and it should just count toward the overall totals
  like everything else. A footnote still calls out any order in a
  different currency than the rest — still counted toward orders/items,
  just excluded from the $ total, the same defensive single-currency
  assumption the orders list's own "in process" total already makes.
  Fetched once per session (`statsRows`, cached like `manageInventoryRows`)
  rather than on every visit to the page.
- **Label Prep** — a page under the Orders category (shipping labels are
  part of order fulfillment, not inventory), unrelated to BrickLink
  itself: shrinks a 4x6 Pirate Ship shipping-label
  PDF/image, rotates it, and places it in one corner of a fresh 4x6
  canvas, so the blank remainder can be used as tape on small boxes
  (Ryan's own workflow — Labelife, his label printer's app, is too
  clunky to do this shrink/rotate/position itself). Entirely client-side:
  no server round-trip, nothing touches a Netlify Function, so shipping
  labels (real customer addresses) never leave the browser. Rotation and
  position are one-time settings (persisted to `localStorage`), not a
  per-label adjustment — set once for however Ryan actually tapes boxes,
  then every label after that gets the same treatment automatically.
  Content size is locked at a fixed 64% (`LABEL_SCALE`), not user-adjustable:
  the original 50% left a visible gap in Ryan's first real-world test with
  actual Pirate Ship labels, a 25–100% slider went in next to let him tune
  it against his real printer's margins, he found 67% by feel as the
  correct fill size and asked to drop the slider and hardcode that
  number — then, testing the result, clarified he actually wanted a small
  buffer around all three edges the rotated content sits near (top, left,
  and right; bottom is untouched — it's meant to stay mostly blank as the
  tape area), not just flush/filled. At 67% the rotated footprint was
  wider than the canvas itself and briefly overflowed past the left edge
  while sitting flush against the right, so the size was nudged down
  slightly to 64% — just enough for `LABEL_EDGE_BUFFER` (2% of canvas
  width) worth of margin on every edge a given rotation/position touches,
  applied generically per position (not special-cased to top-right).
  PDF rendering uses `pdfjs-dist`, vendored locally under
  `public/vendor/pdfjs/` rather than pulled from a CDN (this app has no
  other external script dependencies, and CDN reachability had already
  been flaky more than once in this session). Deliberately pinned to the
  4.x line, not latest (6.x): 6.3.289 uses
  `Map.prototype.getOrInsertComputed`, a very new JS proposal not yet
  universally supported — it threw `getOrInsertComputed is not a
  function` in real testing. Since `index.html`'s own script is one big
  classic (non-module) script but `pdfjs-dist` ships ESM-only, a small
  bridge module (`public/vendor/pdfjs/pdfjs-bridge.js`) imports it and
  hands it to the rest of the app via `window.pdfjsLib`.
  Output is a PDF (not a PNG) at the label's own physical page size, via
  `pdf-lib`, vendored the same way under `public/vendor/pdf-lib/` (its
  own bridge module hands it to the classic script via `window.PDFLib`;
  pdfjs-dist only reads PDFs, it can't write them). PNG-via-data-URL was
  the original approach, but the download button did nothing on iOS
  Safari/WebKit — the same engine that mishandled `Set-Cookie` from
  `fetch()` earlier in this app — because WebKit doesn't reliably honor
  `<a download>` for `data:` URLs. Switched to a `Blob`/Object URL
  instead, which either downloads directly (desktop browsers) or opens
  in Safari's own PDF viewer with a working Share/Save-to-Files button,
  so it degrades gracefully rather than silently failing. The downloaded
  file keeps the uploaded label's own filename with `-2x3` appended
  (e.g. `label-2x3.pdf`), not a generic name.
- **Manage Inventory** — the default page under the Inventory category,
  for editing Ryan's *existing*
  live BrickLink listings (hundreds of parts/figs, a few dozen sets) —
  different from Add Inventory, which only stages brand-new rows for a
  one-time bulk create. `GET /inventories`
  returns everything in one unpaginated call (confirmed against real
  data — 842 real rows, no `page`/`cursor` params in the response), so
  the page fetches the whole list once and filters client-side rather
  than rendering ~800 cards at once, which would be slow on a phone and
  mostly useless to scroll through. Results are capped at 50 matches
  with a "refine your search" note past that. Color and the item itself
  aren't editable — both are part of a listing's identity, not something
  you'd change after the fact — and there's no Bin field: BrickLink's
  own inventory data has no such concept at all (confirmed against the
  same real response), so the Bin shown on Add Inventory only ever came
  from Ryan's own CSV export, not from BrickLink.
  Edits are staged locally (same "review, then submit" batch model as
  Add Inventory, not auto-save-per-field) and tracked as dirty against a
  snapshot of what was actually loaded — surviving a change of search
  term — until Submit pushes only the changed rows to
  `PUT /inventories/{id}` (`inventory-update.js`), a partial update per
  BrickLink's documented behavior for that endpoint (only the sent
  fields change; nothing else on the listing is touched). Field names
  for both endpoints (`bulk`, `bind_id`, etc.) were confirmed against a
  real response via a temporary debug endpoint, hit directly by Ryan
  from his phone (same live-verification pattern used earlier for order
  contact/payment fields and price guide data), rather than assumed from
  memory of BrickLink's API — real field names turned out to differ from
  what general knowledge of the API would have guessed (`bulk`, not
  `bulk_qty`).
  When the search box is empty, the screen defaults to a browse screen
  instead of a bare "type to search" hint: item type breakdown (PART,
  MINIFIG, SET, ...) → within a type, a theme/category breakdown → the
  filtered item list at that point, reusing the same item cards search
  results use. Each inventory row already carries a `category_id`
  (confirmed against a real captured order-items response, see
  `order-items.js`); a new `GET /categories` endpoint (`categories.js`,
  same in-memory-cache pattern as `colors.js`) supplies BrickLink's
  category tree (`category_id`/`category_name`/`parent_id`), which gets
  walked from each item's leaf category up to its top-level ancestor
  (`parent_id` 0) client-side. For Sets and Minifigs that top-level
  ancestor is a real LEGO theme (Star Wars, Technic, City, ...); for
  Parts it's BrickLink's own physical-category tree (Bricks, Plates, ...)
  since most parts don't have a real theme — the browse screen says so
  explicitly rather than mislabeling that grouping as "theme". Searching
  still works exactly as before and takes over the results area
  regardless of where you've drilled into the browse screen; clearing the
  search returns to wherever you left off browsing.
  Once you're down at a flat item list — either a theme's items or the
  Recently Added list below — a sort control offers item number
  (low→high, the longstanding default, or high→low) and, when dates are
  available, newest/oldest first. A top-level "Recently Added" tile
  (next to the type breakdown) shows items added in the last 15 or 30
  days (toggleable, defaults to 30), counted and filtered from the same
  `dateCreated` field the date sort uses. That field (BrickLink's
  `date_created` on the Inventory resource) is passed through by
  `inventory-list.js` but isn't yet confirmed against a real captured
  response the way the rest of the shape is — it's documented by the
  same real JS client library (`ryansh100/bricklink-api`) that already
  proved reliable once this session (it correctly predicted the
  `is_retain`/`is_stock_room` requirement Ryan's live API testing then
  confirmed). Both the date sort options and the Recently Added tile
  check at runtime whether any row actually has a `dateCreated` and
  quietly don't appear if not, rather than offering a feature that can't
  work — so this needs Ryan's next real visit to Manage Inventory to
  confirm one way or the other.
  Every card here (search results, a theme's item list, Recently Added —
  they all reuse `manageInventoryCardHtml()`) also has the same "View on
  BrickLink ↗" link the order-detail page's item blocks have, built by
  the same `bricklinkCatalogUrl()`. Submitting is a "Submit N changes to
  BrickLink" button that, like Add Inventory's, is mirrored into a
  sticky topbar row (`#topbarManageSubmitRow`, synced from the same
  `updateManageInventorySubmitBar()` that already kept the in-page one
  current on every field edit) so it's reachable without scrolling to
  the bottom of a long edit session — shown only while there's at least
  one unsaved change, same as the in-page copy.
  A stats banner (lot count, total item/piece count, total $ value —
  `manageInventoryStats()`) sits above the tiles/list at every level of
  the browse screen: overall totals across the whole inventory at the
  top, that type's totals once you've picked a type, and that
  theme/category's (or Recently Added's) totals once you're down to a
  flat list. "Lots" and "items" are deliberately two different numbers —
  a lot is one listing (BrickLink's own unit, one row per
  item+color+condition), items is the sum of quantities across those
  lots — which is also what the flat list's old plain "N items" count
  was actually mislabeling (it was counting lots, not pieces); that
  label is gone now that the full stats banner covers it. The $ figure
  has its own "total value" caption underneath, matching the "lots"/
  "items" captions on the other two numbers (lowercase, same as those).
  A dirty row (unsaved edits) is highlighted with a plain amber
  background (`.item-row.row-dirty`, same `--accent-soft` tint
  `.item-row.partial` already uses for a mid-count multi-qty pick on
  the order-detail page) rather than the left-edge accent bar it used
  to have (`box-shadow: inset 3px 0 0`) — that bar read as visually
  off-center rather than as a highlight.
  The submit bar (in-page and its sticky topbar mirror) now also shows
  a "Cancel changes" button next to Submit whenever there's at least
  one dirty row, reverting every dirty row to its loaded snapshot
  (`handleManageInventoryCancel()` — purely local, no BrickLink call,
  since nothing's reached BrickLink yet at that point) after a confirm
  prompt, the same way Submit's own confirm prompt guards the opposite
  action.
  Every editable Price field (here and on Add Inventory) is normalized
  to exactly three decimal places by a shared `formatPriceInput()` at
  the moment a row's `unitPrice` is first set — from BrickLink's own
  `unit_price` on load, from a CSV import, or from tapping a
  price-guide suggestion — rather than only at display time the way
  `formatCurrency()` already worked. BrickLink's own value carries an
  extra trailing zero past that (e.g. `"0.1500"`), which used to show up
  verbatim in the editable field itself. Three, not two: real BrickLink
  precision goes to tenths of a cent — a genuine convention for common
  parts priced in bulk (e.g. $0.015 each across a 1000-piece lot) — so
  rounding to two decimals the way `formatCurrency()`'s aggregate-total
  display does would have silently truncated a real sub-cent price
  rather than just trimming a padding zero.
  Each card also has a "Delete" button — a dedicated one, not a
  quantity-zero workaround (BrickLink's real delete is its own endpoint,
  `DELETE /inventories/{id}`, confirmed against the same client library
  that already proved accurate once for Create Inventory's `is_retain`/
  `is_stock_room` requirement). Marking a row for delete fits the same
  "review, then submit" staging model as an edit rather than deleting
  immediately: it counts as dirty, tints the whole card the danger color
  (same `--danger-soft`-on-transparent-border pattern `.row-dirty`
  already uses with `--accent-soft`), disables its fields (nothing to
  edit on something about to be deleted), and shows an "Undo delete" in
  the button's place until Submit is actually tapped and confirmed. A
  submit with both edits and deletions pending fires `PUT
  /inventories/{id}` for the edited rows and the new `inventory-delete.js`
  (`DELETE /inventories/{id}`) for the marked ones in parallel, one
  request per endpoint; a deleted row that succeeds is spliced out of the
  list entirely on response, rather than lingering as a "deleted" success
  card for something that no longer exists on BrickLink to edit or
  delete again. Cancel clears a pending delete mark the same way it
  reverts a field edit.
- **Order weight + box choice** — on the order detail page, toward the
  start of laying groundwork for a future shipping-box-size suggestion.
  Weight shows in lbs/oz (`formatWeightLbOz()`) under the order total,
  sourced from `contact.weightG`. That field comes from BrickLink's own
  `total_weight` on the single-order detail call (`GET /orders/{id}`) —
  confirmed via a temporary debug endpoint
  (`netlify/functions/debug-box-baseline.js`, still present, not yet
  deleted) against 7 of Ryan's real orders: `total_weight` isn't present
  on the orders-list endpoint at all (always null there), only shows up
  on the per-order detail call, and its value is in **grams**, not
  kilograms as an initial third-party source suggested — confirmed by
  matching it exactly against a manual per-item weight × quantity sum on
  every order checked.
  Below that, a "Box used" row (Large/Medium/Small/Mailer buttons,
  `renderBoxChoiceSection()`) lets Ryan record which of his three box
  sizes or the small mailer he actually used for that order. This is
  manual by design for now — Ryan is building up a real dataset (his own
  choices cross-referenced against each order's piece count, weight, and
  value: small/cheap → mailer, figs/expensive → box "to ensure shipping
  integrity" is the working hypothesis) over the next few weeks/months,
  which will eventually replace this manual field with an automatic
  suggestion. Tracked as `boxChoice` (orderId → "large"/"medium"/"small"/
  "mailer"), synced durably the same way as `driveThruSent`/
  `feedbackSent`/`pickupScheduled` — `/api/pick-state?key=actions`, merged
  with `mergeChoiceMap()` (value-preferring, since a string choice has no
  meaningful boolean OR the way the other three's completion flags do).
  A "Box choices logged" block sits at the bottom of the Sales Stats page
  (`boxStatsSectionHtml()`) so Ryan can actually watch this dataset grow
  instead of wondering — Ryan asked for this after checking in on whether
  tracking was still happening and how much more he'd need before it's
  usable. Total tagged count comes straight from `boxChoice`'s keys (it
  never expires, so this is a true all-time total even once an order's
  been filed away — filing only ever changes what `/api/orders`, the
  unfiled-only pick-list fetch, returns; it never touches the Blobs store
  `boxChoice` lives in). Ryan then asked the natural follow-up: since
  filed orders' tags are never actually lost, why did they drop out of
  the piece/weight ranges? First version of this cross-referenced against
  the `orders` array (unfiled-only) for both — fixed by sourcing piece
  counts from `statsRows` instead, which is already fetched via
  `/api/order-stats` and (per its own `filed=true`/`filed=false` merge —
  see below) covers an order's full history regardless of filed status,
  and by having `fetchMissingBoxWeights()` fetch weight for every tagged
  orderId directly rather than only ones still in the unfiled list — a
  per-ID `GET /orders/{id}` call works the same whether or not that order
  is filed. `missingPieces` (a footnote, only shown when nonzero) is the
  one gap actually left: an orderId BrickLink's own order history has no
  record of at all, not "was filed." Weight, similarly, via
  `contactCache`'s `weightG` (lb/oz via the same `formatWeightLbOz()`,
  same race-safe claim-before-fetch pattern as `fetchMissingBuyerRealNames`
  — in practice this is often already warm for a still-unfiled tagged
  order by the time Stats is opened, since the orders list's own name-fill
  warms `contactCache` for every visible order and tagging a box only
  happens from an order's detail page, which fetches its own contact too
  — mainly ends up doing real work for filed orders). A single-sample
  bucket shows just the one value rather than a redundant "12.0 oz–12.0
  oz" (`rangeText()`).
- **Order Lookup** — a small button, leftmost in the Orders category's
  sub-nav row with Label Prep next to it (Ryan's own ordering — swapped
  from Label Prep-first shortly after both shipped; `orderLookupBtn` is
  static markup ahead of the reused `subNavBtn` in `index.html`, so this
  is the only category where the swap matters, shown throughout
  the Orders category, hidden only while already on the page) opens a
  search box for finding any order by BrickLink order number, buyer name,
  or date — including filed and long-completed ones the main orders list
  (deliberately unfiled-only) never shows. Reuses `statsRows`, the same
  full-history fetch (`/api/order-stats`, filed and unfiled merged) Sales
  Stats already loads, rather than issuing a second one — the search
  itself (`orderLookupMatches()`) is a plain case-insensitive substring
  match against order ID, buyer, and both the raw ISO date and its
  `formatDate()`-formatted form (so "Sep 15" or "2026" both work, not just
  a full date), same pattern as Manage Inventory's own search box (down to
  reusing its debounce timing and result cap, just against this
  different dataset).
  Tapping a result opens the normal order-detail page, just in **read-only
  mode** — no picked-count line, no item checkboxes/checkmarks/multi-qty
  progress bars, no select-all/reset buttons, and the sticky topbar
  progress bar stays hidden. Everything else (contact info, financials,
  messages, buyer feedback, box choice, and status actions like Mark as
  Shipped/File order) stays fully live, since those aren't picking-related
  and an old or already-shipped order can still legitimately need them.
  Driven by `orderDetailReadOnly`, a module-level flag `openOrder()` sets
  whenever it's given a third argument (`fallbackOrder`) — `openOrder()`
  normally only knows about orders in the main (unfiled) `orders` array,
  so `openLookupOrder()` passes the matched `statsRows` row as that
  fallback both to satisfy the lookup and to flip the flag, after mapping
  its field names to what `renderOrderDetail()` expects (`grandTotal` →
  `orderTotal` — order-stats.js keeps its own field name for Sales Stats'
  sake, so the rename happens here instead). Every "back" affordance on a
  read-only order (`bottomBackBtn`'s now-conditional label, the topbar
  back arrow, the error-state retry view, and File order's post-success
  navigation) returns to Order Lookup instead of the main orders list,
  and its search box keeps whatever was last typed, so coming back from a
  looked-up order doesn't lose your place.
  With the search box empty, the page doubles as a browsable recent-orders
  list (`orderLookupBrowseRows()`) rather than just showing a hint — Ryan
  asked for this after using Order Lookup for a while, "combining the two"
  instead of a separate button/page for it. Mirrors Manage Inventory's own
  "Recently Added" browse view: a date-range select (15/30/365 days, or
  all time — `orderLookupRangeDays`, using `Infinity` for "all time" so
  the cutoff math needs no special case) and a newest/oldest sort
  (`orderLookupSortKey`, defaulting to newest), both shown only while
  browsing. Search itself deliberately ignores the range and stays fixed
  newest-first, same as Manage Inventory's own search results aren't
  independently sortable either — an active search narrowing to "only
  recent" would be surprising the one time it matters most: finding an
  older order the range would otherwise hide.
- **Live status correction on open** — both `statsRows` (Order Lookup's
  once-per-session snapshot) and the main orders list's last fetch can go
  stale mid-session: BrickLink can move an order along on its own, e.g.
  auto-completing it once feedback's been posted. Opening a still-RECEIVED
  order and tapping the now-invalid "Mark as completed" fails with
  `RESOURCE_UPDATE_NOT_ALLOWED: Invalid Data Status: NOT_IN_UPDATABLE_STATUS`
  — reported live from Ryan's phone (order #32601986). Fixed for free: the
  `status-check` endpoint (`order-status-check.js`) already calls
  `GET /orders/{id}` for `drive_thru_sent`, so it now also returns that
  same response's `status` field. `openOrder()` compares it against the
  locally-tracked `order.status` and corrects the latter before
  `renderOrderDetail()` runs, so the right action button (e.g. "File
  order" instead of "Mark as completed") shows immediately — for orders
  opened from the main list, this is the same object reference held in
  the `orders` array, so the correction persists back to the list card
  too; for Order Lookup it's local to that view's synthesized order
  object, which is enough since it heads off the same failure there.
  First version of this only ran the status-check on a cold `openOrder()`
  — it sat behind `itemsCache`'s early return, which serves an already-open
  order's items straight from memory without refetching anything. That
  meant reopening the same order later in the same session (exactly what
  happened when this was first shipped: same error, same order, no page
  reload in between) skipped the correction entirely, since only the
  item list was ever considered stale-able. Fixed by pulling the
  status-check into its own `refreshOrderStatusCheck()` and running it on
  every open — cached items or not — since status can (and, per the
  report, does) drift independently of the item list within a session.
  Neither fix above actually resolved order #32601986, though — Ryan
  retried and hit the identical error, badge still RECEIVED. Both fixes
  were solving a real but different problem (a stale local cache); this
  order's RECEIVED was never stale — it was BrickLink's genuine, current
  status the whole time, confirmed by the live status-check itself also
  reporting RECEIVED, not COMPLETED. The real cause, per Ryan checking
  BrickLink's own Orders page directly: once the *buyer* marks an order
  Received, BrickLink won't let the seller push it on to Completed at
  all — grayed out on BrickLink's own site too, only the buyer (or
  BrickLink's own automatic timer) can complete it from there. There's no
  field on the Order resource that says this in advance (confirmed against
  a real client library's field docs — nothing like a "status changed by"
  exists), and it isn't universal either ("usually I can edit it to
  Completed in this state," so a still-seller-set RECEIVED — reachable by
  editing directly on BrickLink, though never through this app, which only
  ever sets PACKED/SHIPPED/COMPLETED itself per `ALLOWED_STATUSES` in
  `update-order-status.js` — stays completable). So rather than guess
  which is which, "Mark as completed" stays offered on a RECEIVED order
  (it can still work), but "File order" (`is_filed`, a plain boolean on
  Update Order with no status prerequisite) is now offered right alongside
  it everywhere a RECEIVED order's status action shows — the main list
  card and the order detail page alike — so a locked order is never a dead
  end. And should the completed attempt fail with this specific error, the
  raw BrickLink text is replaced with a plain-language explanation that
  names what happened and points at the File order button sitting right
  there, instead of the confusing raw API error from before.
- **Order Lookup extras** — three small additions, all shared with the main
  orders list rather than scoped to Order Lookup specifically (per Ryan's
  own confirmation: useful for logging new orders going forward, not just
  backfilling old ones):
  - Buyer real name in parens on Order Lookup cards, same
    `buyerRealNameHtml()`/background-contact-fetch pattern the main list
    already uses — `fetchMissingBuyerRealNames()` now takes an optional
    container argument so it can target `#orderLookupResults` instead of
    always querying the main orders view.
  - `formatWeightLbOz()` now shows three decimal places on ounces instead
    of one (`0.019 oz` rather than `0.0 oz`) — a light single item used to
    round straight down to a value that looked weightless, losing exactly
    the resolution the box-choice weight data collection needs most for
    its lightest packages. Shared by the order detail weight line and
    Sales Stats' box-choice ranges, so both got more precise, not just
    Order Lookup.
  - A "Log in spreadsheet" action on every order's detail page
    (`spreadsheetLogged`, synced the same durable way as box choice, via a
    new `mergeLoggedMap()` — tri-state, unlike the plain OR-merge the
    other action flags use, since this one needs to carry an explicit
    `false` that survives a merge without collapsing into "never touched"
    to override the threshold default described next). Every order at or
    before id 3256335 reads as already logged by default
    (`isOrderLogged()`/`SPREADSHEET_LOGGED_THRESHOLD`) since Ryan already
    has those in his own spreadsheet — backfilling is "clear the
    exceptions," not "log thousands of old orders." Started as a checkbox
    in the box-choice-style boxed section below "Jump to items"; changed
    right after shipping, once Ryan asked for it to match the
    `status-action-btn`/`drive-thru-row` style everything else in the
    order-summary card already uses (Mark as packed/shipped/completed,
    File order, Send Drive Thru) instead. `renderSpreadsheetLoggedAction()`
    now renders a "Log in spreadsheet" button (`.to-logged`, same blue as
    the card tint/badge below) when unlogged; tapping it sets
    `spreadsheetLogged[orderId] = true`, pushes, and swaps the button's
    `outerHTML` for a `.spreadsheet-logged-msg` confirmation line ("Logged
    in spreadsheet ✓"), the same collapse-into-a-sent-message pattern
    `renderFeedbackSection()` already uses for "Feedback sent — thanks!".
    Unlike feedback (which can't be un-sent), the confirmation line stays
    tappable to set it back to `false` — otherwise there'd be no way left
    to fix a wrongly threshold-defaulted older order, now that there's no
    persistent checkbox to uncheck; `wireSpreadsheetLoggedAction()`/
    `refreshSpreadsheetLoggedAction()` re-wire the swapped-in element each
    time rather than needing a full `renderOrderDetail()` re-render.
    Unlogged orders get the same soft accent-colored card
    tint as a fresh order needing picked, at first (`.needs-log`, same
    `--accent-soft` gold as `.needs-pick`) — changed after shipping, once
    Ryan pointed out that made an unlogged order look exactly like a new
    order needing picked. `.needs-log` now tints blue (`--info-bg`)
    instead, a color otherwise unused for a card background, so the two
    reminders read as different things at a glance; `.needs-pick` is
    declared after it in the stylesheet so an order needing both still
    shows the (more time-sensitive) picking tint where the cascade has to
    pick one. Once logged, the tint clears and a small square checkmark
    badge appears next to the status badge, in that same blue rather than
    feedback's gold — square rather than round, and now a different color
    too, so it never reads as a second "you left feedback" mark (that
    one's round and gold) even in passing. The main orders list only ever
    shows unfiled/recent orders, so with this threshold in the low
    millions, nearly every card there starts out tinted — expected, not a
    bug: it's the same "still needs your attention" reminder for logging
    as it is for picking, just for orders old enough that Ryan's
    spreadsheet already has most of them covered.

    Filing and logging are deliberately independent flags — filing an
    order (`is_filed`) never touches `spreadsheetLogged` and vice versa,
    since Ryan sometimes logs an order before filing it and sometimes
    gets behind and files first. A filed-but-unlogged order drops out of
    the main list (filing is what makes that happen) but keeps showing
    its blue tint and unchecked box in Order Lookup, which reaches filed
    orders too — so getting behind on logging never loses the reminder,
    it just moves from the main list to Order Lookup along with the order
    itself.
  - **File order stays consistent with BrickLink's own filed status.**
    Order Lookup reaches filed orders (unlike the main list, which drops
    them the moment they're filed, so this gap never showed up there) —
    reopening one used to offer an active "File order" button again with
    no way to tell it was already done, since neither `order-stats.js`
    nor `order-status-check.js` passed through `is_filed` at all. Fixed
    two ways, matching the same "snapshot plus live correction" pattern
    the stale-status fix already established: `order-stats.js` now tags
    each row with `filed` — derived from which of the `filed=true`/
    `filed=false` calls actually returned it (a more reliable signal than
    trusting a raw `is_filed` field would be, since that split is
    BrickLink's own documented ground truth, not a separate value that
    could drift out of sync with it) — and `order-status-check.js` adds a
    live `filed` field off the same per-order call that already corrects
    stale `status`. `refreshOrderStatusCheck()` copies it into
    `order.filed` the same one-way way it does `status` (only ever
    false→true, since there's no "unfile" action anywhere for this app to
    need to notice going the other way). `fileOrderActionHtml()`/
    `listFileActionHtml()` (shared between the detail page and the list
    card, replacing what used to be an inline button in both places)
    render a disabled "Filed" button instead of an active "File order"
    one whenever `order.filed` is true — same "still there, just done"
    treatment as Drive Thru Sent, not a silent gap. Together this means
    the button reflects BrickLink's real filed status consistently
    whether it was filed by tapping File order right here, or filed
    directly on BrickLink's own site — the exact "keep it consistent
    whether the file button is pressed there or here" Ryan asked for.
- **In-stock count on order items** — each item row on the order detail
  page (main list and Order Lookup alike, per the by-now-established "not
  picking-related, so not gated by readOnly" rule) shows how many more of
  that exact item+color are currently sitting in inventory, e.g. "6 left in
  inventory" (on Add Inventory the same line reads "6 already in inventory") — Ryan wanted a quick way to gut-check remaining stock while
  reviewing an order, without adding a new page or a button that just
  detours to Manage Inventory's own search (both considered and passed
  over once it turned out neither would actually cost anything extra —
  see below). Deliberately combines both conditions and every lot of that
  item+color into one number (`inventoryStockCount(itemNo, colorId)`,
  summed across every matching, non-deleted row in `manageInventoryRows`)
  rather than splitting by New/Used — "how many more of the same piece do
  I have" is about the piece, matching how the price guide panel's own
  "View on BrickLink" link already treats condition as incidental, not
  the question being asked.

  Costs nothing new: Manage Inventory already does exactly one bulk
  `/api/inventory-list` fetch and caches the result in `manageInventoryRows`
  for the rest of the session (`null` until first fetched) — there was
  never a per-item cost to begin with, on either page. The only real
  question was whether an order detail page, which has nothing else to do
  with Manage Inventory's own view state, could reuse that same cached
  data without dragging its loading/error UI along — solved by splitting
  `fetchManageInventory()`'s old fetch-and-render-the-Manage-Inventory-
  page body into `loadManageInventoryRows()` (the raw fetch-and-cache
  alone, still always a real re-fetch — Manage Inventory's own Refresh and
  Retry buttons call `fetchManageInventory()`, which still uses this
  directly, so they keep forcing a fresh pull regardless of what's
  cached) and a new `ensureManageInventoryLoaded()` (cache-respecting:
  fetches only if `manageInventoryRows` is still `null`, otherwise
  resolves immediately with what's already there — same "fetch once,
  reuse all session" shape as `getColors()`). `openOrder()` kicks off
  `ensureManageInventoryLoaded()` right after rendering the order detail
  page, never awaited — so it can't delay the page itself, and doesn't
  need to: `itemStockCountHtml()` fills the count in immediately at
  render time whenever `manageInventoryRows` is already warm (which, once
  any order this session has triggered the lazy load once, every
  following one will be), and otherwise leaves a same-sized empty
  placeholder (`.item-stock-count`, styled identically to the existing
  `.item-color` meta line) that gets its text patched in once the
  background fetch resolves — same "reserve the space now, fill in the
  text shortly after" pattern `buyerRealNameHtml()` already uses for the
  order list's buyer real name, chosen so the layout doesn't visibly jump
  once the count actually lands.

  Pulled into Add Inventory's own review cards too, right after order
  detail — same `itemStockCountHtml(row)`, same reasoning ("how many of
  this exact item+color do I already have, while I'm looking at whether
  to add more"). Replaced the CSV's own bin/board location line entirely
  (`Bin: Board_7H`, straight from BrickScan's `LOCATION` column) rather
  than adding the count alongside it — Ryan doesn't use BrickScan's
  location feature, so that line was pure noise on every single row;
  `location` is now gone from `csvObjToInventoryRow()`'s row shape too
  (confirmed nothing else in the app ever read it — it was never sent to
  BrickLink either, since Update/Create Inventory has no such field).
  `patchItemStockCounts(container)` — the "find every `.item-stock-count`
  placeholder under here and fill it in" half of the order-detail
  version — got pulled out into its own shared function so both pages
  could call it without duplicating the loop; `handleInventoryFileChange()`
  kicks off `ensureManageInventoryLoaded()` right after the CSV parses,
  same fire-and-forget shape as `openOrder()`'s own call. A field edit
  afterward (qty, price, condition, anything) re-renders the row through
  the normal path and needs no special handling — by then
  `manageInventoryRows` is already warm, so `itemStockCountHtml()` just
  renders the real number synchronously like any other render.
- **Item-type summary + half-width action buttons on the order detail
  page.** `orderTypeSummaryHtml(items)` sums each item's `qty` by
  BrickLink type (not lot/line count — "2 minifigs" means two physical
  minifigs, whether that's two 1-qty lots or one 2-qty lot) and renders
  them sorted by count descending, e.g. "10 parts" or "18 parts · 1
  minifig · 1 set · 1 instruction" — a quick "what's actually in here"
  glance without opening every item row. Deliberately detail-page-only,
  never on a list/card view: Ryan explicitly didn't want more crowding
  there, where several cards are already stacked and busy, while the
  detail page only ever shows one order at a time.

  Asked for alongside this: the detail page's own action buttons (status
  action(s), Send Drive Thru, Log in spreadsheet) used to each sit in
  their own full-width `.drive-thru-row`, growing to three separate
  stacked rows over the course of this session as Log in spreadsheet and
  the RECEIVED-order File-order pairing were added. All three now flow
  into one `.order-action-row` — two at a time sit side by side at
  roughly half width, and a genuine odd one out (there's always at least
  one, since Log in spreadsheet/its confirmation message is never
  absent) wraps to its own full-width row rather than sitting at half
  width with dead space next to it. Matches the same half-width pairing
  the main list's own `.order-status-row` already does for a RECEIVED
  order's stacked "Mark as completed"/"File order" pair on its card — but
  needed a different CSS mechanism to get there: that row never wraps
  (always exactly 2 children, `width: 100%` on each, `flex-shrink`
  splits them), while `.order-action-row` needs actual wrapping (0 to 3+
  children depending on status), and a `width: 100%` item's hypothetical
  (pre-shrink) size already fills an entire flex line on its own, so
  combined with `flex-wrap` it would just stack everything one-per-row
  regardless of how much shrinking could otherwise fit two side by side
  — wrapping is decided before shrinking is considered, not after. Giving
  each child an explicit `flex: 1 1 calc(50% - 4px)` instead (a non-auto
  flex-basis always wins over a child's own `width` for a flex item's
  main-axis size, so every button's existing `width: 100%` — kept as-is,
  still needed for standalone contexts like the main list — is simply
  overridden here without touching it) fixes both halves at once:
  `flex-basis` ~50% means two items' hypothetical sizes genuinely fit one
  line together, and `flex-grow: 1` is what then lets a lone leftover
  item stretch to fill its own row instead of sitting stranded at half
  width.
- **Visible borders on "done" states, not just active buttons** — a live
  screenshot caught "Filed" reading as a borderless gray box and "Logged
  in spreadsheet ✓" as bare floating text, next to properly bordered
  buttons like a selected Box used option. `.status-action-btn:disabled`
  (governs "Filed" on both the list card and detail page) used to just
  fade everything — border included — to 60% opacity, washing a already-muted
  `--text-secondary` border down to near-invisible against a dark
  background; switched to the same solid, no-opacity-fade treatment
  `.drive-thru-btn:disabled` ("Drive Thru Sent") already used (explicit
  `border-color: var(--border)`, `background: var(--surface-alt)`) so a
  "done" state still reads as a real button, just a quieter one.
  `.spreadsheet-logged-msg` never had a border or radius at all (a
  deliberate choice at the time, so it wouldn't visibly jump the row's
  height toggling against the button it replaces) — given a border and
  radius matching its own blue now that the global `box-sizing:
  border-box` reset means adding one doesn't change the box's size after
  all.
