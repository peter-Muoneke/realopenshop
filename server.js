import "dotenv/config";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import connectPgSimple from "connect-pg-simple";
import express from "express";
import { rateLimit } from "express-rate-limit";
import session from "express-session";
import helmet from "helmet";
import { fileTypeFromBuffer } from "file-type";
import multer from "multer";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { isValidAmount, toMinorUnits } from "./lib/money.js";
import { isValidUsdtTransactionHash, isValidUsdtWalletAddress } from "./lib/payment-validation.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const uploadDirectory = path.resolve(process.env.UPLOAD_DIR || path.join(root, "uploads"));
const port = Number(process.env.PORT || 3000);
const sessionSecret = process.env.SESSION_SECRET || "";
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000
});
const app = express();
const PgSessionStore = connectPgSimple(session);
const sessionStore = new PgSessionStore({
  pool,
  tableName: "user_sessions",
  createTableIfMissing: true,
  pruneSessionInterval: 15 * 60
});
const categories = new Set([
  "Home & living", "Art & crafts", "Fashion", "Food", "Wellness",
  "Lessons", "Home services", "Other"
]);
const currencyCodes = new Set(
  typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : ["NGN", "USD"]
);
const imageExtensions = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

if (sessionSecret.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required.");
}

app.disable("x-powered-by");
app.set("trust proxy", process.env.NODE_ENV === "production" ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:"],
      styleSrc: ["'self'"],
      scriptSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(express.json({
  limit: "32kb",
  verify: (request, _response, buffer) => {
    request.rawBody = Buffer.from(buffer);
  }
}));
app.use(session({
  name: "openshop.sid",
  secret: sessionSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-7",
  legacyHeaders: false
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait and try again." }
});
const listingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many listing uploads. Please wait and try again." }
});
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many payment requests. Please wait and try again." }
});
const onboardingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many payout setup attempts. Please wait and try again." }
});
const messageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many messages. Please wait before sending more." }
});
app.use("/api", generalLimiter);

function csrfProtection(request, _response, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
  const submitted = request.get("x-csrf-token");
  const expected = request.session?.csrfToken;
  if (!submitted || !expected) return next(new HttpError(403, "Refresh the page and try again."));
  const submittedBuffer = Buffer.from(submitted);
  const expectedBuffer = Buffer.from(expected);
  if (submittedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(submittedBuffer, expectedBuffer)) {
    return next(new HttpError(403, "Refresh the page and try again."));
  }
  return next();
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    paymentAccount: user.paystack_subaccount_code
      ? {
          connected: true,
          accountName: user.paystack_account_name,
          bankCode: user.paystack_bank_code,
          accountLast4: user.paystack_account_last4
        }
      : { connected: false }
  };
}

async function requireAuth(request, response, next) {
  if (!request.session.userId) {
    return response.status(401).json({ error: "Sign in to continue." });
  }
  const result = await pool.query(
    "SELECT id, name, email, role, paystack_subaccount_code, paystack_account_name, paystack_bank_code, paystack_account_last4 FROM users WHERE id = $1",
    [request.session.userId]
  );
  const user = result.rows[0];
  if (!user) {
    request.session.destroy(() => {});
    return response.status(401).json({ error: "Your session has expired. Sign in again." });
  }
  request.user = user;
  return next();
}

function requireRole(role) {
  return (request, response, next) => {
    if (request.user?.role !== role) {
      return response.status(403).json({ error: `A ${role} account is required for this action.` });
    }
    return next();
  };
}

function validText(value, maxLength) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}

function serializeListing(row) {
  const paymentMethods = [];
  if (row.accept_paystack) paymentMethods.push({ type: "paystack" });
  if (row.usdt_network && row.usdt_address) {
    paymentMethods.push({
      type: "usdt",
      network: row.usdt_network,
      amount: String(row.usdt_amount),
      address: row.usdt_address
    });
  }
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    category: row.category,
    description: row.description,
    price: String(row.amount),
    currency: row.currency,
    priceUnit: row.price_unit || "",
    seller: row.seller_name,
    sellerId: row.seller_id,
    image: row.image_path,
    paymentMethods,
    sellerPaymentConnected: Boolean(row.seller_subaccount_code),
    createdAt: row.created_at
  };
}

