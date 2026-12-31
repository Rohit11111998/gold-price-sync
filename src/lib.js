// Shared helpers: config, Shopify auth + GraphQL, live metal rates, price formula, CSV.
import fs from 'node:fs';
import path from 'node:path';

// ---------- .env loader (local runs; GitHub Actions passes env directly) ----------
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
  }
}

const env = (k, d) => (process.env[k] ?? '').trim() || d;
const num = (k, d) => { const v = parseFloat(env(k, '')); return Number.isFinite(v) ? v : d; };
const bool = (k, d) => { const v = env(k, ''); return v ? /^(1|true|yes)$/i.test(v) : d; };

export const CFG = {
  shop: (env('SHOPIFY_SHOP') || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''),                       // e.g. my-store.myshopify.com
  clientId: env('SHOPIFY_CLIENT_ID'),
  clientSecret: env('SHOPIFY_CLIENT_SECRET'),
  staticToken: env('SHOPIFY_ACCESS_TOKEN'),        // optional: legacy shpat_ token instead of client credentials
  apiVersion: env('SHOPIFY_API_VERSION', '2026-07'),
  tag: env('PRODUCT_TAG', 'gold-priced'),          // only products with this tag are repriced
  currency: env('STORE_CURRENCY', 'INR'),
  goldPremiumPct: num('GOLD_PREMIUM_PCT', 16.33),   // calibrated 31 Dec: 24K = Rs 12,850/g incl GST at spot $3,556      // import duty / local premium over international spot
  silverPremiumPct: num('SILVER_PREMIUM_PCT', 19.04),   // keep equal to the theme gold rate bar
  manualGold24k10g: num('GOLD_RATE_24K_PER_10G', 124757.28),   // products FIXED: 24K Rs 12,850/g incl GST -> 14KT Rs 7,485/g excl GST (client). 0 = live
  manualSilverKg: num('SILVER_RATE_PER_KG', 0),
  gstPct: num('GST_PCT', 3),
  pricesIncludeGst: bool('PRICES_INCLUDE_GST', true),
  roundTo: num('ROUND_TO', 10),
  minChangePct: num('MIN_CHANGE_PCT', 0.2),        // skip tiny moves
  maxChangePct: num('MAX_CHANGE_PCT', 10),         // safety: block suspicious jumps (0 = off)
  setCompareAt: bool('CLEAR_COMPARE_AT', false),
  dryRun: bool('DRY_RUN', false) || process.argv.includes('--dry-run'),
};

export const NS = 'pricing';
export const OZ_G = 31.1034768;
export const PURITY = { '24K': 0.999, '23K': 0.958, '22K': 0.916, '20K': 0.833, '18K': 0.75, '14K': 0.5994, /* store sells 14KT at 60% of the 24K rate (0.60 x 0.999) */ '10K': 0.417, '999': 0.999, '925': 0.925, '900': 0.9 };

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Shopify ----------
let token = null;
export async function getToken() {
  if (token) return token;
  if (!CFG.shop) throw new Error('SHOPIFY_SHOP is not set');
  if (CFG.staticToken) return (token = CFG.staticToken);
  if (!CFG.clientId || !CFG.clientSecret) throw new Error('Set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET');
  const r = await fetch(`https://${CFG.shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CFG.clientId, client_secret: CFG.clientSecret }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Token request failed (${r.status}): ${JSON.stringify(j)} | shop host length ${CFG.shop.length}, ends with .myshopify.com: ${CFG.shop.endsWith('.myshopify.com')}, client id length ${CFG.clientId.length}`);
  return (token = j.access_token);
}

