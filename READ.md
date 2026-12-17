# OpenShop

OpenShop is a JavaScript marketplace app with separate buyer and seller accounts, seller listings with photos and prices, persistent buyer/seller chat, Paystack hosted checkout, and manually verified USDT orders.

## What is implemented

- PostgreSQL-backed accounts and sessions. Passwords are bcrypt-hashed; session cookies are HTTP-only and same-site.
- Seller-only listing creation, server-checked image uploads, and persistent listing records.
- Buyer/seller conversations saved in PostgreSQL and refreshed while the inbox is open.
- Seller bank payout onboarding through Paystack subaccounts. OpenShop stores the provider subaccount code and masked bank details, not the full account number.
- Paystack card or bank-transfer checkout for NGN listings, with server-side transaction verification and signed-webhook handling. Seller subaccounts receive the split with 0% platform commission; Paystack processing fees are assigned to the seller.
- USDT listing amount, network, and wallet address. Buyers submit a transaction reference; the seller must check receipt and explicitly mark the order paid. OpenShop does not automatically verify blockchain transfers.
- Render blueprint for the Node service, PostgreSQL, and a persistent upload disk.

Listing prices can be displayed in valid ISO currency codes. Live Paystack checkout is intentionally restricted to NGN until seller settlement and provider eligibility for other currencies are configured and tested.

## Run locally

Requirements: Node.js 20 or newer, npm, and Docker Desktop (or a local PostgreSQL 16 server).

In PowerShell from the project directory:

```powershell
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Paste the generated value into `SESSION_SECRET` in `.env`. Add a Paystack **test** secret key there to test seller bank onboarding and hosted checkout. Do not put secret keys in browser code or commit `.env`.

Then start PostgreSQL and the app:

```powershell
docker compose up -d postgres
npm ci
npm run dev
```

Open `http://localhost:3000`. The app creates its database tables when the server starts.

Run the focused tests with:

```powershell
npm test
```

## Render setup

1. Push this project to a GitHub repository you control, then create a Render Blueprint from that repository and review the service and database plans/costs.
2. Set `PAYSTACK_SECRET_KEY` in the Render service environment using a Paystack test key first. Render generates `SESSION_SECRET` from `render.yaml`.
3. Configure the Paystack webhook URL as `https://<your-render-host>/api/payments/paystack-webhook`.
4. Verify seller onboarding, card checkout, bank transfer, webhook signatures, and successful/failed payment states in Paystack test mode before switching to live keys.
5. Add the production key only after Paystack approves the platform and each seller's subaccount. A seller can create listings before connecting a subaccount, but Paystack checkout remains unavailable until they connect it.

The Render upload disk is attached to one web service, so this setup does not support horizontal scaling. Review Render's current disk/database pricing and backup options before launch. The project is prepared locally only: it is not connected to a GitHub remote, deployed, or configured with Paystack credentials.

## Important launch requirements

This code does not establish a legal business, obtain Paystack approval, complete seller KYC, or provide a refund/dispute policy. Email verification, password recovery, listing moderation, inventory, order fulfillment/delivery, and refund/dispute workflows are not implemented yet. Complete and test those launch requirements with the provider and your legal/operations team before accepting real payments. Paystack may reject or restrict an account or a transaction even when the app is configured correctly.

USDT transfers go directly to the seller's displayed wallet. Buyers should confirm the exact USDT amount and network with the seller before sending funds. A seller must verify the transfer in their own wallet or trusted block explorer before marking an order paid; that manual confirmation is not an automated proof of payment.