function parsePaymentOptions(request) {
  let methods;
  try {
    methods = JSON.parse(request.body.paymentMethods || "[]");
  } catch {
    throw new HttpError(400, "Invalid payment options.");
  }
  if (!Array.isArray(methods) || methods.some((method) => !["paystack", "usdt"].includes(method))) {
    throw new HttpError(400, "Choose valid payment options.");
  }
  return new Set(methods);
}

async function paystackRequest(endpoint, options = {}) {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    throw new HttpError(503, "Paystack is not configured yet. The site owner must add the server-side Paystack key.");
  }
  let response;
  try {
    response = await fetch(`https://api.paystack.co${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      },
      signal: AbortSignal.timeout(15_000)
    });
  } catch {
    throw new HttpError(502, "Could not reach Paystack. Please try again later.");
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new HttpError(502, "Paystack returned an unreadable response.");
  }
  if (!response.ok || result.status !== true) {
    throw new HttpError(502, result.message || "Paystack could not complete the request.");
  }
  return result.data;
}

async function initializeSchema() {
  const schema = await readFile(path.join(root, "schema.sql"), "utf8");
  await pool.query(schema);
}

app.post("/api/payments/paystack-webhook", async (request, response) => {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  const signature = request.get("x-paystack-signature") || "";
  if (!secretKey || !request.rawBody || !/^[a-f\d]{128}$/i.test(signature)) {
    return response.sendStatus(401);
  }
  const expected = crypto.createHmac("sha512", secretKey).update(request.rawBody).digest();
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return response.sendStatus(401);
  }
  const event = request.body;
  if (event?.event !== "charge.success" || !event.data?.reference) {
    return response.sendStatus(200);
  }
  const transaction = event.data;
  if (transaction.status !== "success") return response.sendStatus(200);
  const transactionSubaccount = transaction.subaccount_code ||
    (typeof transaction.subaccount === "string" ? transaction.subaccount : transaction.subaccount?.subaccount_code);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT o.id, o.amount, o.currency, o.status, u.paystack_subaccount_code
       FROM orders o
       JOIN users u ON u.id = o.seller_id
       WHERE o.paystack_reference = $1 AND o.payment_method = 'paystack'
       FOR UPDATE`,
      [transaction.reference]
    );
    const order = result.rows[0];
    if (order && order.status === "pending" &&
        toMinorUnits(order.amount) === Number(transaction.amount) &&
        order.currency === transaction.currency &&
        (!transactionSubaccount || transactionSubaccount === order.paystack_subaccount_code)) {
      await client.query(
        `UPDATE orders SET status = 'paid', paystack_transaction_id = $2, updated_at = NOW()
         WHERE id = $1 AND status = 'pending'`,
        [order.id, String(transaction.id)]
      );
    }
    await client.query("COMMIT");
    return response.sendStatus(200);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.use("/api", csrfProtection);

app.get("/healthz", async (_request, response) => {
  await pool.query("SELECT 1");
  response.json({ status: "ok" });
});

app.get("/api/session", (request, response) => {
  if (!request.session.csrfToken) {
    request.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  response.json({
    csrfToken: request.session.csrfToken,
    ready: true
  });
});

app.get("/api/me", requireAuth, (request, response) => {
  response.json({ user: publicUser(request.user) });
});

app.post("/api/auth/register", authLimiter, async (request, response) => {
  const { name, email, password, role } = request.body;
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!validText(name, 100) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
      normalizedEmail.length > 254 || !["buyer", "seller"].includes(role) ||
      typeof password !== "string" || password.length < 12 ||
      Buffer.byteLength(password, "utf8") > 72) {
    throw new HttpError(400, "Enter a valid name, email, account type, and password of 12–72 bytes.");
  }
  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(password, 12);
  let result;
  try {
    result = await pool.query(
      "INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, role, paystack_subaccount_code, paystack_account_name, paystack_bank_code, paystack_account_last4",
      [id, name.trim(), normalizedEmail, passwordHash, role]
    );
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "An account with that email already exists. Sign in instead.");
    throw error;
  }
  await regenerateSession(request, result.rows[0].id);
  return response.status(201).json({
    user: publicUser(result.rows[0]),
    csrfToken: request.session.csrfToken
  });
});

