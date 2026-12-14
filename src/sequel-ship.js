// Shopify → Sequel (secure jewellery courier) shipment booking.
//
// Flow: staff tag a paid order `ship-sequel` in Shopify admin once the piece is made and packed.
// This job (every 15 min) books a Sequel shipment for each tagged order, then fulfils the order in
// Shopify with the Sequel docket number as tracking (customer gets the shipping email), tags it
// `sequel-booked`, writes the docket to the order note and saves the docket PDF as a run artifact.
//
// Env: SEQUEL_TOKEN, SEQUEL_ENDPOINT (default UAT https://test.sequel247.com), SEQUEL_STORE_CODE (VVJ),
//      SEQUEL_TRACK_URL (optional, "{docket}" is replaced), SHIP_TAG (ship-sequel), DONE_TAG (sequel-booked)
import fs from 'node:fs';
import { CFG, gql, sleep } from './lib.js';

const env = (k, d) => (process.env[k] ?? '').trim() || d;
const S = {
  token: env('SEQUEL_TOKEN'),
  endpoint: env('SEQUEL_ENDPOINT', 'https://test.sequel247.com').replace(/\/+$/, ''),
  store: env('SEQUEL_STORE_CODE', 'VVJ'),
  trackUrl: env('SEQUEL_TRACK_URL', ''),
  shipTag: env('SHIP_TAG', 'ship-sequel'),
  doneTag: env('DONE_TAG', 'sequel-booked'),
  failTag: 'sequel-error',
};
const DRY = CFG.dryRun;
const OUT = 'sequel-out';
fs.mkdirSync(OUT, { recursive: true });

const cut = (s, n = 50) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const phone10 = p => String(p || '').replace(/\D/g, '').slice(-10);
const grams = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

async function scopes() {
  const d = await gql(`{ currentAppInstallation { accessScopes { handle } } }`);
  return d.currentAppInstallation.accessScopes.map(s => s.handle);
}

const ORDER_FIELDS = `id name tags note createdAt displayFinancialStatus displayFulfillmentStatus
  currentTotalPriceSet { shopMoney { amount } }
  shippingAddress { name firstName lastName address1 address2 city province zip phone }
  phone
  lineItems(first: 50) { nodes { name quantity sku variant { id
    w: metafield(namespace: "pricing", key: "weight_g") { value }
    gw: metafield(namespace: "pricing", key: "gross_weight_g") { value } } } }
  fulfillmentOrders(first: 10) { nodes { id status requestStatus lineItems(first: 50) { nodes { id remainingQuantity } } } }`;

async function findOrders() {
  const q = DRY && !process.env.SHIP_TAG_ONLY
    ? `tag:'${S.shipTag}' OR (financial_status:paid AND fulfillment_status:unfulfilled)`
    : `tag:'${S.shipTag}' AND -tag:'${S.doneTag}'`;
  const d = await gql(`query($q:String!){ orders(first: 25, query: $q, sortKey: CREATED_AT, reverse: true) { nodes { ${ORDER_FIELDS} } } }`, { q });
  return d.orders.nodes.filter(o => !o.tags.includes(S.doneTag));
}

function buildPayload(o) {
  const a = o.shippingAddress || {};
  let net = 0, gross = 0;
  for (const li of o.lineItems.nodes) {
    net += grams(li.variant?.w?.value) * li.quantity;
    gross += grams(li.variant?.gw?.value || li.variant?.w?.value) * li.quantity;
  }
  // Sequel needs 1–9999 g; packaging adds weight, so gross never below net + 20 g box allowance.
  net = Math.min(9999, Math.max(1, Math.round(net)));
  gross = Math.min(9999, Math.max(net + 20, Math.round(gross) + 20));
  const name = a.name || [a.firstName, a.lastName].filter(Boolean).join(' ');
  const line1 = [a.address1].filter(Boolean).join(', ');
  const line2 = [a.address2, a.city, a.province].filter(Boolean).join(', ');
  return {
    token: S.token || '<SEQUEL_TOKEN>',
    location: 'domestic',
    shipmentType: 'D&J',
    serviceType: 'valuable',
    fromStoreCode: S.store,
    toAddress: {
      consignee_name: cut(name),
      address_line1: cut(line1),
      address_line2: cut(line2),
      pinCode: String(a.zip || '').replace(/\D/g, ''),
      auth_receiver_name: cut(name),
      auth_receiver_phone: phone10(a.phone || o.phone),
    },
    net_weight: String(net),
    gross_weight: String(gross),
    net_value: String(Math.round(parseFloat(o.currentTotalPriceSet.shopMoney.amount))),
    no_of_packages: '1',
    invoice: [o.name.replace('#', '')],
    remark: `Shopify order ${o.name}`,
  };
}

