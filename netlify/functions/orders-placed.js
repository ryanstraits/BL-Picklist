const { blGet } = require('./lib/bricklink');
const { json, errorResponse } = require('./lib/http');
const { requireAuth } = require('./lib/site-auth');

// Orders this account placed as a buyer in someone else's store
// (direction=out). Read-only.
//   GET /api/orders-placed         every placed order, open and filed
//   GET /api/orders-placed?id=123  one order: costs, shipping and its items
// BrickLink keeps purged orders in the list but returns no items for them.
const num = (v) => Number(v) || 0;

function orderRow(o, filed) {
  const cost = o.cost || {};
  return {
    orderId: String(o.order_id),
    status: o.status,
    seller: o.seller_name || '',
    store: o.store_name || '',
    date: o.date_ordered,
    totalCount: o.total_count || 0,
    uniqueCount: o.unique_count || 0,
    // The list's grand_total leaves out the sales tax BrickLink collects; the
    // single-order call includes it (orderDetail uses that figure instead).
    grandTotal: cost.grand_total ? num(cost.grand_total) + num(cost.salesTax_collected_by_bl) : null,
    currencyCode: cost.currency_code || null,
    filed,
  };
}

async function listOrders() {
  // `filed` splits the orders in two rather than widening the result, so both halves are needed.
  const [open, filed] = await Promise.all([
    blGet('/orders?direction=out&filed=false'),
    blGet('/orders?direction=out&filed=true'),
  ]);
  const seen = new Set();
  const rows = [];
  [[open, false], [filed, true]].forEach(([list, isFiled]) => {
    (Array.isArray(list) ? list : []).forEach((o) => {
      if (!o || seen.has(o.order_id)) return;
      seen.add(o.order_id);
      rows.push(orderRow(o, isFiled));
    });
  });
  return rows;
}

async function orderDetail(id) {
  const path = `/orders/${encodeURIComponent(id)}`;
  const [order, batches] = await Promise.all([blGet(path), blGet(`${path}/items`)]);
  const o = order || {};
  const cost = o.cost || {};
  const shipping = o.shipping || {};
  const items = [];
  (batches || []).forEach((batch) => (batch || []).forEach((entry) => {
    const item = entry.item || {};
    // entry.remarks is the seller's own storage note, so it isn't passed on.
    items.push({
      itemNo: item.no,
      name: item.name || '',
      type: item.type,
      categoryId: item.category_id || 0,
      weight: num(entry.weight), // grams each
      colorId: entry.color_id || 0,
      qty: entry.quantity || 0,
      newOrUsed: entry.new_or_used,
      unitPrice: num(entry.unit_price_final || entry.unit_price),
      description: entry.description || '',
    });
  }));
  return {
    ...orderRow(o, !!o.is_filed),
    grandTotal: num(cost.grand_total),
    weightG: num(o.total_weight),
    shippingMethod: shipping.method || '',
    trackingNo: shipping.tracking_no || '',
    cost: {
      subtotal: num(cost.subtotal),
      shipping: num(cost.shipping),
      extra: num(cost.etc1) + num(cost.etc2) + num(cost.insurance),
      tax: num(cost.salesTax) + num(cost.vat_amount),
      credit: num(cost.credit) + num(cost.coupon),
      grandTotal: num(cost.grand_total),
    },
    items,
  };
}

exports.handler = requireAuth(async (event) => {
  try {
    const id = event.queryStringParameters && event.queryStringParameters.id;
    return json(200, id ? await orderDetail(id) : await listOrders());
  } catch (err) {
    return errorResponse(err);
  }
});
