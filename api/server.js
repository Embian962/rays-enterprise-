import "dotenv/config";
import { AwsClient } from "aws4fetch";
import cors from "cors";
import crypto from "crypto";
import express from "express";
import pg from "pg";
import sharp from "sharp";
import { ensureAccountSchema, setupAccounts } from "./accounts.js";
import { ensureSettingsSchema, setupDailySummary } from "./daily-summary.js";
import { createNotifications, ensureNotificationSchema, nameOf } from "./notifications.js";

const { Pool } = pg;
const app = express();
const port = process.env.PORT || 3000;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required. Copy .env.example to .env for local development.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

// Older Supabase setups may already have a `products` table but not the
// columns added for the shared catalog. Keep this migration idempotent so a
// Render deploy repairs that incomplete table without requiring dashboard
// access. Existing columns and product data are left untouched.
const ensureProductSchema = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      category TEXT NOT NULL,
      colors JSONB NOT NULL DEFAULT '[]'::jsonb,
      image TEXT,
      images JSONB NOT NULL DEFAULT '[]'::jsonb,
      featured BOOLEAN NOT NULL DEFAULT FALSE,
      sale_price NUMERIC(12, 2),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      ADD COLUMN IF NOT EXISTS colors JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS image TEXT,
      ADD COLUMN IF NOT EXISTS image_url TEXT,
      ADD COLUMN IF NOT EXISTS images JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS featured BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS sale_price NUMERIC(12, 2),
      ADD COLUMN IF NOT EXISTS description TEXT,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  `);
};

const ensureSharedDataSchema = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id BIGSERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      customer_email TEXT,
      customer_phone TEXT NOT NULL,
      customer_location TEXT NOT NULL,
      customer_notes TEXT,
      products JSONB NOT NULL,
      total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Pending',
      status TEXT NOT NULL DEFAULT 'Pending',
      client_request_id TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    )
  `);
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email TEXT");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reference TEXT");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_returned BOOLEAN NOT NULL DEFAULT FALSE");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_request_id TEXT");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS orders_client_request_id_unique ON orders (client_request_id) WHERE client_request_id IS NOT NULL");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reviews (
      id BIGSERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      product_name TEXT,
      rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL,
      client_request_id TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("ALTER TABLE reviews ADD COLUMN IF NOT EXISTS client_request_id TEXT");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS reviews_client_request_id_unique ON reviews (client_request_id) WHERE client_request_id IS NOT NULL");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact_messages (
      id BIGSERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
    await pool.query("ALTER TABLE contact_messages ADD COLUMN IF NOT EXISTS customer_phone TEXT");
  await pool.query("CREATE INDEX IF NOT EXISTS orders_created_at_index ON orders (created_at DESC)");
  await pool.query("CREATE SEQUENCE IF NOT EXISTS customer_order_number_seq START WITH 1");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_number BIGINT");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS orders_order_number_unique ON orders (order_number) WHERE order_number IS NOT NULL");
  await pool.query("CREATE INDEX IF NOT EXISTS reviews_created_at_index ON reviews (created_at DESC)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS offline_sales (
      id BIGSERIAL PRIMARY KEY,
      customer_name TEXT,
      customer_phone TEXT,
      notes TEXT,
      total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
      payment_method TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS offline_sale_items (
      id BIGSERIAL PRIMARY KEY,
      sale_id BIGINT NOT NULL REFERENCES offline_sales(id) ON DELETE CASCADE,
      product_id BIGINT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
      shortage INTEGER NOT NULL DEFAULT 0 CHECK (shortage >= 0),
      line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0)
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS offline_sales_created_at_index ON offline_sales (created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS offline_sale_items_sale_id_index ON offline_sale_items (sale_id)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_sales_reporting_settings (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      reporting_start_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("INSERT INTO admin_sales_reporting_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS store_profile (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      store_name TEXT NOT NULL DEFAULT '',
      store_address TEXT NOT NULL DEFAULT '',
      store_phone TEXT NOT NULL DEFAULT '',
      store_email TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS quotations (
      id BIGSERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      customer_email TEXT NOT NULL DEFAULT '',
      service_provider TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      items JSONB NOT NULL,
      store_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
      total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
      status TEXT NOT NULL DEFAULT 'Issued',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("ALTER TABLE quotations ADD COLUMN IF NOT EXISTS store_profile JSONB NOT NULL DEFAULT '{}'::jsonb");
  await pool.query("CREATE INDEX IF NOT EXISTS quotations_created_at_index ON quotations (created_at DESC)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS receipts (
      id BIGSERIAL PRIMARY KEY,
      source_type TEXT NOT NULL CHECK (source_type IN ('offline', 'online')),
      source_id BIGINT NOT NULL,
      service_provider TEXT NOT NULL,
      snapshot JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source_type, source_id)
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS receipts_created_at_index ON receipts (created_at DESC)");

  // What the shop pays for its goods. The cost at the time of a sale is kept with
  // the sale, so profit stays right when buying prices change later.
  await pool.query("ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12, 2) CHECK (cost_price >= 0)");
  await pool.query("ALTER TABLE offline_sale_items ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2)");
  await pool.query("ALTER TABLE offline_sales ADD COLUMN IF NOT EXISTS client_request_id TEXT UNIQUE");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS item_costs JSONB");
  await pool.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_method TEXT NOT NULL DEFAULT 'delivery', ADD COLUMN IF NOT EXISTS delivery_area TEXT NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS delivery_fee NUMERIC(12, 2) NOT NULL DEFAULT 0");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS purchases (
      id BIGSERIAL PRIMARY KEY,
      supplier TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT NOT NULL DEFAULT '',
      total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
      purchased_on DATE NOT NULL,
      client_request_id TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS purchase_items (
      id BIGSERIAL PRIMARY KEY,
      purchase_id BIGINT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id BIGINT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_cost NUMERIC(12, 2) NOT NULL CHECK (unit_cost >= 0),
      line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0)
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS purchases_purchased_on_index ON purchases (purchased_on DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS purchase_items_purchase_id_index ON purchase_items (purchase_id)");
  // Supabase opens new tables to its public key unless this is on. This server
  // owns the tables, so it is not affected.
  for (const table of ["purchases", "purchase_items"]) await pool.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
};
const allowedOrigins = new Set([
  ...(process.env.FRONTEND_ORIGIN || "").split(",").map(origin => origin.trim()).filter(Boolean),
  "https://rays-enterprise-sw87.vercel.app",
  "http://localhost:5500",
  "http://127.0.0.1:5500"
]);
// The live storefront reaches the API through Vercel's /api proxy (same
// origin), so CORS only matters for direct browser calls. Only the shop's own
// sites may read API responses directly; other websites get no CORS headers.
// Add extra sites to FRONTEND_ORIGIN (comma-separated) if needed.
app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.has(origin));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Admin-Key", "X-Admin-Token"],
  exposedHeaders: ["Authorization"]
}));
// Product photos are sent from the admin page as base64 data URLs. Base64 adds
// roughly one third to the original file size, so the old 8 MB JSON limit
// rejected ordinary phone photos before the product route or database query
// could run.
app.use(express.json({ limit: "25mb" }));

// A change to products, orders or sales makes the kept product list out of date.
app.use((req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) res.on("finish", forgetCatalog);
  next();
});

const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

const formatBusinessDate = value => new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  dateStyle: "medium",
  timeStyle: "short"
}).format(new Date(value));
// Older orders carry full copies of the product photos. Leave those in the
// database: "data:" is enough for serializeOrderProducts to turn into a link.
const lightPhoto = value => `CASE WHEN ${value} LIKE 'data:%' THEN 'data:' ELSE ${value} END`;
const lightOrderProducts = `(
  SELECT COALESCE(jsonb_agg(item
    || CASE WHEN item ? 'image' THEN jsonb_build_object('image', ${lightPhoto("item->>'image'")}) ELSE '{}'::jsonb END
    || CASE WHEN item ? 'image_url' THEN jsonb_build_object('image_url', ${lightPhoto("item->>'image_url'")}) ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(item->'images') = 'array' THEN jsonb_build_object('images', (
         SELECT COALESCE(jsonb_agg(${lightPhoto("photo")} ORDER BY place), '[]'::jsonb) FROM jsonb_array_elements_text(item->'images') WITH ORDINALITY AS p(photo, place)
       )) ELSE '{}'::jsonb END
    ORDER BY position), '[]'::jsonb)
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(orders.products) = 'array' THEN orders.products ELSE '[]'::jsonb END) WITH ORDINALITY AS items(item, position)
) AS products`;
const ORDER_FIELDS = `id, order_number, customer_name, customer_email, customer_phone, customer_location, customer_notes, total,
  payment_method, payment_status, payment_reference, status, created_at, completed_at, delivery_method, delivery_area, delivery_fee, ${lightOrderProducts}`;
const serializeOrderProducts = products => (Array.isArray(products) ? products : []).map(product => {
  const id = encodeURIComponent(product.id || product.productId || "");
  const imagePath = index => id ? `/api/products/${id}/images/${index}` : "";
  const resolveImage = (value, index) => typeof value === "string" && value.startsWith("data:")
    ? imagePath(index)
    : value;
  const images = Array.isArray(product.images) ? product.images.map(resolveImage) : [];
  const image = resolveImage(product.image || product.image_url || images[0] || "", 0);
  return { ...product, image, image_url: image, images };
});

const serializeOrder = order => ({
  id: order.id,
  orderNumber: order.order_number ? "No." + String(order.order_number).padStart(3, "0") : "No." + String(order.id).padStart(3, "0"),
  customerName: order.customer_name,
  customerEmail: order.customer_email || "",
  customerPhone: order.customer_phone,
  customerLocation: order.customer_location,
  customerNotes: order.customer_notes || "",
  products: serializeOrderProducts(order.products),
  total: Number(order.total),
  deliveryMethod: order.delivery_method || "delivery",
  deliveryArea: order.delivery_area || "",
  deliveryFee: Number(order.delivery_fee) || 0,
  paymentMethod: order.payment_method,
  paymentStatus: order.payment_status,
  paymentReference: order.payment_reference || "",
  status: order.status,
  date: formatBusinessDate(order.created_at),
  createdAt: order.created_at,
  completedAt: order.completed_at || null
});