app.post("/api/auth/login", authLimiter, async (request, response) => {
  const email = typeof request.body.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = request.body.password;
  if (!email || typeof password !== "string" || password.length > 128) {
    throw new HttpError(400, "Enter your email and password.");
  }
  const result = await pool.query(
    "SELECT id, name, email, role, password_hash, paystack_subaccount_code, paystack_account_name, paystack_bank_code, paystack_account_last4 FROM users WHERE email = $1",
    [email]
  );
  const user = result.rows[0];
  const passwordMatches = await bcrypt.compare(
    password,
    user?.password_hash || "$2a$12$C6UzMDM.H6dfI/f/IKcEe.2iRz8A9M9oJ9F9B8v8cP8z5QK7Gq7KS"
  );
  if (!passwordMatches) throw new HttpError(401, "Email or password is incorrect.");
  await regenerateSession(request, user.id);
  return response.json({ user: publicUser(user), csrfToken: request.session.csrfToken });
});

app.post("/api/auth/logout", requireAuth, (request, response, next) => {
  request.session.destroy((error) => {
    if (error) return next(error);
    response.clearCookie("openshop.sid", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax"
    });
    return response.json({ ok: true });
  });
});

app.get("/api/listings", async (_request, response) => {
  const result = await pool.query(
    `SELECT l.*, u.name AS seller_name, u.paystack_subaccount_code AS seller_subaccount_code
     FROM listings l JOIN users u ON u.id = l.seller_id
     WHERE l.active = TRUE ORDER BY l.created_at DESC LIMIT 300`
  );
  response.json({ listings: result.rows.map(serializeListing) });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 11, parts: 12, fieldSize: 2048 }
});

