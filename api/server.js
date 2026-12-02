import "dotenv/config";
import { AwsClient } from "aws4fetch";
import cors from "cors";
import crypto from "crypto";
import express from "express";
import pg from "pg";
import sharp from "sharp";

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
  payment_method, payment_status, payment_reference, status, created_at, completed_at, ${lightOrderProducts}`;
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
const encodeTokenPart = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const signToken = value => crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET || "").update(value).digest("base64url");
const safeEqual = (left, right) => {
  const leftBuffer = Buffer.from(left || "");
  const rightBuffer = Buffer.from(right || "");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
};
const createAdminToken = () => {
  const header = encodeTokenPart({ alg: "HS256", typ: "JWT" });
  const payload = encodeTokenPart({ role: "admin", exp: Math.floor(Date.now() / 1000) + 60 * 60 * 8 });
  const unsignedToken = `${header}.${payload}`;
  return `${unsignedToken}.${signToken(unsignedToken)}`;
};
const hasValidAdminToken = token => {
  if (!process.env.ADMIN_SESSION_SECRET || !token) return false;
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature || !safeEqual(signature, signToken(`${header}.${payload}`))) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return claims.role === "admin" && Number(claims.exp) > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
};
const isAdmin = (req, res, next) => {
  const authHeader = req.get("authorization");
  const token = String(authHeader || req.get("x-admin-token") || "").replace(/^Bearer\s+/i, "");
  const xAdminKey = req.get("x-admin-key");
  const legacyApiKeyIsValid = process.env.ADMIN_API_KEY && safeEqual(String(xAdminKey || ""), process.env.ADMIN_API_KEY);

  if (process.env.DEBUG_ADMIN_LOGIN === "true") {
    try {
      console.debug("isAdmin check:", {
        authHeaderPresent: !!authHeader,
        authHeaderLength: authHeader ? authHeader.length : 0,
        tokenLength: token ? token.length : 0,
        xAdminKeyPresent: !!xAdminKey,
        xAdminKeyLength: xAdminKey ? String(xAdminKey).length : 0,
        expectedApiKeyPresent: !!process.env.ADMIN_API_KEY,
        legacyApiKeyIsValid
      });
    } catch (e) {
      /* ignore logging errors */
    }
  }

  if (!hasValidAdminToken(token) && !legacyApiKeyIsValid) {
    return res.status(401).json({ error: "Admin authorization is required." });
  }

  next();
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

app.post("/api/admin/login", (req, res) => {
  const waitMinutes = loginBlockedFor(req);
  if (waitMinutes) {
    return res.status(429).json({ error: `Too many wrong sign-in attempts. Please wait ${waitMinutes} minute${waitMinutes === 1 ? "" : "s"} and try again.` });
  }
  const { username, password } = req.body || {};
  const suppliedUsername = String(username || "").trim();
  // Treat passwords as exact strings; whitespace may be intentional.
  const suppliedPassword = String(password || "");

  if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET) {
    return res.status(503).json({ error: "Admin sign-in is not configured yet." });
  }

  const expectedUsername = String(process.env.ADMIN_USERNAME);
  const expectedPassword = String(process.env.ADMIN_PASSWORD);

  const usernameMatches = safeEqual(suppliedUsername, expectedUsername);
  const passwordMatches = safeEqual(suppliedPassword, expectedPassword);

  if (!usernameMatches || !passwordMatches) {
    if (process.env.DEBUG_ADMIN_LOGIN === "true") {
      console.warn("Admin login failed:", {
        suppliedUsernameLength: suppliedUsername.length,
        suppliedPasswordLength: suppliedPassword.length,
        expectedUsernameLength: expectedUsername.length,
        expectedPasswordLength: expectedPassword.length,
        usernameMatches,
        passwordMatches
      });
    }
    recordLoginFailure(req);
    return res.status(401).json({ error: "Incorrect username or password." });
  }

  loginFailures.delete(loginClientKey(req));
  res.json({ token: createAdminToken(), expiresIn: 60 * 60 * 8 });
});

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
    SELECT id, name, price, stock, category, colors, featured, sale_price, created_at, updated_at,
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


app.post("/api/products", isAdmin, asyncRoute(async (req, res) => {
  const { name, price, stock, category, colors = [], image, images = [], featured = false, salePrice = null } = req.body;
  const imageSources = normalizeProductImages(images, image);
  const productImages = [];
  for (const source of imageSources) productImages.push(await uploadProductImage(source));
  const primarySource = image || imageSources[0] || "";
  const primaryIndex = imageSources.indexOf(primarySource);
  const storedPrimaryImage = primaryIndex >= 0 ? productImages[primaryIndex] : productImages[0] || "";
  const { rows } = await pool.query(
    "INSERT INTO products (name, price, stock, category, colors, image, images, featured, sale_price) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
    [name, price, stock, category, JSON.stringify(colors), storedPrimaryImage, JSON.stringify(productImages), featured, salePrice]
  );
  res.status(201).json(publicProduct(rows[0]));
}));

app.put("/api/products/:id", isAdmin, asyncRoute(async (req, res) => {
  const { name, price, stock, category, colors = [], image, images, featured = false, salePrice = null, clearImages = false } = req.body;
  const { rows: current } = await pool.query("SELECT * FROM products WHERE id=$1", [req.params.id]);
  if (!current[0]) return res.status(404).json({ error: "Product not found." });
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
    "UPDATE products SET name=$1, price=$2, stock=$3, category=$4, colors=$5, image=$6, image_url=NULL, images=$7, featured=$8, sale_price=$9, updated_at=NOW() WHERE id=$10 RETURNING *",
    [name, price, stock, category, JSON.stringify(colors), primaryImage, JSON.stringify(productImages), featured, salePrice, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: "Product not found." });
  res.json(publicProduct(rows[0]));
}));

app.post("/api/admin/migrate-images", isAdmin, asyncRoute(async (req, res) => {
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
app.delete("/api/products/:id", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query("DELETE FROM products WHERE id=$1", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Product not found." });
  res.status(204).end();
}));

// Customers can refresh only an order that matches the phone number used when
// it was placed. This keeps order status available without exposing all orders.
app.get("/api/offline-sales", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`SELECT s.*, COALESCE(json_agg(i ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL), '[]') AS items FROM offline_sales s LEFT JOIN offline_sale_items i ON i.sale_id=s.id GROUP BY s.id ORDER BY s.created_at DESC`);
  res.json(rows);
}));

app.post("/api/offline-sales", isAdmin, asyncRoute(async (req, res) => {
  const { customerName = "", customerPhone = "", notes = "", paymentMethod = "Cash", items = [] } = req.body || {};
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: "Add at least one product to the sale." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const normalized = [];
    for (const item of items) {
      const productId = Number(item.productId || item.id);
      const quantity = Math.floor(Number(item.quantity));
      if (!Number.isInteger(productId) || quantity < 1) throw new Error("Each sale item needs a valid product and quantity.");
      const result = await client.query("SELECT id, name, price, stock FROM products WHERE id=$1 FOR UPDATE", [productId]);
      if (!result.rows[0]) throw new Error(`Product ${productId} was not found.`);
      const product = result.rows[0];
      const shortage = Math.max(quantity - Number(product.stock || 0), 0);
      const decrement = Math.min(quantity, Number(product.stock || 0));
      if (decrement) await client.query("UPDATE products SET stock=stock-$1, updated_at=NOW() WHERE id=$2", [decrement, productId]);
      const unitPrice = Number(item.unitPrice ?? product.price) || 0;
      normalized.push({ productId, productName: product.name, quantity, unitPrice, shortage, lineTotal: quantity * unitPrice });
    }
    const total = normalized.reduce((sum, item) => sum + item.lineTotal, 0);
    const sale = await client.query("INSERT INTO offline_sales (customer_name, customer_phone, notes, total, payment_method) VALUES ($1,$2,$3,$4,$5) RETURNING *", [String(customerName).trim(), String(customerPhone).trim(), String(notes).trim(), total, String(paymentMethod).trim() || "Cash"]);
    for (const item of normalized) await client.query("INSERT INTO offline_sale_items (sale_id, product_id, product_name, quantity, unit_price, shortage, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7)", [sale.rows[0].id, item.productId, item.productName, item.quantity, item.unitPrice, item.shortage, item.lineTotal]);
    await client.query("COMMIT");
    res.status(201).json({ ...sale.rows[0], items: normalized });
  } catch (error) { await client.query("ROLLBACK"); res.status(409).json({ error: error.message }); }
  finally { client.release(); }
}));
app.get("/api/store-profile", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1");
  res.json(rows[0] || { name: "Ray's Enterprise", address: "", phone: "", email: "" });
}));

app.put("/api/store-profile", isAdmin, asyncRoute(async (req, res) => {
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
  if (!serviceProvider) return res.status(400).json({ error: "Enter the service provider's name." });
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) return res.status(400).json({ error: "Add between 1 and 100 quotation items." });
  const productIds = [...new Set(body.items.map(item => Number(item.productId)))];
  if (productIds.some(id => !Number.isSafeInteger(id) || id < 1)) return res.status(400).json({ error: "Choose a valid product for every item." });
  const productRows = await pool.query("SELECT id, name, price FROM products WHERE id = ANY($1::bigint[])", [productIds]);
  const productsById = new Map(productRows.rows.map(product => [String(product.id), product]));
  const items = [];
  for (const item of body.items) {
    const id = Number(item.productId);
    const quantity = Math.floor(Number(item.quantity));
    const product = productsById.get(String(id));
    if (!product) return res.status(400).json({ error: "One of the selected products is no longer available." });
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) return res.status(400).json({ error: `Enter a valid quantity for ${product.name}.` });
    const unitPrice = Number(item.unitPrice ?? product.price);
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

app.get("/api/admin/sales-report", isAdmin, asyncRoute(async (req, res) => {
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
  const { customerName, customerEmail = "", customerPhone, customerLocation, customerNotes = "", products, paymentMethod, mpesaCode = "", clientRequestId } = req.body || {};
  if (!Array.isArray(products) || !products.length) return res.status(400).json({ error: "An order requires at least one product." });
  if (products.length > 100) return res.status(400).json({ error: "An order can have at most 100 items." });
  const name = cleanOrderText(customerName, 120);
  const location = cleanOrderText(customerLocation, 300);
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
    for (const item of requestedItems) {
      const { rows } = await client.query("SELECT id, name, price, stock, image, image_url, images FROM products WHERE id=$1 FOR UPDATE", [item.productId]);
      const product = rows[0];
      if (!product) throw Object.assign(new Error("One of the items in your cart is no longer available. Please refresh the page."), { status: 409 });
      if (!(Number(product.price) > 0)) {
        throw Object.assign(new Error(`"${product.name}" doesn't have a price yet. Please ask us on WhatsApp.`), { status: 409 });
      }
      if (Number(product.stock) < item.quantity) {
        throw Object.assign(new Error(`Sorry, only ${Number(product.stock)} of "${product.name}" left in stock.`), { status: 409 });
      }
      await client.query("UPDATE products SET stock = stock - $1, updated_at=NOW() WHERE id=$2", [item.quantity, product.id]);
      orderItems.push({ id: Number(product.id), name: product.name, image: orderItemImage(product), color: item.color, price: Number(product.price), quantity: item.quantity });
    }
    const total = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

    const duplicate = await client.query(
      "SELECT * FROM orders WHERE customer_phone=$1 AND total=$2 AND products=$3::jsonb AND created_at > NOW() - INTERVAL '10 minutes' ORDER BY created_at DESC LIMIT 1",
      [phone, total, JSON.stringify(orderItems)]
    );
    if (duplicate.rows[0]) {
      await client.query("ROLLBACK");
      return res.json(serializeOrder(duplicate.rows[0]));
    }

    const { rows } = await client.query(
      "INSERT INTO orders (customer_name, customer_email, customer_phone, customer_location, customer_notes, products, total, payment_method, payment_status, payment_reference, client_request_id, order_number) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,nextval('customer_order_number_seq')) RETURNING *",
      [name, cleanOrderText(customerEmail, 200).toLowerCase() || null, phone, location, cleanOrderText(customerNotes, 1000), JSON.stringify(orderItems), total, method, paymentStatus, paymentReference || null, requestId]
    );
    await client.query("COMMIT");
    res.status(201).json(serializeOrder(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505" && requestId) {
      const { rows } = await pool.query("SELECT * FROM orders WHERE client_request_id=$1", [requestId]);
      if (rows[0]) return res.json(serializeOrder(rows[0]));
    }
    if (error.status) return res.status(error.status).json({ error: error.message });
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
  const { rows } = await client.query(
    "UPDATE orders SET status=COALESCE($1,status), payment_status=COALESCE($2,payment_status), completed_at=CASE WHEN $1 = 'Completed' THEN COALESCE(completed_at, NOW()) WHEN $1 IS NOT NULL AND $1 <> 'Completed' THEN NULL ELSE completed_at END WHERE id=$3 RETURNING *",
        [status, paymentStatus, req.params.id]
  );
  if (!rows[0]) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Order not found." }); }
  await client.query("COMMIT");
  res.json(serializeOrder(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}));