const serializeReview = review => ({
  id: review.id,
  name: review.customer_name,
  product: review.product_name || "",
  rating: Number(review.rating),
  comment: review.comment,
  date: formatBusinessDate(review.created_at),
  createdAt: review.created_at
});
const signToken = value => crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET || "").update(value).digest("base64url");
const safeEqual = (left, right) => {
  const leftBuffer = Buffer.from(left || "");
  const rightBuffer = Buffer.from(right || "");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
};
// Links in emails and invitations point to the site the owner is using, if it is
// one of ours.
const SITE = "https://rays-enterprise-sw87.vercel.app";
const siteAddress = req => {
  const origin = String(req?.get("origin") || "");
  if (allowedOrigins.has(origin)) return origin;
  return process.env.NODE_ENV === "production" ? SITE : (process.env.FRONTEND_ORIGIN || SITE).split(",")[0].trim();
};

// Render hosts the API, while Vercel hosts the storefront. This makes a visit
// to the Render URL useful instead of returning Express's default 404 page.
app.get("/", (_req, res) => {
  res.json({
    service: "Ray's Enterprise API",
    status: "ok",
    health: "/health",
    products: "/api/products"
  });
});

app.get("/health", asyncRoute(async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
}));

// Slow down password guessing. Failed sign-ins are counted per client and in
// total; once either limit is reached, sign-in is refused until the window ends.
// The per-client key uses the forwarded address, which a determined attacker
// can vary, so the overall limit is the backstop.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES_PER_CLIENT = 5;
const LOGIN_MAX_FAILURES_TOTAL = 50;
const loginFailures = new Map();
const loginClientKey = req => String(req.get("x-forwarded-for") || req.socket.remoteAddress || "unknown").split(",")[0].trim();
const recentFailures = key => {
  const now = Date.now();
  const times = (loginFailures.get(key) || []).filter(time => now - time < LOGIN_WINDOW_MS);
  if (times.length) loginFailures.set(key, times); else loginFailures.delete(key);
  return times;
};
const loginBlockedFor = req => {
  const limits = [[loginClientKey(req), LOGIN_MAX_FAILURES_PER_CLIENT], ["*", LOGIN_MAX_FAILURES_TOTAL]];
  for (const [key, max] of limits) {
    const times = recentFailures(key);
    if (times.length >= max) return Math.ceil((times[0] + LOGIN_WINDOW_MS - Date.now()) / 60000);
  }
  return 0;
};
const recordLoginFailure = req => {
  for (const key of [loginClientKey(req), "*"]) loginFailures.set(key, [...recentFailures(key), Date.now()]);
};

const clearLoginFailures = req => loginFailures.delete(loginClientKey(req));
const { notify, stockChanged, routes: notificationRoutes, money: moneyText, niceName } = createNotifications({ pool });
const { isAdmin, isManager, isOwner } = setupAccounts({ notify, app, pool, asyncRoute, safeEqual, signToken, loginBlockedFor, recordLoginFailure, clearLoginFailures, siteAddress });

// What a product is sold for: the sale price, when there is a real one.
const sellingPrice = product => {
  const price = Number(product.price) || 0;
  const sale = Number(product.sale_price) || 0;
  return sale > 0 && sale < price ? sale : price;
};

// The details of a product as typed in the admin. What is not sent stays as it was.
function readProduct(body, current = {}) {
  const wrong = message => Object.assign(new Error(message), { status: 400, expose: true });
  const name = String(body.name ?? current.name ?? "").replace(/\s+/g, " ").trim();
  const price = Number(body.price ?? current.price);
  const stock = Number(body.stock ?? current.stock ?? 0);
  const asked = body.salePrice === undefined ? current.sale_price : body.salePrice;
  const salePrice = asked === null || asked === undefined || asked === "" || Number(asked) === 0 ? null : Number(asked);
  if (!name || name.length > 200) throw wrong("Enter the product's name.");
  if (!Number.isFinite(price) || price < 0 || price > 99_999_999 || body.price === "") throw wrong("Enter a price of zero or more.");
  if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) throw wrong("Stock must be a whole number of zero or more.");
  if (salePrice !== null && !(salePrice > 0 && salePrice < price)) {
    // Only an old sale price that no longer fits is dropped quietly.
    if (body.salePrice !== undefined) throw wrong("The sale price must be lower than the normal price.");
  }
  return {
    name, price, stock,
    salePrice: salePrice !== null && salePrice > 0 && salePrice < price ? salePrice : null,
    category: String(body.category ?? current.category ?? "").trim() || "uncategorized",
    colors: (Array.isArray(body.colors) ? body.colors : current.colors || []).map(color => String(color).trim()).filter(Boolean).slice(0, 40),
    featured: Boolean(body.featured ?? current.featured),
    description: String(body.description ?? current.description ?? "").trim().slice(0, 3000)
  };
}

const normalizeProductImages = (images, image, imageUrl) => {
  const existing = Array.isArray(images) ? images : [];
  const legacy = imageUrl || image;
  return [...new Set([legacy, ...existing].filter(value => typeof value === "string" && value.trim()))];
};

const PRODUCT_IMAGE_BUCKET = "product-images";
const INLINE_IMAGE_REFERENCE_PREFIX = "__rays_inline_image_";
const isInlineImageReference = value => typeof value === "string" && value.startsWith(INLINE_IMAGE_REFERENCE_PREFIX) && value.endsWith("__");
const isDataImage = value => typeof value === "string" && value.startsWith("data:");