export async function gql(query, variables = {}, tries = 8) {
  const t = await getToken();
  for (let i = 0; i < tries; i++) {
    const r = await fetch(`https://${CFG.shop}/admin/api/${CFG.apiVersion}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': t },
      body: JSON.stringify({ query, variables }),
    });
    if (r.status === 429 || r.status >= 500) { await sleep(1500 * (i + 1)); continue; }
    const j = await r.json();
    if (j.errors) {
      if (JSON.stringify(j.errors).includes('THROTTLED')) { await sleep(2000 * (i + 1)); continue; }
      throw new Error('GraphQL error: ' + JSON.stringify(j.errors));
    }
    const avail = j.extensions?.cost?.throttleStatus?.currentlyAvailable;
    if (avail !== undefined && avail < 200) await sleep(1000);
    return j.data;
  }
  throw new Error('Shopify API: too many retries');
}

const MF = `metafields(namespace: "${NS}", first: 10) { nodes { key value } }`;
export async function* iterateProducts(onlyTagged = true) {
  let after = null;
  const q = onlyTagged ? `tag:'${CFG.tag}'` : null;
  do {
    const d = await gql(`query($after:String,$q:String){
      products(first: 40, after: $after, query: $q) {
        pageInfo { hasNextPage endCursor }
        nodes { id handle title tags ${MF}
          variants(first: 100) { pageInfo { hasNextPage endCursor } nodes { id sku title price compareAtPrice ${MF} } } }
      }}`, { after, q });
    for (const p of d.products.nodes) {
      // products with more than 100 variants (e.g. rings with sizes): fetch the rest
      let vAfter = p.variants.pageInfo?.hasNextPage ? p.variants.pageInfo.endCursor : null;
      while (vAfter) {
        const e = await gql(`query($id:ID!,$after:String){ product(id:$id){ variants(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor } nodes { id sku title price compareAtPrice ${MF} } } } }`, { id: p.id, after: vAfter });
        p.variants.nodes.push(...e.product.variants.nodes);
        vAfter = e.product.variants.pageInfo.hasNextPage ? e.product.variants.pageInfo.endCursor : null;
      }
      yield p;
    }
    after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
  } while (after);
}

export const mfMap = node => Object.fromEntries((node?.metafields?.nodes || []).map(m => [m.key, m.value]));

// ---------- Live rates ----------
async function getJSON(url) {
  const r = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json();
}

export async function getRates() {
  const cur = CFG.currency.toUpperCase();
  let xau, xag, fx, src;
  try {
    const [g, s] = await Promise.all([getJSON('https://api.gold-api.com/price/XAU'), getJSON('https://api.gold-api.com/price/XAG')]);
    xau = +g.price; xag = +s.price; src = 'gold-api.com';
  } catch { /* fall through */ }
  if (!(xau > 0 && xag > 0)) {
    try {
      const [g, s] = await Promise.all([getJSON('https://fapi.binance.com/fapi/v1/ticker/price?symbol=XAUUSDT'), getJSON('https://fapi.binance.com/fapi/v1/ticker/price?symbol=XAGUSDT')]);
      if (+g.price > 0 && +s.price > 0) { xau = +g.price; xag = +s.price; src = 'binance'; }
    } catch { /* fall through */ }
  }
  try {
    const f = await getJSON('https://open.er-api.com/v6/latest/USD');
    fx = cur === 'USD' ? 1 : f.rates[cur];
  } catch { /* fall through */ }
  if (!(xau > 0 && xag > 0 && fx > 0)) {
    const d = await getJSON('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json');
    if (!(xau > 0)) { xau = 1 / d.usd.xau; src = 'fawazahmed0 (daily)'; }
    if (!(xag > 0)) xag = 1 / d.usd.xag;
    if (!(fx > 0)) fx = cur === 'USD' ? 1 : d.usd[cur.toLowerCase()];
  }
  if (!(xau > 0 && xag > 0 && fx > 0)) throw new Error('Could not fetch metal rates');

  let gold24g = (xau / OZ_G) * fx * (1 + CFG.goldPremiumPct / 100);
  let silverG = (xag / OZ_G) * fx * (1 + CFG.silverPremiumPct / 100);
  // Store-owner adjustment, edited in Shopify admin: Content > Metaobjects > Gold rate settings.
  // Rs per gram added to the 24K rate and Rs per kg added to silver (before GST). Same values the theme uses.
  const adj = await getRateAdjust();
  gold24g += adj.goldPerG;
  silverG += adj.silverPerKg / 1000;
  if (adj.goldPerG || adj.silverPerKg) src += ` + adjust gold ${adj.goldPerG}/g silver ${adj.silverPerKg}/kg`;
  if (CFG.manualGold24k10g > 0) { gold24g = CFG.manualGold24k10g / 10; src = 'manual'; }
  if (CFG.manualSilverKg > 0) silverG = CFG.manualSilverKg / 1000;
  return { gold24g, silverG, xauUsdOz: xau, xagUsdOz: xag, fx, currency: cur, src };
}

async function getRateAdjust() {
  const n = v => { const x = parseFloat(v); return Number.isFinite(x) && Math.abs(x) < 100000 ? x : 0; };
  // 1) Admin API (works if the app has read_metaobjects)
  try {
    const d = await gql(`{ metaobjectByHandle(handle: { type: "vv_rate_settings", handle: "main" }) {
      g: field(key: "gold_adjust_per_g") { value } s: field(key: "silver_adjust_per_kg") { value } } }`);
    const m = d.metaobjectByHandle;
    if (m) return { goldPerG: n(m.g?.value), silverPerKg: n(m.s?.value) };
    console.warn('Gold rate settings not visible via Admin API:', JSON.stringify(d));
  } catch (e) { console.warn('Gold rate settings Admin API error:', e.message); }
  // 2) Public storefront JSON rendered by the theme template page.rate-adjust.liquid
  try {
    const r = await fetch(`https://${CFG.shop}/pages/bullion?view=rate-adjust&t=${Date.now()}`, { redirect: 'follow' });
    const j = JSON.parse((await r.text()).trim());
    return { goldPerG: n(j.gold_adjust_per_g), silverPerKg: n(j.silver_adjust_per_kg) };
  } catch (e) {
    console.warn('Could not read Gold rate settings (rate adjustment), using 0:', e.message);
    return { goldPerG: 0, silverPerKg: 0 };
  }
}