app.delete("/api/orders/:id", isAdmin, asyncRoute(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (String(req.query.restock || "") === "1") await returnOrderStock(client, req.params.id);
    const result = await client.query("DELETE FROM orders WHERE id=$1", [req.params.id]);
    if (!result.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Order not found." }); }
    await client.query("COMMIT");
    res.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}));

app.get("/api/receipts", isAdmin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT id, source_type, source_id, service_provider, snapshot, created_at FROM receipts ORDER BY created_at DESC LIMIT 250");
  res.json(rows.map(row => ({ ...row, receipt_number: `R-${String(row.id).padStart(6, "0")}` })));
}));

app.get("/api/receipts/sources", isAdmin, asyncRoute(async (_req, res) => {
  const [offline, online] = await Promise.all([
    pool.query(`SELECT s.id, s.customer_name, s.customer_phone, s.total, s.payment_method, s.created_at,
      COALESCE(json_agg(json_build_object('productName', i.product_name, 'quantity', i.quantity, 'unitPrice', i.unit_price, 'lineTotal', i.line_total) ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
      FROM offline_sales s LEFT JOIN offline_sale_items i ON i.sale_id=s.id GROUP BY s.id ORDER BY s.created_at DESC LIMIT 250`),
    pool.query(`SELECT ${ORDER_FIELDS} FROM orders WHERE status='Completed' ORDER BY completed_at DESC NULLS LAST, created_at DESC LIMIT 250`)
  ]);
  const sources = [
    ...offline.rows.map(row => ({ source_type: "offline", source_id: row.id, reference: `Sale #${row.id}`, customer_name: row.customer_name || "", customer_phone: row.customer_phone || "", total: Number(row.total), payment_method: row.payment_method, payment_status: "Recorded sale", items: row.items, created_at: row.created_at })),
    ...online.rows.map(row => ({ source_type: "online", source_id: row.id, reference: row.order_number ? `Order No.${String(row.order_number).padStart(3, "0")}` : `Order #${row.id}`, customer_name: row.customer_name || "", customer_phone: row.customer_phone || "", total: Number(row.total), payment_method: row.payment_method, payment_status: row.payment_status, items: (Array.isArray(row.products) ? row.products : []).map(item => ({ productName: item.name || item.productName || "Product", quantity: Number(item.quantity) || 0, unitPrice: Number(item.price ?? item.unitPrice) || 0, lineTotal: (Number(item.price ?? item.unitPrice) || 0) * (Number(item.quantity) || 0) })), created_at: row.created_at }))
  ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const issued = await pool.query("SELECT source_type, source_id, id FROM receipts");
  const receiptIds = new Map(issued.rows.map(row => [`${row.source_type}:${row.source_id}`, row.id]));
  res.json(sources.map(source => ({ ...source, receipt_id: receiptIds.get(`${source.source_type}:${source.source_id}`) || null })));
}));

app.post("/api/receipts", isAdmin, asyncRoute(async (req, res) => {
  const sourceType = String(req.body?.sourceType || "");
  const sourceId = Number(req.body?.sourceId);
  const serviceProvider = String(req.body?.serviceProvider || "").trim().slice(0, 200);
  if (!["offline", "online"].includes(sourceType) || !Number.isSafeInteger(sourceId) || sourceId < 1) return res.status(400).json({ error: "Choose a valid sale or completed order." });
  if (!serviceProvider) return res.status(400).json({ error: "Enter the service provider's name." });
  const existing = await pool.query("SELECT id, source_type, source_id, service_provider, snapshot, created_at FROM receipts WHERE source_type=$1 AND source_id=$2", [sourceType, sourceId]);
  if (existing.rows[0]) return res.json({ ...existing.rows[0], receipt_number: `R-${String(existing.rows[0].id).padStart(6, "0")}` });

  const profileResult = await pool.query("SELECT store_name AS name, store_address AS address, store_phone AS phone, store_email AS email FROM store_profile WHERE id=1");
  const store = profileResult.rows[0] || { name: "Ray's Enterprise", address: "", phone: "", email: "" };
  let sale;
  if (sourceType === "offline") {
    const { rows } = await pool.query(`SELECT s.*, COALESCE(json_agg(json_build_object('productName', i.product_name, 'quantity', i.quantity, 'unitPrice', i.unit_price, 'lineTotal', i.line_total) ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL), '[]') AS items FROM offline_sales s LEFT JOIN offline_sale_items i ON i.sale_id=s.id WHERE s.id=$1 GROUP BY s.id`, [sourceId]);
    if (!rows[0]) return res.status(404).json({ error: "That sale could not be found." });
    sale = { reference: `Sale #${rows[0].id}`, customerName: rows[0].customer_name || "", customerPhone: rows[0].customer_phone || "", paymentMethod: rows[0].payment_method, paymentStatus: "Recorded sale", total: Number(rows[0].total), items: rows[0].items, createdAt: rows[0].created_at };
  } else {
    const { rows } = await pool.query("SELECT * FROM orders WHERE id=$1 AND status='Completed'", [sourceId]);
    if (!rows[0]) return res.status(404).json({ error: "Only completed online orders can receive a receipt." });
    const order = rows[0];
    sale = { reference: order.order_number ? `Order No.${String(order.order_number).padStart(3, "0")}` : `Order #${order.id}`, customerName: order.customer_name || "", customerPhone: order.customer_phone || "", customerEmail: order.customer_email || "", paymentMethod: order.payment_method, paymentStatus: order.payment_status, total: Number(order.total), items: (Array.isArray(order.products) ? order.products : []).map(item => { const quantity = Number(item.quantity) || 0; const unitPrice = Number(item.price ?? item.unitPrice) || 0; return { productName: item.name || item.productName || "Product", quantity, unitPrice, lineTotal: quantity * unitPrice }; }), createdAt: order.created_at };
  }
  const snapshot = { store, sale, serviceProvider, issuedAt: new Date().toISOString() };
  const inserted = await pool.query(`INSERT INTO receipts (source_type, source_id, service_provider, snapshot)
    VALUES ($1,$2,$3,$4) ON CONFLICT (source_type, source_id) DO NOTHING
    RETURNING id, source_type, source_id, service_provider, snapshot, created_at`, [sourceType, sourceId, serviceProvider, JSON.stringify(snapshot)]);
  const result = inserted.rows[0] || (await pool.query("SELECT id, source_type, source_id, service_provider, snapshot, created_at FROM receipts WHERE source_type=$1 AND source_id=$2", [sourceType, sourceId])).rows[0];
  res.status(inserted.rows[0] ? 201 : 200).json({ ...result, receipt_number: `R-${String(result.id).padStart(6, "0")}` });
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
  res.status(201).json(serializeReview(rows[0]));
}));

app.delete("/api/reviews/:id", isAdmin, asyncRoute(async (req, res) => {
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
app.listen(port, () => {
  console.log(`Ray's Enterprise API listening on port ${port}`);
  getCatalog().catch(error => console.error("Could not prepare the product list:", error.message));
});