// The catalogue gives embedded photos out as links (/api/products/:id/images/:n).
// When a save sends such a link back it means "keep that photo", so it is turned
// back into the stored photo. Storing the link itself would destroy the photo.
const PRODUCT_IMAGE_LINK = /^(?:https?:\/\/[^/]+)?\/api\/products\/([^/?#]+)\/images\/(\d+)(?:[?#].*)?$/i;
const isProductImageLink = value => typeof value === "string" && PRODUCT_IMAGE_LINK.test(value);
const keepStoredPhotos = (sentImages, storedImages, productId) => sentImages
  .map(value => {
    const link = typeof value === "string" ? value.match(PRODUCT_IMAGE_LINK) : null;
    if (!link) return value;
    return decodeURIComponent(link[1]) === String(productId) ? storedImages[Number(link[2])] : null;
  })
  .filter(value => value && !isProductImageLink(value));

// ---------- Where photos are kept ----------
// Cloudflare R2 when its settings are filled in, otherwise Supabase Storage.
// R2 does not charge for photos sent to customers.
const trimSlash = value => String(value || "").trim().replace(/\/+$/, "");
const supabaseStorage = () => {
  const url = trimSlash(process.env.SUPABASE_URL);
  return url ? `${url}/storage/v1/object/public/` : "";
};
const r2 = (() => {
  const { R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey } = process.env;
  const endpoint = trimSlash(process.env.R2_ENDPOINT); // https://<account>.r2.cloudflarestorage.com
  const publicUrl = trimSlash(process.env.R2_PUBLIC_URL); // https://pub-....r2.dev or the shop's own address
  const bucket = String(process.env.R2_BUCKET || "").trim();
  if (!accessKeyId || !secretAccessKey || !endpoint || !publicUrl || !bucket) return null;
  return { endpoint, publicUrl, bucket, client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" }) };
})();
const isR2Photo = url => Boolean(r2) && typeof url === "string" && url.startsWith(r2.publicUrl + "/");

async function saveToR2(objectPath, body) {
  const address = `${r2.endpoint}/${r2.bucket}/${objectPath}`;
  const saved = await r2.client.fetch(address, {
    method: "PUT",
    headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable" },
    body
  });
  if (!saved.ok) throw new Error(`R2 answered ${saved.status}`);
  // Look at the saved copy before anything points to it.
  const check = await fetch(`${r2.publicUrl}/${objectPath}`, { signal: AbortSignal.timeout(20_000) });
  const size = check.ok ? (await check.arrayBuffer()).byteLength : 0;
  if (size !== body.length) throw new Error(`the saved copy could not be read back (${check.status})`);
  return `${r2.publicUrl}/${objectPath}`;
}

const storagePhoto = input => sharp(input, { limitInputPixels: 50_000_000 })
  .rotate()
  .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
  .webp({ quality: 82, effort: 4 })
  .toBuffer();

// Copies a photo from Supabase Storage to R2. Returns "" when it can't be read
// right now; the product then simply keeps its present address.
async function copyPhotoToR2(url, productId) {
  const input = await fetchStoredPhoto(url);
  if (!input) return "";
  const body = await storagePhoto(input);
  const name = crypto.createHash("sha256").update(body).digest("hex").slice(0, 20);
  return saveToR2(`products/${String(productId).replace(/[^a-z0-9_-]/gi, "")}/${name}.webp`, body);
}

async function uploadProductImage(value, productId = "new", stableName = "") {
  if (!isDataImage(value)) return value;

  const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\r\n]+)$/i);
  if (!match) {
    const error = new Error("A product image has an unsupported data format.");
    error.status = 400;
    error.expose = true;
    throw error;
  }

  const supabaseUrl = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!r2 && (!supabaseUrl || !serviceKey)) {
    const error = new Error("Product image storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the API service.");
    error.status = 503;
    error.expose = true;
    throw error;
  }

  const input = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (!input.length || input.length > 20 * 1024 * 1024) {
    const error = new Error("Each product image must be smaller than 20 MB.");
    error.status = 413;
    error.expose = true;
    throw error;
  }

  let optimized;
  try {
    optimized = await storagePhoto(input);
  } catch {
    const error = new Error("This product image could not be processed. Try a JPEG, PNG, WebP, AVIF, GIF, or TIFF image.");
    error.status = 400;
    error.expose = true;
    throw error;
  }
  const safeProductId = String(productId).replace(/[^a-z0-9_-]/gi, "") || "new";
  const safeFileName = String(stableName).replace(/[^a-z0-9_-]/gi, "");
  const objectPath = `products/${safeProductId}/${safeFileName || crypto.randomUUID()}.webp`;
  if (r2) {
    try {
      // The name comes from the photo itself, so a file is never replaced by another photo.
      const name = crypto.createHash("sha256").update(optimized).digest("hex").slice(0, 20);
      return await saveToR2(`products/${safeProductId}/${name}.webp`, optimized);
    } catch (cause) {
      const error = new Error(`Could not store the photo of product ${productId}: ${cause.message}`);
      error.status = 502;
      error.expose = true;
      throw error;
    }
  }
  const upload = await fetch(`${supabaseUrl}/storage/v1/object/${PRODUCT_IMAGE_BUCKET}/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
      "x-upsert": stableName ? "true" : "false"
    },
    body: optimized
  });
  if (!upload.ok) {
    const message = await upload.text();
    const error = new Error(`Could not store product image for product ${productId}: ${message.slice(0, 300)}`);
    error.status = 502;
    error.expose = true;
    throw error;
  }

  return `${supabaseUrl}/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/${objectPath}`;
}

// The photos a product really has, in the order used by /api/products/:id/images/:n.
// A link to that address stored in the database is a photo that was lost, so it is left out.
const storedPhotos = product => normalizeProductImages(
  product.images,
  isProductImageLink(product.image) ? "" : product.image,
  isProductImageLink(product.image_url) ? "" : product.image_url
).filter(image => !isProductImageLink(image));

function publicProduct(product) {
  const images = storedPhotos(product);
  const { image_url: _legacyImageUrl, ...publicFields } = product;
  return { ...publicFields, image: images[0] || "", images };
}

// ---------- Product list ----------
// Older photos are stored inside the product records, and reading them all just
// to list the products took seconds. So the list is kept in memory, and photos
// are looked at only for products whose photos changed since last time.
const CATALOG_KEEP_MS = 30_000;
const photoLinks = new Map(); // product id -> { key, images }
let catalog = null;
let catalogLoading = null;
let catalogVersion = 0;

function forgetCatalog() {
  catalogVersion++;
  catalog = null;
  catalogLoading = null;
}

async function readCatalog() {
  const { rows } = await pool.query(`
    SELECT id, name, price, stock, category, colors, featured, sale_price, COALESCE(description, '') AS description, created_at, updated_at,
      concat_ws('|', updated_at, octet_length(image), octet_length(image_url), pg_column_size(images)) AS photo_key
    FROM products ORDER BY created_at DESC, id DESC
  `);
  const changed = rows.filter(row => photoLinks.get(String(row.id))?.key !== row.photo_key).map(row => row.id);
  if (changed.length) {
    const photos = await pool.query(`
      SELECT id,
        CASE WHEN image LIKE 'data:%' THEN $2 || md5(image) || '__' ELSE image END AS image,
        CASE WHEN image_url LIKE 'data:%' THEN $2 || md5(image_url) || '__' ELSE image_url END AS image_url,
        COALESCE((
          SELECT jsonb_agg(CASE WHEN v.value LIKE 'data:%' THEN $2 || md5(v.value) || '__' ELSE v.value END ORDER BY v.ordinality)
          FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(images) = 'array' THEN images ELSE '[]'::jsonb END) WITH ORDINALITY AS v(value, ordinality)
        ), '[]'::jsonb) AS images
      FROM products WHERE id = ANY($1)
    `, [changed, INLINE_IMAGE_REFERENCE_PREFIX]);
    const keys = new Map(rows.map(row => [String(row.id), row.photo_key]));
    for (const row of photos.rows) {
      // The address contains the photo's own fingerprint, so it only changes when
      // the photo does, and browsers can keep it when just the stock changed.
      const images = storedPhotos(row).map((image, index) => isInlineImageReference(image)
        ? `/api/products/${encodeURIComponent(row.id)}/images/${index}?v=${image.slice(INLINE_IMAGE_REFERENCE_PREFIX.length, -2).slice(0, 12)}`
        : image);
      photoLinks.set(String(row.id), { key: keys.get(String(row.id)), images });
    }
  }
  const listed = new Set(rows.map(row => String(row.id)));
  for (const id of photoLinks.keys()) if (!listed.has(id)) photoLinks.delete(id);
  return rows.map(({ photo_key: _key, ...product }) => {
    const images = photoLinks.get(String(product.id))?.images || [];
    return { ...product, image: images[0] || "", images };
  });
}

async function getCatalog() {
  if (catalog && Date.now() - catalog.at < CATALOG_KEEP_MS) return catalog.products;
  if (!catalogLoading) {
    const version = catalogVersion;
    const loading = readCatalog().then(products => {
      // Something was changed while we were reading: don't keep this copy.
      if (version === catalogVersion) catalog = { at: Date.now(), products };
      return products;
    }).finally(() => { if (catalogLoading === loading) catalogLoading = null; });
    catalogLoading = loading;
  }
  return catalogLoading;
}

// ---------- Smaller photos ----------
const PHOTO_WIDTHS = [400, 1200];
const SMALL_PHOTO_MEMORY = 24 * 1024 * 1024;
const smallPhotos = new Map();
let smallPhotoBytes = 0;
let resizing = 0;
const resizeQueue = [];
sharp.cache(false);
sharp.concurrency(1);

// At most two at a time, so a page full of photos can't use up the server's memory.
async function oneOfTwo(task) {
  if (resizing >= 2) await new Promise(resolve => resizeQueue.push(resolve));
  else resizing++;
  try { return await task(); } finally {
    const next = resizeQueue.shift();
    if (next) next(); else resizing--;
  }
}

const resizePhoto = (input, width) => sharp(input, { limitInputPixels: 50_000_000 })
  .rotate()
  .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
  .webp({ quality: width <= 400 ? 76 : 82, effort: 4 })
  .toBuffer();

function rememberSmallPhoto(key, photo) {
  if (smallPhotos.has(key)) return;
  smallPhotos.set(key, photo);
  smallPhotoBytes += photo.body.length;
  for (const [oldKey, old] of smallPhotos) {
    if (smallPhotoBytes <= SMALL_PHOTO_MEMORY) break;
    smallPhotos.delete(oldKey);
    smallPhotoBytes -= old.body.length;
  }
}

// Photos are only fetched from the shop's own storage. When it is unavailable we
// stop asking for a minute.
let storageRestsUntil = 0;
async function fetchStoredPhoto(url) {
  const fromR2 = isR2Photo(url);
  const fromSupabase = Boolean(supabaseStorage()) && url.startsWith(supabaseStorage());
  if (!fromR2 && (!fromSupabase || Date.now() < storageRestsUntil)) return null;
  const rest = () => { if (!fromR2) storageRestsUntil = Date.now() + 60_000; };
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) {
      if (response.status !== 404 && response.status !== 400) rest();
      return null;
    }
    const body = Buffer.from(await response.arrayBuffer());
    return body.length <= 20 * 1024 * 1024 ? body : null;
  } catch {
    rest();
    return null;
  }
}

app.get("/api/products", asyncRoute(async (req, res) => {
  const products = await getCatalog();
  if (String(req.query.summary || "") === "1") {
    return res.set("Cache-Control", "no-store").json(products.map(product => ({ ...product, images: [], image: "", has_image: product.images.length > 0 })));
  }
  // The shop asks without a "v": Vercel may answer at once from its own copy and
  // refresh it behind the scenes (the shop then asks again, see loadProducts).
  // Browsers must always ask. The admin page adds a "v" and gets the newest.
  res.set("Cache-Control", req.query.v ? "no-store" : "no-cache");
  if (!req.query.v) res.set("Vercel-CDN-Cache-Control", "public, max-age=30, stale-while-revalidate=86400");
  res.json(products);
}));

// Which products sold most in the last 60 days. Only their order is public, not
// how many were sold.
let bestSellers = null;
app.get("/api/best-sellers", asyncRoute(async (_req, res) => {
  if (!bestSellers || Date.now() - bestSellers.at > 10 * 60_000) {
    const { rows } = await pool.query(`SELECT id FROM (
        SELECT i.product_id::text AS id, i.quantity::numeric AS quantity FROM offline_sale_items i JOIN offline_sales s ON s.id=i.sale_id WHERE s.created_at > NOW() - INTERVAL '60 days'
        UNION ALL
        SELECT item->>'id', CASE WHEN item->>'quantity' ~ '^[0-9]+$' THEN (item->>'quantity')::numeric ELSE 0 END
        FROM orders, jsonb_array_elements(CASE WHEN jsonb_typeof(products)='array' THEN products ELSE '[]'::jsonb END) item WHERE status <> 'Cancelled' AND created_at > NOW() - INTERVAL '60 days'
      ) sold WHERE id IS NOT NULL GROUP BY id ORDER BY SUM(quantity) DESC, id LIMIT 40`);
    bestSellers = { at: Date.now(), ids: rows.map(row => row.id) };
  }
  res.set("Cache-Control", "no-cache").set("Vercel-CDN-Cache-Control", "public, max-age=600, stale-while-revalidate=86400").json(bestSellers.ids);
}));

// One photo of a product. ?w=400 gives the small version used on product cards.
app.get("/api/products/:id/images/:index", asyncRoute(async (req, res) => {
  const index = Number(req.params.index);
  const id = Number(req.params.id);
  const missing = () => res.status(404).set("Cache-Control", "public, max-age=60").end();
  if (!Number.isInteger(index) || index < 0 || !Number.isInteger(id)) return missing();
  const asked = Number(req.query.w) || 1200;
  const width = PHOTO_WIDTHS.find(size => asked <= size) || 1200;
  const version = String(req.query.v || "").slice(0, 80);
  const send = photo => res.set({
    "Content-Type": photo.type,
    "Cache-Control": version ? "public, max-age=31536000, immutable" : "public, max-age=300"
  }).send(photo.body);

  const key = `${id}/${index}/${width}/${version}`;
  if (version && smallPhotos.has(key)) return send(smallPhotos.get(key));

  await oneOfTwo(async () => {
    if (version && smallPhotos.has(key)) return send(smallPhotos.get(key));
    // Read only the photo that was asked for, never the whole gallery.
    const { rows } = await pool.query(`
      WITH candidates AS (
        SELECT CASE WHEN COALESCE(image_url, '') <> '' AND image_url NOT LIKE '%/api/products/%/images/%' THEN image_url ELSE image END AS value, 0::bigint AS ordinal
        FROM products WHERE id = $1
        UNION ALL
        SELECT v.value, v.ordinality
        FROM products CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(images) = 'array' THEN images ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS v(value, ordinality)
        WHERE id = $1
      ), photos AS (
        SELECT value, MIN(ordinal) AS ordinal FROM candidates
        WHERE value IS NOT NULL AND BTRIM(value) <> '' AND (value LIKE 'data:%' OR value NOT LIKE '%/api/products/%/images/%')
        GROUP BY value
      )
      SELECT value FROM photos ORDER BY ordinal LIMIT 1 OFFSET $2
    `, [id, index]);
    const image = rows[0]?.value;
    if (!image) return missing();

    const embedded = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]*)$/);
    const input = embedded ? Buffer.from(embedded[2], "base64") : await fetchStoredPhoto(image);
    if (!input) {
      if (!/^https?:\/\//i.test(image)) return missing();
      return res.set("Cache-Control", "public, max-age=60").redirect(302, image);
    }
    let photo;
    try {
      photo = { type: "image/webp", body: await resizePhoto(input, width) };
    } catch {
      // Keep older photos viewable if a file cannot be converted.
      photo = { type: embedded ? embedded[1] : "image/jpeg", body: input };
    }
    if (version && width <= 400) rememberSmallPhoto(key, photo);
    send(photo);
  });
}));


app.post("/api/products", isManager, asyncRoute(async (req, res) => {
  const { image, images = [] } = req.body;
  const product = readProduct(req.body);
  const imageSources = normalizeProductImages(images, image);
  const productImages = [];
  for (const source of imageSources) productImages.push(await uploadProductImage(source));
  const primarySource = image || imageSources[0] || "";
  const primaryIndex = imageSources.indexOf(primarySource);
  const storedPrimaryImage = primaryIndex >= 0 ? productImages[primaryIndex] : productImages[0] || "";
  const { rows } = await pool.query(
    "INSERT INTO products (name, price, stock, category, colors, image, images, featured, sale_price, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
    [product.name, product.price, product.stock, product.category, JSON.stringify(product.colors), storedPrimaryImage, JSON.stringify(productImages), product.featured, product.salePrice, product.description]
  );
  notify({ kind: "product", title: `New product: ${niceName(product.name)}`, body: `${product.price ? moneyText(sellingPrice(rows[0])) : "No price yet"} · ${product.stock} in stock · by ${nameOf(req.admin)}`, view: "products", target: rows[0].id, managersOnly: true, actor: req.admin });
  res.status(201).json(publicProduct(rows[0]));
}));

app.put("/api/products/:id", isManager, asyncRoute(async (req, res) => {
  const { image, images, clearImages = false } = req.body;
  const { rows: current } = await pool.query("SELECT * FROM products WHERE id=$1", [req.params.id]);
  if (!current[0]) return res.status(404).json({ error: "Product not found." });
  const product = readProduct(req.body, current[0]);
  const storedImages = storedPhotos(current[0]);
  const sentImages = normalizeProductImages(images, image);
  // The admin page can save before its photos have loaded. An empty list only
  // removes the photos when the owner asked for that (clearImages).
  const imageSources = sentImages.length || clearImages === true
    ? keepStoredPhotos(sentImages, storedImages, req.params.id)
    : storedImages;
  const productImages = [];
  for (const source of imageSources) {
    // Photos already stored stay exactly as they are; only new ones are uploaded.
    productImages.push(storedImages.includes(source) ? source : await uploadProductImage(source, req.params.id));
  }
  const primaryImage = productImages[0] || "";
  const { rows } = await pool.query(
    "UPDATE products SET name=$1, price=$2, stock=$3, category=$4, colors=$5, image=$6, image_url=NULL, images=$7, featured=$8, sale_price=$9, description=$10, updated_at=NOW() WHERE id=$11 RETURNING *",
    [product.name, product.price, product.stock, product.category, JSON.stringify(product.colors), primaryImage, JSON.stringify(productImages), product.featured, product.salePrice, product.description, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: "Product not found." });
  const was = current[0];
  const changes = [
    was.name !== product.name && "name", sellingPrice(was) !== sellingPrice(rows[0]) && `price ${moneyText(sellingPrice(was))} → ${moneyText(sellingPrice(rows[0]))}`,
    Number(was.stock) !== product.stock && `stock ${Number(was.stock)} → ${product.stock}`, JSON.stringify(storedImages) !== JSON.stringify(productImages) && "photos",
    String(was.description || "") !== product.description && "description", was.category !== product.category && "category", JSON.stringify(was.colors || []) !== JSON.stringify(product.colors) && "colours"
  ].filter(Boolean);
  if (changes.length) notify({ kind: "product", title: `${niceName(product.name)} was changed`, body: `${changes.join(", ")} · by ${nameOf(req.admin)}`, view: "products", target: rows[0].id, managersOnly: true, actor: req.admin });
  res.json(publicProduct(rows[0]));
}));

app.post("/api/admin/migrate-images", isOwner, asyncRoute(async (req, res) => {
  if (!r2 && (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.SUPABASE_URL)) return res.status(503).json({ error: "Photo storage is not configured." });
  const requestedLimit = Number(req.body?.limit);
  const limit = Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 10, 1), 25);
  const after = Math.max(0, Math.floor(Number(req.body?.after)) || 0);
  // The list in memory knows which products still have photos to move, without reading any photo.
  const toMove = url => url.startsWith("/api/products/") || Boolean(r2 && supabaseStorage() && url.startsWith(supabaseStorage()));
  const waiting = (await getCatalog()).filter(product => Number(product.id) > after && product.images.some(toMove)).map(product => Number(product.id)).sort((a, b) => a - b);
  let migratedProducts = 0;
  let migratedImages = 0;
  let leftForLater = 0;
  let lastId = after;
  for (const id of waiting.slice(0, limit)) {
    lastId = id;
    const client = await pool.connect();
    try {
      // Nobody can change this product while its photos are being moved.
      await client.query("BEGIN");
      const product = (await client.query("SELECT id, image, image_url, images FROM products WHERE id=$1 FOR UPDATE", [id])).rows[0];
      const photos = product ? storedPhotos(product) : [];
      const moved = [];
      let changed = 0;
      for (const [index, photo] of photos.entries()) {
        let address = photo;
        if (isDataImage(photo)) address = await uploadProductImage(photo, id, `legacy-${index + 1}`);
        else if (r2 && supabaseStorage() && photo.startsWith(supabaseStorage())) address = await copyPhotoToR2(photo, id).catch(() => "") || photo;
        if (address !== photo) changed++; else if (!isR2Photo(photo)) leftForLater++;
        moved.push(address);
      }
      if (changed) {
        const images = [...new Set(moved)];
        await client.query("UPDATE products SET image=$1, image_url=NULL, images=$2, updated_at=NOW() WHERE id=$3", [images[0], JSON.stringify(images), id]);
        migratedProducts++;
        migratedImages += changed;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  res.json({ migratedProducts, migratedImages, leftForLater, lastId, remainingProducts: Math.max(0, waiting.length - limit) });
}));
app.delete("/api/products/:id", isManager, asyncRoute(async (req, res) => {
  const result = await pool.query("DELETE FROM products WHERE id=$1 RETURNING name", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Product not found." });
  notify({ kind: "product", title: `${niceName(result.rows[0].name)} was deleted`, body: `By ${nameOf(req.admin)}`, view: "products", managersOnly: true, actor: req.admin });
  res.status(204).end();
}));

// Customers can refresh only an order that matches the phone number used when
// it was placed. This keeps order status available without exposing all orders.
app.get("/api/offline-sales", isManager, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`SELECT s.*, COALESCE(json_agg(i ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL), '[]') AS items FROM offline_sales s LEFT JOIN offline_sale_items i ON i.sale_id=s.id GROUP BY s.id ORDER BY s.created_at DESC`);
  res.json(rows);
}));

app.post("/api/offline-sales", isAdmin, asyncRoute(async (req, res) => {
  const { customerName = "", customerPhone = "", notes = "", paymentMethod = "Cash", items = [], clientRequestId = "", servedBy = "" } = req.body || {};
  if (!Array.isArray(items) || !items.length || items.length > 200) return res.status(400).json({ error: "Add at least one product to the sale." });
  const requestId = String(clientRequestId || "").trim().slice(0, 100) || null;
  const savedBefore = async () => requestId && (await pool.query("SELECT * FROM offline_sales WHERE client_request_id=$1", [requestId])).rows[0];
  const earlier = await savedBefore();
  if (earlier) return res.json({ ...earlier, items: [], receipt: await makeReceipt(pool, "offline", earlier.id) });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const normalized = [];
    const stockMoves = [];
    for (const item of items) {
      const productId = Number(item.productId || item.id);
      const quantity = Math.floor(Number(item.quantity));
      if (!Number.isInteger(productId) || quantity < 1) throw new Error("Each sale item needs a valid product and quantity.");
      const result = await client.query("SELECT id, name, price, sale_price, stock, cost_price FROM products WHERE id=$1 FOR UPDATE", [productId]);
      if (!result.rows[0]) throw new Error(`Product ${productId} was not found.`);
      const product = result.rows[0];
      const shortage = Math.max(quantity - Number(product.stock || 0), 0);
      const decrement = Math.min(quantity, Number(product.stock || 0));
      if (decrement) await client.query("UPDATE products SET stock=stock-$1, updated_at=NOW() WHERE id=$2", [decrement, productId]);
      const unitPrice = Number(item.unitPrice ?? sellingPrice(product)) || 0;
      if (unitPrice < 0) throw new Error("A selling price can't be less than zero.");
      stockMoves.push({ id: productId, name: product.name, before: Number(product.stock || 0), after: Number(product.stock || 0) - decrement });
      normalized.push({ productId, productName: product.name, quantity, unitPrice, shortage, lineTotal: quantity * unitPrice, unitCost: product.cost_price });
    }
    const total = normalized.reduce((sum, item) => sum + item.lineTotal, 0);
    const sale = await client.query("INSERT INTO offline_sales (customer_name, customer_phone, notes, total, payment_method, client_request_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [String(customerName).trim(), String(customerPhone).trim(), String(notes).trim(), total, String(paymentMethod).trim() || "Cash", requestId]);
    for (const item of normalized) await client.query("INSERT INTO offline_sale_items (sale_id, product_id, product_name, quantity, unit_price, shortage, line_total, unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [sale.rows[0].id, item.productId, item.productName, item.quantity, item.unitPrice, item.shortage, item.lineTotal, item.unitCost]);
    const receipt = await makeReceipt(client, "offline", sale.rows[0].id, servedBy);
    await client.query("COMMIT");
    const pieces = normalized.reduce((sum, item) => sum + item.quantity, 0);
    notify({ kind: "sale", title: `In-shop sale: ${moneyText(total)}`, body: `${pieces} ${pieces === 1 ? "item" : "items"} · ${sale.rows[0].payment_method} · by ${String(servedBy).trim().slice(0, 60) || nameOf(req.admin)}`, view: "receipts", target: receipt?.id || "", managersOnly: true, actor: req.admin });
    stockChanged(stockMoves);
    res.status(201).json({ ...sale.rows[0], items: normalized.map(({ unitCost: _cost, ...item }) => item), receipt });
  } catch (error) {
    await client.query("ROLLBACK");
    const saved = error.code === "23505" && await savedBefore();
    if (saved) return res.json({ ...saved, items: [], receipt: await makeReceipt(pool, "offline", saved.id) });
    res.status(409).json({ error: error.message });
  }
  finally { client.release(); }
}));
const badRequest = message => Object.assign(new Error(message), { status: 400, expose: true });
const moneyInput = (value, label) => {
  const number = Number(value);
  if (value === "" || value === null || value === undefined || !Number.isFinite(number) || number < 0 || number > 99_999_999) throw badRequest(`${label} must be zero or more.`);
  return Math.round(number * 100) / 100;
};

// Stock and buying price of one product. Nothing else about it is touched.
app.patch("/api/products/:id/stock", isManager, asyncRoute(async (req, res) => {
  const { stock, costPrice } = req.body || {};
  const set = [];
  const values = [];
  if (stock !== undefined) {
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) throw badRequest("Stock must be a whole number of zero or more.");
    values.push(stock); set.push(`stock=$${values.length}`);
  }
  if (costPrice !== undefined) {
    values.push(costPrice === null ? null : moneyInput(costPrice, "The buying price")); set.push(`cost_price=$${values.length}`);
  }
  if (!set.length) throw badRequest("Nothing to save.");
  values.push(Number(req.params.id) || 0);
  const { rows } = await pool.query(`UPDATE products p SET ${set.join(", ")}, updated_at=NOW() FROM (SELECT id, stock AS stock_before FROM products WHERE id=$${values.length} FOR UPDATE) old WHERE p.id=old.id RETURNING p.id, p.name, p.stock, p.cost_price, old.stock_before`, values);
  if (!rows[0]) return res.status(404).json({ error: "Product not found." });
  if (stock !== undefined && Number(rows[0].stock_before) !== stock) notify({ kind: "product", title: `Stock of ${niceName(rows[0].name)} changed`, body: `${Number(rows[0].stock_before)} → ${stock} · by ${nameOf(req.admin)}`, view: "products", target: rows[0].id, managersOnly: true, actor: req.admin });
  res.json({ id: rows[0].id, stock: Number(rows[0].stock), costPrice: rows[0].cost_price === null ? null : Number(rows[0].cost_price) });
}));

// Buying prices are only ever sent to a signed-in admin, never with the product list.
app.get("/api/admin/costs", isManager, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT id, cost_price FROM products WHERE cost_price IS NOT NULL");
  res.set("Cache-Control", "no-store").json(Object.fromEntries(rows.map(row => [row.id, Number(row.cost_price)])));
}));

const purchaseList = (where, values) => pool.query(`
  SELECT p.id, p.supplier, p.payment_method, p.notes, p.total::float AS total, to_char(p.purchased_on, 'YYYY-MM-DD') AS purchased_on, p.created_at,
    COALESCE(json_agg(json_build_object('productId', i.product_id, 'name', i.product_name, 'quantity', i.quantity, 'unitCost', i.unit_cost, 'lineTotal', i.line_total) ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
  FROM purchases p LEFT JOIN purchase_items i ON i.purchase_id = p.id ${where} GROUP BY p.id ORDER BY p.purchased_on DESC, p.id DESC LIMIT 1000`, values).then(result => result.rows);

app.get("/api/purchases", isManager, asyncRoute(async (_req, res) => {
  res.json(await purchaseList("", []));
}));

// Goods bought for the shop: adds them to stock and remembers what they cost.
app.post("/api/purchases", isManager, asyncRoute(async (req, res) => {
  const { supplier = "", paymentMethod = "Cash", notes = "", purchasedOn = "", items = [], clientRequestId = "" } = req.body || {};
  if (!Array.isArray(items) || !items.length || items.length > 200) throw badRequest("Add at least one product to the purchase.");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(purchasedOn) && !Number.isNaN(Date.parse(purchasedOn)) ? purchasedOn : "";
  if (!day || day > nairobiDay(new Date())) throw badRequest("Choose the day you bought the goods. It can't be in the future.");
  const lines = items.map(item => {
    const productId = Number(item?.productId);
    const quantity = Number(item?.quantity);
    if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) throw badRequest("Each item needs a product and a whole quantity.");
    return { productId, quantity, unitCost: moneyInput(item.unitCost, "The buying price") };
  }).sort((a, b) => a.productId - b.productId);
  if (new Set(lines.map(line => line.productId)).size !== lines.length) throw badRequest("The same product is in the list twice.");
  const requestId = String(clientRequestId || "").trim().slice(0, 100) || null;
  if (requestId) {
    const saved = (await purchaseList("WHERE p.client_request_id=$1", [requestId]))[0];
    if (saved) return res.json(saved);
  }
  const client = await pool.connect();
  let id;
  try {
    await client.query("BEGIN");
    const total = lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
    const purchase = await client.query(
      "INSERT INTO purchases (supplier, payment_method, notes, total, purchased_on, client_request_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      [String(supplier).trim().slice(0, 160), String(paymentMethod).trim().slice(0, 40) || "Cash", String(notes).trim().slice(0, 1000), total, day, requestId]
    );
    id = purchase.rows[0].id;
    for (const line of lines) {
      const product = (await client.query("UPDATE products SET stock=stock+$1, cost_price=$2, updated_at=NOW() WHERE id=$3 RETURNING name", [line.quantity, line.unitCost, line.productId])).rows[0];
      if (!product) throw badRequest("One of the products no longer exists. Refresh the page and try again.");
      await client.query("INSERT INTO purchase_items (purchase_id, product_id, product_name, quantity, unit_cost, line_total) VALUES ($1,$2,$3,$4,$5,$6)", [id, line.productId, product.name, line.quantity, line.unitCost, line.quantity * line.unitCost]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code !== "23505" || !requestId) throw error;
    id = (await pool.query("SELECT id FROM purchases WHERE client_request_id=$1", [requestId])).rows[0]?.id;
  } finally {
    client.release();
  }
  const saved = (await purchaseList("WHERE p.id=$1", [id]))[0];
  notify({ kind: "purchase", title: `Goods bought: ${moneyText(saved.total)}`, body: `${saved.supplier || "Supplier not named"} · by ${nameOf(req.admin)}`, view: "purchases", managersOnly: true, actor: req.admin });
  res.status(201).json(saved);
}));

// For a purchase saved by mistake: takes the goods out of stock again.
app.delete("/api/purchases/:id", isManager, asyncRoute(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const id = Number(req.params.id) || 0;
    const found = await client.query("SELECT id, total, supplier FROM purchases WHERE id=$1 FOR UPDATE", [id]);
    if (!found.rows[0]) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Purchase not found." }); }
    await client.query("UPDATE products p SET stock=GREATEST(p.stock - i.quantity, 0), updated_at=NOW() FROM purchase_items i WHERE i.purchase_id=$1 AND i.product_id=p.id", [id]);
    await client.query("DELETE FROM purchases WHERE id=$1", [id]);
    await client.query("COMMIT");
    notify({ kind: "purchase", title: `Purchase undone: ${moneyText(found.rows[0].total)}`, body: `${found.rows[0].supplier || "Supplier not named"} · by ${nameOf(req.admin)}`, view: "purchases", managersOnly: true, actor: req.admin });
    res.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}));

// ---------- Reports ----------
const nairobiDay = value => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
const DAY_MS = 24 * 60 * 60 * 1000;

// Everything sold between two days (both included): in-shop sales, and online
// orders on the day they were completed.
async function buildSalesReport(from, to) {
  const range = [new Date(`${from}T00:00:00+03:00`).toISOString(), new Date(Date.parse(`${to}T00:00:00+03:00`) + DAY_MS).toISOString()];
  const [shop, online] = await Promise.all([
    pool.query(`SELECT s.id, s.customer_name, s.payment_method, s.total, s.created_at AS at,
        json_agg(json_build_object('id', i.product_id, 'name', i.product_name, 'quantity', i.quantity, 'price', i.unit_price, 'cost', i.unit_cost) ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL) AS items
      FROM offline_sales s LEFT JOIN offline_sale_items i ON i.sale_id=s.id WHERE s.created_at >= $1 AND s.created_at < $2 GROUP BY s.id`, range),
    pool.query(`SELECT id, order_number, customer_name, payment_method, total, COALESCE(completed_at, created_at) AS at, item_costs, delivery_fee,
        (SELECT jsonb_agg(jsonb_build_object('id', item->'id', 'name', item->'name', 'quantity', item->'quantity', 'price', item->'price'))
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(products)='array' THEN products ELSE '[]'::jsonb END) item) AS items
      FROM orders WHERE status='Completed' AND COALESCE(completed_at, created_at) >= $1 AND COALESCE(completed_at, created_at) < $2`, range)
  ]);
  const line = (item, cost) => {
    const quantity = Number(item.quantity) || 0;
    const price = Number(item.price) || 0;
    return { id: String(item.id ?? ""), name: item.name || "Product", quantity, price, total: quantity * price, cost: cost === null || cost === undefined ? null : Number(cost) };
  };
  const sales = [
    ...shop.rows.map(row => ({ channel: "In-shop", sourceType: "offline", sourceId: Number(row.id), reference: `Sale #${row.id}`, customer: row.customer_name || "Walk-in customer", payment: row.payment_method, total: Number(row.total), at: row.at, items: (row.items || []).map(item => line(item, item.cost)) })),
    ...online.rows.map(row => ({ channel: "Online", sourceType: "online", sourceId: Number(row.id), reference: `Order No.${String(row.order_number || row.id).padStart(3, "0")}`, customer: row.customer_name, payment: row.payment_method, total: Number(row.total), delivery: Number(row.delivery_fee) || 0, at: row.at, items: (row.items || []).map(item => line(item, row.item_costs?.[item.id])) }))
  ].map(sale => ({ ...sale, day: nairobiDay(sale.at) })).sort((a, b) => new Date(b.at) - new Date(a.at));

  const days = [];
  for (let time = Date.parse(`${from}T12:00:00+03:00`); time <= Date.parse(`${to}T12:00:00+03:00`); time += DAY_MS) days.push({ day: nairobiDay(time), total: 0, count: 0 });
  const byDay = new Map(days.map(entry => [entry.day, entry]));
  const payments = {};
  const products = new Map();
  const totals = { sales: 0, delivery: 0, count: sales.length, inShop: 0, online: 0, items: 0, costKnownSales: 0, cost: 0 };
  for (const sale of sales) {
    totals.sales += sale.total;
    totals.delivery += sale.delivery || 0;
    totals[sale.channel === "Online" ? "online" : "inShop"] += sale.total;
    payments[sale.payment] = (payments[sale.payment] || 0) + sale.total;
    const day = byDay.get(sale.day);
    if (day) { day.total += sale.total; day.count++; }
    for (const item of sale.items) {
      totals.items += item.quantity;
      const key = item.id || item.name;
      const product = products.get(key) || { id: item.id, name: item.name, quantity: 0, total: 0, costKnownSales: 0, cost: 0 };
      product.quantity += item.quantity;
      product.total += item.total;
      if (item.cost !== null) {
        product.costKnownSales += item.total; product.cost += item.cost * item.quantity;
        totals.costKnownSales += item.total; totals.cost += item.cost * item.quantity;
      }
      products.set(key, product);
    }
  }
  return {
    from, to,
    // Profit counts only goods whose buying price is known; the rest is reported as such.
    totals: { ...totals, profit: totals.costKnownSales - totals.cost, costUnknownSales: Math.max(0, totals.sales - totals.delivery - totals.costKnownSales) },
    days, payments, sales,
    products: [...products.values()].sort((a, b) => b.total - a.total)
  };
}