// ---------- Price formula ----------
// spec: { metal, purity, weight_g, making_type, making_value, extra_cost }
export function calcPrice(spec, rates) {
  const w = parseFloat(spec.weight_g);
  if (!(w > 0)) return null;
  const metal = (spec.metal || 'gold').toLowerCase();
  const purityKey = String(spec.purity || (metal === 'silver' ? '925' : '22K')).toUpperCase().replace(/\s/g, '');
  const pf = PURITY[purityKey] ?? (parseFloat(purityKey) > 1 ? parseFloat(purityKey) / (purityKey.endsWith('K') ? 24 : 1000) : null);
  if (!pf) return null;
  // Gold: the 24K rate is the 999 rate, so 22K = 24K rate x 0.916/0.999. Silver: rate is for fine silver.
  const base = metal === 'silver' ? rates.silverG : rates.gold24g / 0.999;
  const metalValue = w * base * pf;
  const mv = parseFloat(spec.making_value) || 0;
  const mt = (spec.making_type || 'percent').toLowerCase();
  // Percent making charges = making % of the gold value (purity rate x net weight)
  const making = mt === 'flat' ? mv : mt === 'per_gram' ? mv * w : metalValue * mv / 100;
  const extra = parseFloat(spec.extra_cost) || 0;
  let price = metalValue + making + extra;
  if (CFG.pricesIncludeGst) price *= 1 + CFG.gstPct / 100;
  const r = CFG.roundTo > 0 ? CFG.roundTo : 0.01;
  return { price: Math.round(price / r) * r, metalValue, making, extra };
}

// ---------- CSV ----------
export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [h, ...body] = rows.filter(r => r.some(x => x.trim() !== ''));
  const head = h.map(x => x.trim().replace(/^﻿/, ''));
  return body.map(r => Object.fromEntries(head.map((k, i) => [k, (r[i] ?? '').trim()])));
}
export const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
