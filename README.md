# Gold Price Sync for Shopify

Updates jewellery prices on your Shopify store automatically, every 30 minutes, from the live gold and silver rate.

**Price = metal value + making charge + stone/extra cost, then + GST.**
- Metal value = weight (g) × 24K rate × purity ratio. 22K uses 0.916, 18K uses 0.75, silver 925 uses 0.925.
- 24K rate = international spot (USD/oz) × USD→INR × (1 + premium %). You can also type in a fixed rate yourself (manual override).
- Making charge can be `percent` (% of metal value), `per_gram` (amount × weight) or `flat` (fixed amount).
- Only products tagged `gold-priced` are changed. Everything else is left alone.

Safety: moves under 0.2% are ignored. Any single jump over 10% is blocked and logged. You can preview first without changing anything.

---

## 1. Create the Shopify app (5 min)
Do this from the store owner's login. Since January 2026, a store-only app has to belong to the same organization as the store.

1. Shopify admin → **Settings → Apps → Develop apps → Build apps in Dev Dashboard** → **Create app**. Name it "Gold Price Sync".
2. **Versions → Create version** → Access scopes: `read_products`, `write_products` → **Release**.
3. **Home → Install app** → pick the store → Install.
4. **Settings** → copy the **Client ID** and **Client secret**.

## 2. Run the one-time setup on your computer (Node 20+)
```bash
cp .env.example .env        # paste SHOPIFY_SHOP, CLIENT_ID, CLIENT_SECRET
npm run setup               # adds the pricing fields (weight, purity, making…) to products & variants
npm run export              # downloads specs.csv listing all variants
```
Open `specs.csv` in Excel or Google Sheets. For each gold or silver item, fill in:

| column | example |
|---|---|
| metal | `gold` / `silver` |
| purity | `22K`, `18K`, `24K`, `14K`, `925`, `999` |
| weight_g | `8.45` (net metal weight) |
| making_type | `percent` / `per_gram` / `flat` |
| making_value | `12` (= 12%) / `450` / `2500` |
| extra_cost | `3500` (stones, hallmarking) |

Rows with no `weight_g` are skipped. Save as CSV, then:
```bash
npm run import              # saves the specs and tags those products "gold-priced"
npm run preview             # shows old → new price for every item. Nothing is changed
```
To check or edit one item later, open the product (or variant) in Shopify admin → **Metafields** section.

## 3. Turn on automatic updates (free, GitHub Actions)
1. Create a **private** GitHub repo and upload this folder.
2. Repo → **Settings → Secrets and variables → Actions**
   - **Secrets:** `SHOPIFY_SHOP`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`
   - **Variables** (optional; defaults shown in `.env.example`): `GOLD_PREMIUM_PCT`, `GST_PCT`, `ROUND_TO`, `GOLD_RATE_24K_PER_10G`, …
3. **Actions → Sync gold prices → Run workflow** → tick **first_run**. This lets the first update move prices from the old fixed prices by more than 10%.
4. After that it runs by itself every 30 minutes. Each run's log lists every price change.

To change how often it runs, edit `cron` in `.github/workflows/sync-prices.yml`. `*/15 * * * *` means every 15 min. Hourly is `0 * * * *`.

## Match your local rate
Most Indian jewellers price from the IBJA or local association rate, not international spot. Either:
- adjust `GOLD_PREMIUM_PCT` until the 24K figure in the log matches your rate, or
- set `GOLD_RATE_24K_PER_10G` (and `SILVER_RATE_PER_KG`) to fix the rate by hand. Set it back to `0` to use the live feed again.

## Show today's rate on the store (optional)
Each run saves the current rate to your store's data, so your theme can show it. Paste this into a **Custom Liquid** section:
```liquid
<p>Today's gold rate: 24K ₹{{ shop.metafields.pricing.gold_24k_10g | round }} / 10g ·
22K ₹{{ shop.metafields.pricing.gold_22k_10g | round }} / 10g</p>
```

## Commands
| command | what it does |
|---|---|
| `npm run setup` | adds the pricing fields to products & variants (run once) |
| `npm run export` | downloads `specs.csv` of all variants |
| `npm run import` | uploads specs from `specs.csv` and tags the products |
| `npm run preview` | shows new prices without changing anything |
| `npm run sync` | updates prices now |

Values set on a variant override values set on the product. So you can put purity and making charge on the product once, and weight on each size or variant.