notificationRoutes({ app, asyncRoute, isAdmin });
setupDailySummary({ notify, app, pool, asyncRoute, isAdmin, isOwner, nairobiDay, buildSalesReport, getCatalog, siteAddress });

app.get("/api/admin/report", isManager, asyncRoute(async (req, res) => {
  const { from = "", to = "" } = req.query;
  const valid = day => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day));
  if (!valid(from) || !valid(to) || from > to) throw badRequest("Choose a first and a last day for the report.");
  if (Date.parse(to) - Date.parse(from) > 366 * DAY_MS) throw badRequest("Choose a year or less.");
  const [report, purchases, store] = await Promise.all([
    buildSalesReport(from, to),
    purchaseList("WHERE p.purchased_on >= $1 AND p.purchased_on <= $2", [from, to]),
    pool.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1")
  ]);
  res.set("Cache-Control", "no-store").json({ ...report, purchases, purchasesTotal: purchases.reduce((sum, purchase) => sum + purchase.total, 0), store: store.rows[0] || {} });
}));

app.get("/api/store-profile", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1");
  res.json(rows[0] || { name: "Ray's Enterprise", address: "", phone: "", email: "" });
}));

app.put("/api/store-profile", isManager, asyncRoute(async (req, res) => {
  const profile = req.body || {};
  const name = String(profile.name || "").trim().slice(0, 160);
  if (!name) return res.status(400).json({ error: "Enter the store name." });
  const { rows } = await pool.query(`
    INSERT INTO store_profile (id, store_name, store_address, store_phone, store_email, updated_at)
    VALUES (1, $1, $2, $3, $4, NOW())
    ON CONFLICT (id) DO UPDATE SET store_name=EXCLUDED.store_name, store_address=EXCLUDED.store_address,
      store_phone=EXCLUDED.store_phone, store_email=EXCLUDED.store_email, updated_at=NOW()
    RETURNING store_name AS name, store_address AS address, store_phone AS phone, store_email AS email
  `, [name, String(profile.address || "").trim().slice(0, 500), String(profile.phone || "").trim().slice(0, 80), String(profile.email || "").trim().slice(0, 200)]);
  res.json(rows[0]);
}));