function problems(p) {
  const e = [];
  if (!p.toAddress.consignee_name) e.push('no customer name');
  if (!p.toAddress.address_line1) e.push('no address');
  if (!/^\d{6}$/.test(p.toAddress.pinCode)) e.push(`bad pincode "${p.toAddress.pinCode}"`);
  if (!/^\d{10}$/.test(p.toAddress.auth_receiver_phone)) e.push('no 10-digit phone');
  return e;
}

async function sequel(path, body) {
  const r = await fetch(`${S.endpoint}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { throw new Error(`Sequel ${path} HTTP ${r.status}: ${text.slice(0, 300)}`); }
  return j;
}

async function serviceable(pin) {
  try {
    const j = await sequel('/api/checkServiceability', { token: S.token, pin_code: pin });
    return j;
  } catch (e) { return { error: e.message }; }
}

async function fulfil(o, docket, link) {
  const fos = o.fulfillmentOrders.nodes.filter(f => f.status === 'OPEN' || f.status === 'IN_PROGRESS');
  if (!fos.length) throw new Error('no open fulfillment order');
  const trackingInfo = { number: docket, company: 'Sequel Logistics' };
  const url = link || (S.trackUrl && S.trackUrl.replace('{docket}', docket)) || `${S.endpoint}/track/${docket}`;
  trackingInfo.url = url;
  const d = await gql(`mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { fulfillment { id status } userErrors { field message } } }`, {
    f: { notifyCustomer: true, trackingInfo, lineItemsByFulfillmentOrder: fos.map(f => ({ fulfillmentOrderId: f.id })) },
  });
  const ue = d.fulfillmentCreate.userErrors;
  if (ue.length) throw new Error('fulfillmentCreate: ' + JSON.stringify(ue));
}

async function mark(o, { add = [], remove = [], note }) {
  if (add.length) await gql(`mutation($id:ID!,$t:[String!]!){ tagsAdd(id:$id, tags:$t){ userErrors{ message } } }`, { id: o.id, t: add });
  if (remove.length) await gql(`mutation($id:ID!,$t:[String!]!){ tagsRemove(id:$id, tags:$t){ userErrors{ message } } }`, { id: o.id, t: remove });
  if (note) await gql(`mutation($i:OrderInput!){ orderUpdate(input:$i){ userErrors{ message } } }`, { i: { id: o.id, note: [o.note, note].filter(Boolean).join('\n') } });
}

async function main() {
  console.log(`Sequel endpoint: ${S.endpoint} · store ${S.store} · ${DRY ? 'DRY RUN' : 'LIVE'}`);
  const have = await scopes();
  const need = ['read_orders', 'write_orders', 'write_merchant_managed_fulfillment_orders'];
  const missing = need.filter(s => !have.includes(s) && !(s === 'read_orders' && have.includes('write_orders')));
  console.log('App scopes:', have.join(', '));
  if (missing.length) { console.log('MISSING SCOPES:', missing.join(', ')); if (!DRY) process.exit(1); }
  if (!DRY && !S.token) { console.log('SEQUEL_TOKEN not set'); process.exit(1); }
  if (S.token) { const pin = process.env.CHECK_PIN || '500034'; console.log(`Key check – serviceability ${pin}:`, JSON.stringify(await serviceable(pin)).replaceAll(S.token, '***').slice(0, 400)); }

  if (process.env.MAKE_TEST_ORDER === 'true') {
    if (!process.env.TEST_VARIANT) {
      const h = process.env.TEST_HANDLE || 'flutterby-diamond-studs';
      const pv = await gql(`query($q:String!){ products(first:1, query:$q){ nodes{ variants(first:1){ nodes{ id price } } } } }`, { q: `handle:${h}` });
      const v = pv.products.nodes[0]?.variants.nodes[0];
      if (!v) { console.log('Test product not found:', h); process.exit(1); }
      process.env.TEST_VARIANT = v.id; process.env.TEST_AMOUNT = process.env.TEST_AMOUNT || String(v.price);
      console.log('Test variant:', v.id, 'price', v.price);
    }
    const d = await gql(`mutation($o: OrderCreateOrderInput!) { orderCreate(order: $o, options:{inventoryBehaviour: BYPASS, sendReceipt:false}) { order { id name } userErrors { field message } } }`, { o: {
      test: true, currency: 'INR', financialStatus: 'PAID', tags: [S.shipTag, 'sequel-test'], note: 'TEST ORDER – Sequel integration test',
      email: process.env.TEST_EMAIL || undefined,
      lineItems: [{ variantId: process.env.TEST_VARIANT, quantity: 1 }],
      shippingAddress: { firstName: 'Test', lastName: 'Customer', address1: 'Flat 101, Test Residency, Road No 12', address2: 'Banjara Hills', city: 'Hyderabad', provinceCode: 'TS', countryCode: 'IN', zip: '500034', phone: '+919876543210' },
      transactions: [{ kind: 'SALE', status: 'SUCCESS', gateway: 'manual', test: true, amountSet: { shopMoney: { amount: process.env.TEST_AMOUNT || '22110.00', currencyCode: 'INR' } } }],
    } });
    console.log('Test order:', JSON.stringify(d.orderCreate));
    await sleep(3000);
  }
  const orders = await findOrders();
  console.log(`${orders.length} order(s) to process`);
  const report = [];
  for (const o of orders) {
    const p = buildPayload(o);
    const errs = problems(p);
    const row = { order: o.name, status: o.displayFinancialStatus, pin: p.toAddress.pinCode, net_g: p.net_weight, value: p.net_value, issues: errs.join('; ') };
    if (DRY) {
      console.log(`\n${o.name}`, JSON.stringify({ ...p, token: '***' }, null, 1));
      if (S.token) row.serviceability = JSON.stringify(await serviceable(p.toAddress.pinCode)).slice(0, 200);
      report.push(row); continue;
    }
    if (errs.length) {
      console.log(`${o.name}: SKIP – ${errs.join('; ')}`);
      await mark(o, { add: [S.failTag], note: `Sequel booking failed: ${errs.join('; ')}` });
      report.push(row); continue;
    }
    try {
      const j = await sequel('/api/shipment/create', p);
      if (String(j.status) !== 'true') throw new Error(`${j.message || 'error'} ${JSON.stringify(j.errorInfo || j).slice(0, 400)}`);
      const docket = j.data.docket_number || j.data.docketNumber;
      row.docket = docket;
      if (j.data.docket_print) {
        const pdf = await fetch(j.data.docket_print);
        if (pdf.ok) fs.writeFileSync(`${OUT}/${o.name.replace('#', '')}-${docket}.pdf`, Buffer.from(await pdf.arrayBuffer()));
      }
      await fulfil(o, docket, j.data.tracking_link);
      await mark(o, { add: [S.doneTag], remove: [S.shipTag, S.failTag], note: `Sequel docket ${docket} (BRN ${j.data.brn || '-'}, est. delivery ${j.data.estiimated_delivery || j.data.estimated_delivery || '-'})` });
      console.log(`${o.name}: booked docket ${docket}`);
    } catch (e) {
      row.issues = e.message;
      console.log(`${o.name}: FAILED – ${e.message}`);
      await mark(o, { add: [S.failTag], note: `Sequel booking failed: ${e.message.slice(0, 300)}` });
    }
    report.push(row);
    await sleep(500);
  }
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  console.table(report);
}

main().catch(e => { console.error(e); process.exit(1); });