app.post("/api/listings", listingLimiter, requireAuth, requireRole("seller"), upload.single("image"), async (request, response) => {
  const { type, title, category, description, amount, currency, priceUnit, usdtNetwork, usdtAmount, usdtAddress } = request.body;
  const normalizedCurrency = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!["product", "service"].includes(type) || !validText(title, 70) ||
      !categories.has(category) || !validText(description, 500) ||
      !isValidAmount(amount) || !currencyCodes.has(normalizedCurrency) ||
      (priceUnit && !validText(priceUnit, 30))) {
    throw new HttpError(400, "Check the listing type, title, category, description, amount, currency, and unit.");
  }
  if (!request.file) throw new HttpError(400, "Choose a product or service photo.");
  const paymentOptions = parsePaymentOptions(request);
  const hasUsdt = paymentOptions.has("usdt");
  if (hasUsdt && (!["TRC20", "ERC20", "Polygon", "BEP20"].includes(usdtNetwork) ||
      !isValidAmount(usdtAmount) ||
      !isValidUsdtWalletAddress(usdtNetwork, usdtAddress))) {
    throw new HttpError(400, "Choose a USDT network, enter the exact amount, and provide a wallet address matching that network.");
  }
  if (!hasUsdt && (usdtNetwork || usdtAmount || usdtAddress)) {
    throw new HttpError(400, "Remove USDT wallet details or enable USDT for this listing.");
  }
  const detectedType = await fileTypeFromBuffer(request.file.buffer);
  const extension = detectedType && imageExtensions.get(detectedType.mime);
  if (!extension) throw new HttpError(400, "Upload a valid JPG, PNG, or WebP image.");
  await mkdir(uploadDirectory, { recursive: true });
  const fileName = `${crypto.randomUUID()}.${extension}`;
  const filePath = path.join(uploadDirectory, fileName);
  const imagePath = `/uploads/${fileName}`;
  const id = crypto.randomUUID();
  try {
    await writeFile(filePath, request.file.buffer, { flag: "wx" });
    const result = await pool.query(
      `INSERT INTO listings
       (id, seller_id, type, title, category, description, amount, currency, price_unit,
        accept_paystack, usdt_network, usdt_amount, usdt_address, image_path)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        id,
        request.user.id,
        type,
        title.trim(),
        category,
        description.trim(),
        amount,
        normalizedCurrency,
        priceUnit ? priceUnit.trim() : null,
        paymentOptions.has("paystack"),
        hasUsdt ? usdtNetwork : null,
        hasUsdt ? usdtAmount : null,
        hasUsdt ? usdtAddress.trim() : null,
        imagePath
      ]
    );
    response.status(201).json({
      listing: serializeListing({ ...result.rows[0], seller_name: request.user.name, seller_subaccount_code: request.user.paystack_subaccount_code })
    });
  } catch (error) {
    await unlink(filePath).catch(() => {});
    throw error;
  }
});

app.get("/api/payments/banks", requireAuth, requireRole("seller"), async (_request, response) => {
  const data = await paystackRequest("/bank?country=nigeria&perPage=100");
  response.json({
    banks: data
      .filter((bank) => bank.active !== false && bank.code)
      .map((bank) => ({ name: bank.name, code: String(bank.code) }))
  });
});

app.post("/api/payments/seller-account", onboardingLimiter, requireAuth, requireRole("seller"), async (request, response) => {
  const businessName = typeof request.body.businessName === "string" ? request.body.businessName.trim() : "";
  const bankCode = typeof request.body.bankCode === "string" ? request.body.bankCode.trim() : "";
  const accountNumber = typeof request.body.accountNumber === "string" ? request.body.accountNumber.trim() : "";
  if (!validText(businessName, 100) || !/^[0-9]{10}$/.test(accountNumber) || !/^[A-Za-z0-9_-]{1,20}$/.test(bankCode)) {
    throw new HttpError(400, "Enter a business name, choose a bank, and provide a 10-digit Nigerian account number.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const accountResult = await client.query(
      "SELECT paystack_subaccount_code FROM users WHERE id = $1 FOR UPDATE",
      [request.user.id]
    );
    if (accountResult.rows[0]?.paystack_subaccount_code) {
      throw new HttpError(409, "A Paystack payout account is already connected to this seller account.");
    }
    const resolved = await paystackRequest(
      `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`
    );
    if (!resolved.account_name) throw new HttpError(422, "Paystack could not resolve that bank account.");
    const subaccount = await paystackRequest("/subaccount", {
      method: "POST",
      body: JSON.stringify({
        business_name: businessName,
        settlement_bank: bankCode,
        account_number: accountNumber,
        percentage_charge: 0,
        primary_contact_email: request.user.email,
        primary_contact_name: request.user.name
      })
    });
    if (!subaccount.subaccount_code) throw new HttpError(502, "Paystack did not return a seller subaccount code.");
    const updated = await client.query(
      `UPDATE users
       SET paystack_subaccount_code = $2, paystack_account_name = $3,
           paystack_bank_code = $4, paystack_account_last4 = $5
       WHERE id = $1
       RETURNING id, name, email, role, paystack_subaccount_code, paystack_account_name, paystack_bank_code, paystack_account_last4`,
      [request.user.id, subaccount.subaccount_code, resolved.account_name, bankCode, accountNumber.slice(-4)]
    );
    await client.query("COMMIT");
    response.status(201).json({ user: publicUser(updated.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.post("/api/payments/initialize", paymentLimiter, requireAuth, requireRole("buyer"), async (request, response) => {
  const { listingId, channel } = request.body;
  if (!cryptoValidateUuid(listingId) || !["card", "bank_transfer"].includes(channel)) {
    throw new HttpError(400, "Choose a valid listing and payment method.");
  }
  const listingResult = await pool.query(
    `SELECT l.*, u.paystack_subaccount_code
     FROM listings l JOIN users u ON u.id = l.seller_id
     WHERE l.id = $1 AND l.active = TRUE`,
    [listingId]
  );
  const listing = listingResult.rows[0];
  if (!listing) throw new HttpError(404, "This listing is no longer available.");
  if (listing.seller_id === request.user.id) throw new HttpError(403, "You cannot buy your own listing.");
  if (!listing.accept_paystack) throw new HttpError(409, "The seller has not enabled Paystack checkout for this listing.");
  if (!listing.paystack_subaccount_code) throw new HttpError(409, "The seller has not connected a Paystack payout account.");
  if (listing.currency !== "NGN") {
    throw new HttpError(422, "Paystack checkout is currently available only for NGN listings. The seller's listed currency remains visible.");
  }
  const reference = `os_${crypto.randomUUID().replaceAll("-", "")}`;
  const orderId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO orders (id, listing_id, buyer_id, seller_id, amount, currency, payment_method, status, paystack_reference)
     VALUES ($1, $2, $3, $4, $5, $6, 'paystack', 'pending', $7)`,
    [orderId, listing.id, request.user.id, listing.seller_id, listing.amount, listing.currency, reference]
  );
  try {
    const baseUrl = process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`;
    const checkout = await paystackRequest("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify({
        email: request.user.email,
        amount: toMinorUnits(listing.amount),
        currency: listing.currency,
        reference,
        callback_url: `${baseUrl.replace(/\/$/, "")}/?payment=return`,
        subaccount: listing.paystack_subaccount_code,
        bearer: "subaccount",
        channels: [channel]
      })
    });
    return response.json({ authorizationUrl: checkout.authorization_url, reference });
  } catch (error) {
    await pool.query(
      "UPDATE orders SET status = 'failed', updated_at = NOW() WHERE id = $1 AND status = 'pending'",
      [orderId]
    );
    throw error;
  }
});

app.post("/api/payments/verify", paymentLimiter, requireAuth, requireRole("buyer"), async (request, response) => {
  const reference = typeof request.body.reference === "string" ? request.body.reference.trim() : "";
  if (!/^os_[a-f\d]{32}$/i.test(reference)) throw new HttpError(400, "Invalid payment reference.");
  const orderResult = await pool.query(
    `SELECT o.*, u.email AS buyer_email, s.paystack_subaccount_code
     FROM orders o
     JOIN users u ON u.id = o.buyer_id
     JOIN users s ON s.id = o.seller_id
     WHERE o.paystack_reference = $1 AND o.buyer_id = $2`,
    [reference, request.user.id]
  );
  const order = orderResult.rows[0];
  if (!order) throw new HttpError(404, "Payment order not found.");
  if (order.status === "paid") return response.json({ status: "paid" });
  const transaction = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
  const subaccountCode = transaction.subaccount_code ||
    (typeof transaction.subaccount === "string" ? transaction.subaccount : transaction.subaccount?.subaccount_code);
  const validTransaction = transaction.status === "success" &&
    Number(transaction.amount) === toMinorUnits(order.amount) &&
    transaction.currency === order.currency &&
    (!transaction.customer?.email || transaction.customer.email.toLowerCase() === order.buyer_email) &&
    (!subaccountCode || subaccountCode === order.paystack_subaccount_code);
  if (!validTransaction) {
    if (transaction.status === "failed" || transaction.status === "abandoned") {
      await pool.query(
        "UPDATE orders SET status = 'failed', updated_at = NOW() WHERE id = $1 AND status = 'pending'",
        [order.id]
      );
      return response.json({ status: "failed" });
    }
    return response.json({ status: "pending" });
  }
  await pool.query(
    `UPDATE orders SET status = 'paid', paystack_transaction_id = $2, updated_at = NOW()
     WHERE id = $1 AND status = 'pending'`,
    [order.id, String(transaction.id)]
  );
  return response.json({ status: "paid" });
});

app.post("/api/orders/usdt", paymentLimiter, requireAuth, requireRole("buyer"), async (request, response) => {
  const listingId = request.body.listingId;
  const txHash = typeof request.body.transactionHash === "string" ? request.body.transactionHash.trim() : "";
  if (!cryptoValidateUuid(listingId)) {
    throw new HttpError(400, "Enter a valid listing and transaction reference.");
  }
  const listingResult = await pool.query(
    "SELECT id, seller_id, amount, currency, usdt_network, usdt_address FROM listings WHERE id = $1 AND active = TRUE",
    [listingId]
  );
  const listing = listingResult.rows[0];
  if (!listing || !listing.usdt_network || !listing.usdt_address) {
    throw new HttpError(409, "USDT is not enabled for this listing.");
  }
  if (!isValidUsdtTransactionHash(listing.usdt_network, txHash)) {
    throw new HttpError(400, "Enter a valid transaction hash for the listing's USDT network.");
  }
  if (listing.seller_id === request.user.id) throw new HttpError(403, "You cannot buy your own listing.");
  const id = crypto.randomUUID();
  try {
    await pool.query(
      `INSERT INTO orders
       (id, listing_id, buyer_id, seller_id, amount, currency, payment_method, status, usdt_tx_hash)
       VALUES ($1, $2, $3, $4, $5, $6, 'usdt', 'pending_manual', $7)`,
      [id, listing.id, request.user.id, listing.seller_id, listing.amount, listing.currency, txHash]
    );
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "That transaction reference has already been submitted.");
    throw error;
  }
  response.status(201).json({
    order: { id, status: "pending_manual", message: "Submitted. The seller must verify receipt before this order is marked paid." }
  });
});

app.get("/api/orders", requireAuth, async (request, response) => {
  const result = await pool.query(
    `SELECT o.id, o.listing_id, o.amount, o.currency, o.payment_method, o.status,
            o.paystack_reference, o.usdt_tx_hash, o.seller_id, o.created_at, o.updated_at,
            l.title AS listing_title, l.usdt_network, l.usdt_amount, l.usdt_address,
            b.name AS buyer_name, s.name AS seller_name
     FROM orders o
     JOIN listings l ON l.id = o.listing_id
     JOIN users b ON b.id = o.buyer_id
     JOIN users s ON s.id = o.seller_id
     WHERE o.buyer_id = $1 OR o.seller_id = $1
     ORDER BY o.created_at DESC LIMIT 100`,
    [request.user.id]
  );
  response.json({
    orders: result.rows.map((order) => ({
      ...order,
      isSeller: order.seller_id === request.user.id
    }))
  });
});

app.post("/api/orders/:id/confirm-usdt", requireAuth, requireRole("seller"), async (request, response) => {
  if (!cryptoValidateUuid(request.params.id)) throw new HttpError(400, "Invalid order.");
  const result = await pool.query(
    `UPDATE orders
     SET status = 'paid', updated_at = NOW()
     WHERE id = $1 AND seller_id = $2 AND payment_method = 'usdt' AND status = 'pending_manual'
     RETURNING id, status`,
    [request.params.id, request.user.id]
  );
  if (!result.rows[0]) throw new HttpError(409, "This order is not awaiting your USDT verification.");
  response.json({ order: result.rows[0] });
});

app.post("/api/chats", requireAuth, requireRole("buyer"), async (request, response) => {
  const listingId = request.body.listingId;
  if (!cryptoValidateUuid(listingId)) throw new HttpError(400, "Invalid listing.");
  const listingResult = await pool.query(
    "SELECT id, seller_id FROM listings WHERE id = $1 AND active = TRUE",
    [listingId]
  );
  const listing = listingResult.rows[0];
  if (!listing) throw new HttpError(404, "This seller listing is unavailable for chat.");
  if (listing.seller_id === request.user.id) throw new HttpError(403, "You cannot start a conversation with yourself.");
  const result = await pool.query(
    `INSERT INTO conversations (id, listing_id, buyer_id, seller_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (listing_id, buyer_id) DO UPDATE SET updated_at = conversations.updated_at
     RETURNING id`,
    [crypto.randomUUID(), listing.id, request.user.id, listing.seller_id]
  );
  response.status(201).json({ threadId: result.rows[0].id });
});

app.get("/api/chats", requireAuth, async (request, response) => {
  const result = await pool.query(
    `SELECT c.id, c.listing_id, l.title AS listing_title, c.buyer_id, b.name AS buyer_name,
            c.seller_id, s.name AS seller_name, c.updated_at, last.body AS last_message
     FROM conversations c
     JOIN listings l ON l.id = c.listing_id
     JOIN users b ON b.id = c.buyer_id
     JOIN users s ON s.id = c.seller_id
     LEFT JOIN LATERAL (
       SELECT body FROM messages WHERE thread_id = c.id ORDER BY created_at DESC LIMIT 1
     ) last ON TRUE
     WHERE c.buyer_id = $1 OR c.seller_id = $1
     ORDER BY c.updated_at DESC`,
    [request.user.id]
  );
  response.json({ threads: result.rows });
});

app.get("/api/chats/:id/messages", requireAuth, async (request, response) => {
  if (!cryptoValidateUuid(request.params.id)) throw new HttpError(400, "Invalid conversation.");
  const conversation = await pool.query(
    "SELECT id FROM conversations WHERE id = $1 AND (buyer_id = $2 OR seller_id = $2)",
    [request.params.id, request.user.id]
  );
  if (!conversation.rows[0]) throw new HttpError(404, "Conversation not found.");
  const result = await pool.query(
    `SELECT m.id, m.sender_id, u.name AS sender_name, m.body, m.created_at
     FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE m.thread_id = $1 ORDER BY m.created_at ASC LIMIT 500`,
    [request.params.id]
  );
  response.json({ messages: result.rows });
});

app.post("/api/chats/:id/messages", messageLimiter, requireAuth, async (request, response) => {
  if (!cryptoValidateUuid(request.params.id)) throw new HttpError(400, "Invalid conversation.");
  const body = typeof request.body.body === "string" ? request.body.body.trim() : "";
  if (!validText(body, 1000)) throw new HttpError(400, "Messages must contain 1–1000 characters.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const conversation = await client.query(
      "SELECT id FROM conversations WHERE id = $1 AND (buyer_id = $2 OR seller_id = $2) FOR UPDATE",
      [request.params.id, request.user.id]
    );
    if (!conversation.rows[0]) throw new HttpError(404, "Conversation not found.");
    const id = crypto.randomUUID();
    const message = await client.query(
      "INSERT INTO messages (id, thread_id, sender_id, body) VALUES ($1, $2, $3, $4) RETURNING id, sender_id, body, created_at",
      [id, request.params.id, request.user.id, body]
    );
    await client.query("UPDATE conversations SET updated_at = NOW() WHERE id = $1", [request.params.id]);
    await client.query("COMMIT");
    return response.status(201).json({
      message: { ...message.rows[0], sender_name: request.user.name }
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.use("/uploads", express.static(uploadDirectory, {
  dotfiles: "deny",
  fallthrough: false,
  maxAge: "1y",
  immutable: true
}));
app.get("/", (_request, response) => response.sendFile(path.join(root, "index.html")));
app.get("/styles.css", (_request, response) => response.sendFile(path.join(root, "styles.css")));
app.get("/script.js", (_request, response) => response.sendFile(path.join(root, "script.js")));
app.use("/images", express.static(path.join(root, "images"), {
  dotfiles: "deny",
  fallthrough: false,
  maxAge: "30d"
}));
app.use("/api", (_request, response) => response.status(404).json({ error: "API endpoint not found." }));

app.use((error, _request, response, _next) => {
  if (response.headersSent) return;
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Image must be 5 MB or smaller."
      : "Could not accept that image upload.";
    return response.status(400).json({ error: message });
  }
  if (error instanceof HttpError) {
    return response.status(error.status).json({ error: error.message });
  }
  if (error.type === "entity.too.large") {
    return response.status(413).json({ error: "The submitted data is too large." });
  }
  if (error.type === "entity.parse.failed") {
    return response.status(400).json({ error: "The request body is not valid JSON." });
  }
  if (error.status === 404) {
    return response.status(404).json({ error: "Requested resource not found." });
  }
  console.error("OpenShop request failed:", error.message);
  return response.status(500).json({ error: "The request could not be completed. Please try again." });
});

async function regenerateSession(request, userId) {
  await new Promise((resolve, reject) => {
    request.session.regenerate((error) => error ? reject(error) : resolve());
  });
  request.session.userId = userId;
  request.session.csrfToken = crypto.randomBytes(32).toString("hex");
  await new Promise((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
}

function cryptoValidateUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

await mkdir(uploadDirectory, { recursive: true });
await initializeSchema();
const server = app.listen(port, () => {
  console.log(`OpenShop server listening on port ${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
    process.exit(0);
  });
}