app.get("/api/quotations", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT * FROM quotations ORDER BY created_at DESC LIMIT 250");
  res.json(rows.map(row => ({ ...row, quotation_number: `Q-${String(row.id).padStart(6, "0")}`, total: Number(row.total) })));
}));

app.post("/api/quotations", isAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const customerName = String(body.customerName || "").trim().slice(0, 200);
  const serviceProvider = String(body.serviceProvider || "").trim().slice(0, 200);
  if (!customerName) return res.status(400).json({ error: "Enter the customer's name." });
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) return res.status(400).json({ error: "Add between 1 and 100 quotation items." });
  const productIds = [...new Set(body.items.map(item => Number(item.productId)))];
  if (productIds.some(id => !Number.isSafeInteger(id) || id < 1)) return res.status(400).json({ error: "Choose a valid product for every item." });
  const productRows = await pool.query("SELECT id, name, price, sale_price FROM products WHERE id = ANY($1::bigint[])", [productIds]);
  const productsById = new Map(productRows.rows.map(product => [String(product.id), product]));
  const items = [];
  for (const item of body.items) {
    const id = Number(item.productId);
    const quantity = Math.floor(Number(item.quantity));
    const product = productsById.get(String(id));
    if (!product) return res.status(400).json({ error: "One of the selected products is no longer available." });
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) return res.status(400).json({ error: `Enter a valid quantity for ${product.name}.` });
    const unitPrice = Number(item.unitPrice ?? sellingPrice(product));
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 100000000) return res.status(400).json({ error: `Enter a valid price for ${product.name}.` });
    items.push({ productId: id, productName: product.name, quantity, unitPrice: Math.round(unitPrice * 100) / 100, lineTotal: Math.round(quantity * unitPrice * 100) / 100 });
  }
  const total = Math.round(items.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100;
  const storeResult = await pool.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1");
  const storeProfile = storeResult.rows[0] || { name: "Ray's Enterprise", address: "", phone: "", email: "" };
  const { rows } = await pool.query(`
    INSERT INTO quotations (customer_name, customer_phone, customer_email, service_provider, notes, items, store_profile, total)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
  `, [customerName, String(body.customerPhone || "").trim().slice(0, 80), String(body.customerEmail || "").trim().slice(0, 200), serviceProvider, String(body.notes || "").trim().slice(0, 2000), JSON.stringify(items), JSON.stringify(storeProfile), total]);
  const quote = rows[0];
  notify({ kind: "quotation", title: `Quotation for ${customerName}`, body: `${moneyText(total)} · by ${serviceProvider || nameOf(req.admin)}`, view: "quotations", target: quote.id, actor: req.admin });
  res.status(201).json({ ...quote, quotation_number: `Q-${String(quote.id).padStart(6, "0")}`, total: Number(quote.total) });
}));

app.post("/api/orders/track", asyncRoute(async (req, res) => {
  const { orderId, customerPhone } = req.body || {};
  if (!orderId || !customerPhone) {
    return res.status(400).json({ error: "Order number and phone number are required." });
  }
  const { rows } = await pool.query(
    `SELECT ${ORDER_FIELDS} FROM orders WHERE id=$1 AND customer_phone=$2`,
    [orderId, String(customerPhone).trim()]
  );
  if (!rows[0]) return res.status(404).json({ error: "Order not found." });
  res.json(serializeOrder(rows[0]));
}));
const getCustomerEmailFromSession = async req => {
  const authorization = String(req.headers.authorization || "");
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!token || !supabaseUrl || !anonKey) return null;
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return null;
  const user = await response.json();
  return String(user.email || "").trim().toLowerCase() || null;
};

app.post("/api/orders/mine", asyncRoute(async (req, res) => {
  const email = await getCustomerEmailFromSession(req);
  if (!email) return res.status(401).json({ error: "Please sign in to view your orders." });
  const { rows } = await pool.query(`SELECT ${ORDER_FIELDS} FROM orders WHERE LOWER(customer_email)=$1 ORDER BY created_at DESC`, [email]);
  res.json(rows.map(serializeOrder));
}));
app.get("/api/orders", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${ORDER_FIELDS} FROM orders ORDER BY created_at DESC`);
  res.json(rows.map(serializeOrder));
}));

app.get("/api/admin/sales-report", isManager, asyncRoute(async (req, res) => {
  const now = new Date();
  const localMonthParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit" }).formatToParts(now);
  const currentMonth = `${localMonthParts.find(part => part.type === "year")?.value}-${localMonthParts.find(part => part.type === "month")?.value}`;
  const month = String(req.query.month || currentMonth);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: "Choose a valid report month." });
  const [year, monthNumber] = month.split("-").map(Number);
  const monthStart = new Date(`${month}-01T00:00:00+03:00`);
  const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const monthEnd = new Date(`${nextMonth}-01T00:00:00+03:00`);
  const reportEnd = new Date(Math.min(monthEnd.getTime(), now.getTime()));
  const settingsResult = await pool.query("SELECT reporting_start_at FROM admin_sales_reporting_settings WHERE id=1");
  const reportingStartAt = settingsResult.rows[0]?.reporting_start_at || now.toISOString();
  const startTime = Math.max(monthStart.getTime(), new Date(reportingStartAt).getTime());
  const reportStart = new Date(Math.min(startTime, reportEnd.getTime()));
  const range = [reportStart.toISOString(), reportEnd.toISOString()];
  const [statuses, online, offline, transactions, storeResult] = await Promise.all([
    pool.query("SELECT status, COUNT(*)::int AS count FROM orders WHERE created_at >= $1 AND created_at < $2 GROUP BY status", range),
    pool.query("SELECT COUNT(*)::int AS count, COALESCE(SUM(total),0)::numeric AS total FROM orders WHERE COALESCE(completed_at,created_at) >= $1 AND COALESCE(completed_at,created_at) < $2 AND status='Completed'", range),
    pool.query("SELECT COUNT(*)::int AS count, COALESCE(SUM(total),0)::numeric AS total FROM offline_sales WHERE created_at >= $1 AND created_at < $2", range),
    pool.query(`
      SELECT 'Offline sale' AS channel, ('Sale #' || s.id::text) AS reference, COALESCE(s.customer_name, 'Walk-in customer') AS customer_name,
        'Recorded' AS status, s.total::numeric AS total, s.created_at
      FROM offline_sales s WHERE s.created_at >= $1 AND s.created_at < $2
      UNION ALL
      SELECT 'Online order' AS channel, COALESCE('Order No.' || LPAD(o.order_number::text, 3, '0'), 'Order #' || o.id::text) AS reference, o.customer_name,
        o.status, o.total::numeric AS total, COALESCE(o.completed_at,o.created_at) AS created_at
      FROM orders o WHERE COALESCE(o.completed_at,o.created_at) >= $1 AND COALESCE(o.completed_at,o.created_at) < $2 AND o.status='Completed'
      ORDER BY created_at ASC
    `, range),
    pool.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1")
  ]);
  const orderCounts = { Pending: 0, Processing: 0, Completed: 0 };
  statuses.rows.forEach(row => { if (Object.hasOwn(orderCounts, row.status)) orderCounts[row.status] = Number(row.count); });
  const onlineTotal = Number(online.rows[0]?.total || 0);
  const offlineTotal = Number(offline.rows[0]?.total || 0);
  res.json({
    month, timezone: "Africa/Nairobi", period_start: reportStart.toISOString(), period_end: reportEnd.toISOString(), reporting_start_at: reportingStartAt,
    order_count: statuses.rows.reduce((sum, row) => sum + Number(row.count || 0), 0), order_counts: orderCounts,
    other_order_count: statuses.rows.reduce((sum, row) => sum + (Object.hasOwn(orderCounts, row.status) ? 0 : Number(row.count || 0)), 0),
    completed_online_orders: Number(online.rows[0]?.count || 0), offline_sale_count: Number(offline.rows[0]?.count || 0),
    online_sales: onlineTotal, offline_sales: offlineTotal, total_sales: onlineTotal + offlineTotal,
    transactions: transactions.rows.map(row => ({ ...row, total: Number(row.total) })),
    store: storeResult.rows[0] || { name: "Ray's Enterprise", address: "", phone: "", email: "" }
  });
}));

// Prices, names, totals and payment status are decided here from the database.
// Anything the browser sends for them is ignored, so a customer cannot change
// the price of an item or mark their own order as paid.
const ORDER_PAYMENT_METHODS = new Set(["Pay on Delivery", "Pay on Order"]);
const cleanOrderText = (value, maxLength) => String(value ?? "").trim().slice(0, maxLength);
const orderItemImage = product => {
  const stored = [product.image, product.image_url, ...(Array.isArray(product.images) ? product.images : [])]
    .find(value => typeof value === "string" && value.trim());
  if (!stored) return "";
  return stored.startsWith("data:") ? `/api/products/${encodeURIComponent(product.id)}/images/0` : stored;
};

app.post("/api/orders", asyncRoute(async (req, res) => {
  const { customerName, customerEmail = "", customerPhone, customerLocation, customerNotes = "", products, paymentMethod, mpesaCode = "", clientRequestId, deliveryMethod = "delivery", deliveryArea = "", expectedTotal } = req.body || {};
  if (!Array.isArray(products) || !products.length) return res.status(400).json({ error: "An order requires at least one product." });
  if (products.length > 100) return res.status(400).json({ error: "An order can have at most 100 items." });
  const name = cleanOrderText(customerName, 120);
  const pickup = deliveryMethod === "pickup";
  const location = pickup ? "Collects from the shop" : cleanOrderText(customerLocation, 300);
  // Kenyan mobile numbers (07xx / 01xx, optionally +254), stored as 07xxxxxxxx.
  const phoneMatch = String(customerPhone || "").replace(/[\s().-]/g, "").match(/^(?:\+?254|0)?([17]\d{8})$/);
  const phone = phoneMatch ? "0" + phoneMatch[1] : "";
  if (!name || !location) return res.status(400).json({ error: "Please enter your name, phone number and delivery location." });
  if (!phone) return res.status(400).json({ error: "Please enter a valid Kenyan phone number, e.g. 0712 345 678." });
  const method = ORDER_PAYMENT_METHODS.has(paymentMethod) ? paymentMethod : "Pay on Delivery";
  // M-Pesa payments are confirmed by the owner in the admin panel.
  const paymentStatus = method === "Pay on Order" ? "Awaiting confirmation" : "Pay on Delivery";
  const paymentReference = method === "Pay on Order" ? String(mpesaCode || "").toUpperCase().replace(/\s+/g, "") : "";
  if (method === "Pay on Order" && !/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{10}$/.test(paymentReference)) {
    return res.status(400).json({ error: "Please enter the 10-character code from your M-Pesa SMS." });
  }
  // Delivery prices come from the settings, never from the browser.
  const { delivery_areas: areas, pickup_enabled: pickupEnabled } = (await pool.query("SELECT delivery_areas, pickup_enabled FROM shop_settings WHERE id=1")).rows[0];
  if (pickup && !pickupEnabled) return res.status(409).json({ error: "Collecting from the shop is not possible right now. Please choose delivery." });
  const areaName = cleanOrderText(deliveryArea, 60);
  const area = pickup ? null : areas.find(item => item.name.toLowerCase() === areaName.toLowerCase());
  if (!pickup && areaName && areas.length && !area && areaName !== "Another area") return res.status(409).json({ error: "The delivery areas have changed. Please choose your area again." });
  const deliveryFee = area ? Number(area.price) : 0;

  const requestedItems = [];
  for (const item of products) {
    const productId = Number(item?.id);
    const quantity = Number(item?.quantity);
    if (!Number.isSafeInteger(productId) || productId <= 0 || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      return res.status(400).json({ error: "One of the items in your cart is not valid. Please refresh the page and try again." });
    }
    requestedItems.push({ productId, quantity, color: cleanOrderText(item.color, 60) });
  }

  const requestId = cleanOrderText(clientRequestId, 100) || null;
  if (requestId) {
    const { rows } = await pool.query("SELECT * FROM orders WHERE client_request_id=$1", [requestId]);
    if (rows[0]) return res.json(serializeOrder(rows[0]));
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const orderItems = [];
    const itemCosts = {};
    const stockMoves = [];
    for (const item of requestedItems) {
      const { rows } = await client.query("SELECT id, name, price, sale_price, stock, cost_price, image, image_url, images FROM products WHERE id=$1 FOR UPDATE", [item.productId]);
      const product = rows[0];
      if (!product) throw Object.assign(new Error("One of the items in your cart is no longer available. Please refresh the page."), { status: 409 });
      if (!(Number(product.price) > 0)) {
        throw Object.assign(new Error(`"${product.name}" doesn't have a price yet. Please ask us on WhatsApp.`), { status: 409 });
      }
      if (Number(product.stock) < item.quantity) {
        throw Object.assign(new Error(`Sorry, we don't have that many of "${product.name}" any more. Your cart now has what we can give you.`), { status: 409 });
      }
      await client.query("UPDATE products SET stock = stock - $1, updated_at=NOW() WHERE id=$2", [item.quantity, product.id]);
      stockMoves.push({ id: Number(product.id), name: product.name, before: Number(product.stock), after: Number(product.stock) - item.quantity });
      if (product.cost_price !== null) itemCosts[product.id] = Number(product.cost_price);
      orderItems.push({ id: Number(product.id), name: product.name, image: orderItemImage(product), color: item.color, price: sellingPrice(product), quantity: item.quantity });
    }
    const total = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0) + deliveryFee;
    // Nobody is charged something else than the total they saw.
    if (expectedTotal !== undefined && Math.abs(Number(expectedTotal) - total) > 0.5) {
      throw Object.assign(new Error(`A price has just changed. Your total is now KSh ${total.toLocaleString("en-KE")}. Please check it and order again.`), { status: 409, code: "price_changed" });
    }

    const duplicate = await client.query(
      "SELECT * FROM orders WHERE customer_phone=$1 AND total=$2 AND products=$3::jsonb AND created_at > NOW() - INTERVAL '10 minutes' ORDER BY created_at DESC LIMIT 1",
      [phone, total, JSON.stringify(orderItems)]
    );
    if (duplicate.rows[0]) {
      await client.query("ROLLBACK");
      return res.json(serializeOrder(duplicate.rows[0]));
    }

    const { rows } = await client.query(
      "INSERT INTO orders (customer_name, customer_email, customer_phone, customer_location, customer_notes, products, total, payment_method, payment_status, payment_reference, client_request_id, item_costs, delivery_method, delivery_area, delivery_fee, order_number) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,nextval('customer_order_number_seq')) RETURNING *",
      [name, cleanOrderText(customerEmail, 200).toLowerCase() || null, phone, location, cleanOrderText(customerNotes, 1000), JSON.stringify(orderItems), total, method, paymentStatus, paymentReference || null, requestId, JSON.stringify(itemCosts), pickup ? "pickup" : "delivery", area ? area.name : pickup ? "" : areaName, deliveryFee]
    );
    await client.query("COMMIT");
    const placed = serializeOrder(rows[0]);
    const pieces = orderItems.reduce((sum, item) => sum + item.quantity, 0);
    notify({ kind: "order", title: `New order ${placed.orderNumber}: ${moneyText(total)}`, body: [name, `${pieces} ${pieces === 1 ? "item" : "items"}`, pickup ? "collects from the shop" : areaName || location, paymentReference && `check M-Pesa ${paymentReference}`].filter(Boolean).join(" · "), view: "orders", target: placed.id, loud: true });
    stockChanged(stockMoves);
    res.status(201).json(placed);
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505" && requestId) {
      const { rows } = await pool.query("SELECT * FROM orders WHERE client_request_id=$1", [requestId]);
      if (rows[0]) return res.json(serializeOrder(rows[0]));
    }
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  } finally {
    client.release();
  }
}));

// Put an order's items back in stock, at most once per order (stock_returned).
const returnOrderStock = async (client, orderId) => {
  const { rows } = await client.query("SELECT products, stock_returned FROM orders WHERE id=$1 FOR UPDATE", [orderId]);
  const order = rows[0];
  if (!order || order.stock_returned) return;
  for (const item of Array.isArray(order.products) ? order.products : []) {
    const quantity = Math.floor(Number(item.quantity));
    if (Number.isSafeInteger(Number(item.id)) && quantity > 0) {
      await client.query("UPDATE products SET stock = stock + $1, updated_at=NOW() WHERE id=$2", [quantity, Number(item.id)]);
    }
  }
  await client.query("UPDATE orders SET stock_returned=TRUE WHERE id=$1", [orderId]);
};

app.patch("/api/orders/:id", isAdmin, asyncRoute(async (req, res) => {
  const { status, paymentStatus, restock = false } = req.body;
  const client = await pool.connect();
  try {
  await client.query("BEGIN");
  if (restock === true && status === "Cancelled") await returnOrderStock(client, req.params.id);
  const before = (await client.query("SELECT status, payment_status FROM orders WHERE id=$1 FOR UPDATE", [req.params.id])).rows[0];
  const { rows } = await client.query(
    "UPDATE orders SET status=COALESCE($1,status), payment_status=COALESCE($2,payment_status), completed_at=CASE WHEN $1 = 'Completed' THEN COALESCE(completed_at, NOW()) WHEN $1 IS NOT NULL AND $1 <> 'Completed' THEN NULL ELSE completed_at END WHERE id=$3 RETURNING *",
        [status, paymentStatus, req.params.id]
  );
  if (!rows[0]) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Order not found." }); }
  if (status === "Completed") await makeReceipt(client, "online", rows[0].id);
  await client.query("COMMIT");
  const order = serializeOrder(rows[0]);
  const by = `${order.customerName} · ${moneyText(order.total)} · by ${nameOf(req.admin)}`;
  if (status && before.status !== order.status) notify({ kind: order.status === "Cancelled" ? "cancelled" : "order-step", title: `Order ${order.orderNumber} ${{ Pending: "is marked new again", Processing: "is being prepared", Completed: "is completed", Cancelled: "was cancelled" }[order.status] || "changed"}`, body: by, view: "orders", target: order.id, actor: req.admin });
  if (paymentStatus && before.payment_status !== order.paymentStatus && order.paymentStatus === "Paid") notify({ kind: "paid", title: `Order ${order.orderNumber} is paid`, body: by, view: "orders", target: order.id, actor: req.admin });
  res.json(order);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}));
app.delete("/api/orders/:id", isManager, asyncRoute(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (String(req.query.restock || "") === "1") await returnOrderStock(client, req.params.id);
    const result = await client.query("DELETE FROM orders WHERE id=$1 RETURNING id, order_number, customer_name, total", [req.params.id]);
    if (!result.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Order not found." }); }
    await client.query("COMMIT");
    const gone = result.rows[0];
    notify({ kind: "cancelled", title: `Order No.${String(gone.order_number || gone.id).padStart(3, "0")} was deleted`, body: `${gone.customer_name} · ${moneyText(gone.total)} · by ${nameOf(req.admin)}`, view: "orders", managersOnly: true, actor: req.admin });
    res.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}));

const withReceiptNumber = row => ({ ...row, receipt_number: `R-${String(row.id).padStart(6, "0")}` });
const RECEIPT_FIELDS = "id, source_type, source_id, service_provider, snapshot, created_at";

// Every in-shop sale and every completed online order has one receipt. It is made
// together with the sale; asking again gives back the same one.
async function makeReceipt(db, sourceType, sourceId, servedBy = "") {
  const find = async () => (await db.query(`SELECT ${RECEIPT_FIELDS} FROM receipts WHERE source_type=$1 AND source_id=$2`, [sourceType, sourceId])).rows[0];
  const existing = await find();
  if (existing) return withReceiptNumber(existing);
  const line = (name, quantity, price) => ({ productName: name || "Product", quantity: Number(quantity) || 0, unitPrice: Number(price) || 0, lineTotal: (Number(quantity) || 0) * (Number(price) || 0) });
  let sale;
  if (sourceType === "offline") {
    const row = (await db.query("SELECT * FROM offline_sales WHERE id=$1", [sourceId])).rows[0];
    if (!row) return null;
    const items = (await db.query("SELECT product_name, quantity, unit_price FROM offline_sale_items WHERE sale_id=$1 ORDER BY id", [sourceId])).rows;
    sale = { reference: `Sale #${row.id}`, customerName: row.customer_name || "", customerPhone: row.customer_phone || "", paymentMethod: row.payment_method, paymentStatus: "Paid", total: Number(row.total), items: items.map(item => line(item.product_name, item.quantity, item.unit_price)), createdAt: row.created_at };
  } else {
    const order = (await db.query(`SELECT ${ORDER_FIELDS} FROM orders WHERE id=$1 AND status='Completed'`, [sourceId])).rows[0];
    if (!order) return null;
    sale = { reference: `Order No.${String(order.order_number || order.id).padStart(3, "0")}`, customerName: order.customer_name || "", customerPhone: order.customer_phone || "", customerEmail: order.customer_email || "", paymentMethod: order.payment_method, paymentStatus: order.payment_status, total: Number(order.total), items: [...(Array.isArray(order.products) ? order.products : []).map(item => line(item.name || item.productName, item.quantity, item.price ?? item.unitPrice)), ...(Number(order.delivery_fee) > 0 ? [line(`Delivery to ${order.delivery_area}`, 1, order.delivery_fee)] : [])], createdAt: order.completed_at || order.created_at };
  }
  const store = (await db.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1")).rows[0] || { name: "Ray's Enterprise", address: "", phone: "", email: "" };
  const served = String(servedBy || "").trim().slice(0, 200);
  const inserted = await db.query(`INSERT INTO receipts (source_type, source_id, service_provider, snapshot) VALUES ($1,$2,$3,$4)
    ON CONFLICT (source_type, source_id) DO NOTHING RETURNING ${RECEIPT_FIELDS}`, [sourceType, sourceId, served, JSON.stringify({ store, sale, serviceProvider: served, issuedAt: new Date().toISOString() })]);
  return withReceiptNumber(inserted.rows[0] || await find());
}

// Online orders can be paid or cancelled after the receipt was made, so their
// present state is sent along.
app.get("/api/receipts", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`SELECT r.id, r.source_type, r.source_id, r.service_provider, r.snapshot, r.created_at,
      o.status AS order_status, o.payment_status AS order_payment_status
    FROM receipts r LEFT JOIN orders o ON r.source_type='online' AND o.id=r.source_id ORDER BY r.created_at DESC, r.id DESC LIMIT 1000`);
  res.json(rows.map(withReceiptNumber));
}));

// For sales from before receipts were made automatically.
app.post("/api/receipts", isAdmin, asyncRoute(async (req, res) => {
  const sourceType = String(req.body?.sourceType || "");
  const sourceId = Number(req.body?.sourceId);
  if (!["offline", "online"].includes(sourceType) || !Number.isSafeInteger(sourceId) || sourceId < 1) return res.status(400).json({ error: "Choose a sale or a completed order." });
  const receipt = await makeReceipt(pool, sourceType, sourceId, req.body?.serviceProvider);
  if (!receipt) return res.status(404).json({ error: sourceType === "online" ? "Only completed orders have a receipt." : "That sale could not be found." });
  res.json(receipt);
}));

app.get("/api/reviews", asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT * FROM reviews ORDER BY created_at DESC");
  res.json(rows.map(serializeReview));
}));

app.post("/api/reviews", asyncRoute(async (req, res) => {
  const { customerName, productName = null, rating, comment, clientRequestId } = req.body;
  const requestId = String(clientRequestId || "").trim() || null;
  if (requestId) {
    const { rows } = await pool.query("SELECT * FROM reviews WHERE client_request_id=$1", [requestId]);
    if (rows[0]) return res.json(serializeReview(rows[0]));
  }
  const duplicate = await pool.query(
    "SELECT * FROM reviews WHERE customer_name=$1 AND COALESCE(product_name, '')=COALESCE($2, '') AND rating=$3 AND comment=$4 AND created_at > NOW() - INTERVAL '10 minutes' ORDER BY created_at DESC LIMIT 1",
    [customerName, productName, rating, comment]
  );
  if (duplicate.rows[0]) return res.json(serializeReview(duplicate.rows[0]));
  let rows;
  try {
    ({ rows } = await pool.query("INSERT INTO reviews (customer_name, product_name, rating, comment, client_request_id) VALUES ($1,$2,$3,$4,$5) RETURNING *", [customerName, productName, rating, comment, requestId]));
  } catch (error) {
    if (error.code === "23505" && requestId) {
      const existing = await pool.query("SELECT * FROM reviews WHERE client_request_id=$1", [requestId]);
      if (existing.rows[0]) return res.json(serializeReview(existing.rows[0]));
    }
    throw error;
  }
  const stars = Math.min(5, Math.max(0, Math.round(Number(rating) || 0)));
  notify({ kind: "review", title: `New review: ${stars} ${stars === 1 ? "star" : "stars"}`, body: `${String(customerName || "A customer").slice(0, 60)}: ${String(comment || "").slice(0, 140)}`, view: "feedback", target: rows[0].id, loud: true });
  res.status(201).json(serializeReview(rows[0]));
}));

app.delete("/api/reviews/:id", isManager, asyncRoute(async (req, res) => {
  const result = await pool.query("DELETE FROM reviews WHERE id=$1", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Feedback not found." });
  res.status(204).end();
}));
app.get("/api/contact-messages", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT * FROM contact_messages ORDER BY created_at DESC");
  res.json(rows);
}));

app.post("/api/contact-messages", asyncRoute(async (req, res) => {
  const { customerName, customerPhone = "", message } = req.body || {};
  const name = String(customerName || "").trim().slice(0, 120);
  const text = String(message || "").trim().slice(0, 2000);
  if (!name || !text) return res.status(400).json({ error: "Please enter your name and message." });
  const { rows } = await pool.query(
    "INSERT INTO contact_messages (customer_name, customer_phone, message) VALUES ($1,$2,$3) RETURNING *",
    [name, String(customerPhone || "").trim().slice(0, 30) || null, text]
  );
  notify({ kind: "message", title: `Message from ${name}`, body: text.slice(0, 160), view: "messages", target: rows[0].id, loud: true });
  res.status(201).json(rows[0]);
}));

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error?.type === "entity.too.large" || error?.status === 413) {
    return res.status(413).json({
      error: "The request is too large. Choose smaller product images and try again."
    });
  }
  const status = Number(error?.status);
  const responseStatus = status >= 400 && status < 600 ? status : 500;
  const message = error?.expose ? error.message : "The server could not complete that request.";
  res.status(responseStatus).json({ error: message });
});

await ensureProductSchema();
await ensureSharedDataSchema();
await ensureAccountSchema(pool);
await ensureSettingsSchema(pool);
await ensureNotificationSchema(pool);
app.listen(port, () => {
  console.log(`Ray's Enterprise API listening on port ${port}`);
  getCatalog().catch(error => console.error("Could not prepare the product list:", error.message));
});










