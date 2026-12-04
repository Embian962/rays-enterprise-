// The evening email: what happened in the shop today, and what needs attention.
import { cleanEmail, isEmail } from "./accounts.js";
import { emailPage, emailReady, escapeHtml, sendEmail } from "./email.js";

const money = value => "KSh " + (Math.round((Number(value) || 0) * 100) / 100).toLocaleString("en-KE");
const fail = message => Object.assign(new Error(message), { status: 400, expose: true });
const niceName = name => { const text = String(name || "").replace(/\s+/g, " ").trim(); const letters = text.replace(/[^a-z]/gi, ""); return letters.replace(/[^A-Z]/g, "").length < letters.length * 0.6 ? text : text.toLowerCase().replace(/(^|[.(]\s*)([a-z])/g, match => match.toUpperCase()); };
const nairobiTime = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());

export async function ensureSettingsSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_settings (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      summary_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      summary_time TEXT NOT NULL DEFAULT '20:00',
      summary_emails TEXT[] NOT NULL DEFAULT '{}',
      low_stock INTEGER NOT NULL DEFAULT 3,
      summary_last_day DATE,
      summary_sent_at TIMESTAMPTZ,
      summary_error TEXT NOT NULL DEFAULT ''
    )
  `);
  await pool.query("ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS delivery_areas JSONB NOT NULL DEFAULT '[]'::jsonb, ADD COLUMN IF NOT EXISTS pickup_enabled BOOLEAN NOT NULL DEFAULT FALSE");
  await pool.query("ALTER TABLE shop_settings ENABLE ROW LEVEL SECURITY");
  await pool.query("INSERT INTO shop_settings (id, summary_emails) VALUES (1, $1) ON CONFLICT (id) DO NOTHING", [String(process.env.OWNER_EMAIL || "").split(",").map(cleanEmail).filter(isEmail)]);
}

export function setupDailySummary({ notify, app, pool, asyncRoute, isAdmin, isOwner, nairobiDay, buildSalesReport, getCatalog, siteAddress }) {
  const readSettings = async () => (await pool.query("SELECT *, to_char(summary_last_day, 'YYYY-MM-DD') AS last_day FROM shop_settings WHERE id=1")).rows[0];
  const show = settings => ({ summaryEnabled: settings.summary_enabled, summaryTime: settings.summary_time, summaryEmails: settings.summary_emails, lowStock: settings.low_stock, deliveryAreas: settings.delivery_areas, pickupEnabled: settings.pickup_enabled, sentAt: settings.summary_sent_at, error: settings.summary_error, emailReady: emailReady() });

  async function buildSummary(day, site) {
    const range = [`${day}T00:00:00+03:00`];
    const within = "created_at >= $1::timestamptz AND created_at < $1::timestamptz + INTERVAL '1 day'";
    const [settings, report, orders, waiting, messages, purchases, products] = await Promise.all([
      readSettings(), buildSalesReport(day, day),
      pool.query(`SELECT COUNT(*)::int AS count FROM orders WHERE ${within}`, range),
      pool.query("SELECT COUNT(*)::int AS count FROM orders WHERE status IN ('Pending', 'Processing')"),
      pool.query(`SELECT COUNT(*)::int AS count FROM contact_messages WHERE ${within}`, range),
      pool.query("SELECT COUNT(*)::int AS count, COALESCE(SUM(total), 0)::float AS total FROM purchases WHERE purchased_on=$1", [day]),
      getCatalog()
    ]);
    const { totals } = report;
    const low = products.filter(product => product.stock > 0 && product.stock <= settings.low_stock).sort((a, b) => a.stock - b.stock);
    const finished = products.filter(product => !(product.stock > 0));
    // Goods that ran down today matter most in this email.
    const soldToday = new Set(report.products.map(product => product.id));
    const attention = [...finished.filter(product => soldToday.has(String(product.id))), ...low.filter(product => soldToday.has(String(product.id))), ...low.filter(product => !soldToday.has(String(product.id)))].slice(0, 12);
    const dayName = new Date(`${day}T12:00:00+03:00`).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", weekday: "long", day: "numeric", month: "long" });
    const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
    const facts = [
      ["Sales", money(totals.sales)],
      ["In the shop", money(totals.inShop)],
      ["Online", money(totals.online)],
      ["Profit", totals.costKnownSales ? money(totals.profit) + (totals.costUnknownSales ? ` (${money(totals.costUnknownSales)} of sales have no buying price)` : "") : totals.sales ? "Not known: add buying prices" : money(0)],
      ["Sales made", totals.count],
      ["New online orders", orders.rows[0].count],
      ["Orders still open", waiting.rows[0].count],
      ["New messages", messages.rows[0].count],
      ["Goods bought", purchases.rows[0].count ? money(purchases.rows[0].total) : "None"]
    ];
    const best = report.products.slice().sort((a, b) => b.quantity - a.quantity).slice(0, 5);
    const stockLine = `${plural(low.length, "product is", "products are")} running low and ${plural(finished.length, "has", "have")} finished.`;
    const row = (left, right) => `<tr><td style="padding:9px 0;border-bottom:1px solid #e2dbcd">${escapeHtml(left)}</td><td style="padding:9px 0 9px 14px;border-bottom:1px solid #e2dbcd;text-align:right;font-weight:bold">${escapeHtml(right)}</td></tr>`;
    const table = rows => `<table role="presentation" width="100%" style="border-collapse:collapse;font-size:16px">${rows.join("")}</table>`;
    const heading = text => `<h2 style="margin:28px 0 6px;font-size:19px">${escapeHtml(text)}</h2>`;
    return {
      subject: `${dayName}: ${money(totals.sales)} in sales`,
      html: emailPage(dayName, `<p style="margin:0;color:#52635f">Sales today</p><p style="margin:0 0 14px;font-size:38px;line-height:1.15;font-weight:bold">${escapeHtml(money(totals.sales))}</p>` +
        table(facts.slice(1).map(([name, value]) => row(name, value))) +
        (best.length ? heading("Sold most") + table(best.map(product => row(niceName(product.name), product.quantity))) : "") +
        heading("Stock") + `<p style="margin:0 0 6px">${escapeHtml(stockLine)}</p>` + (attention.length ? table(attention.map(product => row(niceName(product.name), Number(product.stock) > 0 ? `${product.stock} left` : "Finished"))) : "") +
        `<p style="margin:26px 0 0"><a href="${escapeHtml(site)}/admin" style="display:inline-block;padding:14px 24px;border-radius:12px;background:#0f3d3e;color:#ffffff;font-weight:bold;text-decoration:none">Open the shop</a></p>`),
      text: [dayName, "", ...facts.map(([name, value]) => `${name}: ${value}`), "", ...(best.length ? ["Sold most:", ...best.map(product => `- ${niceName(product.name)}: ${product.quantity}`), ""] : []), stockLine, ...attention.map(product => `- ${niceName(product.name)}: ${Number(product.stock) > 0 ? `${product.stock} left` : "finished"}`), "", `${site}/admin`].join("\n")
    };
  }

  // ---------- Settings ----------
  app.get("/api/admin/settings", isAdmin, asyncRoute(async (_req, res) => { res.set("Cache-Control", "no-store").json(show(await readSettings())); }));
  app.put("/api/admin/settings", isOwner, asyncRoute(async (req, res) => {
    const before = await readSettings();
    const { summaryEnabled = before.summary_enabled, summaryTime = before.summary_time, summaryEmails = before.summary_emails, lowStock = before.low_stock } = req.body || {};
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(summaryTime)) throw fail("Choose a time for the summary.");
    const emails = [...new Set((Array.isArray(summaryEmails) ? summaryEmails : []).map(cleanEmail).filter(Boolean))];
    const wrong = emails.find(email => !isEmail(email));
    if (wrong) throw fail(`"${wrong}" doesn't look like an email address.`);
    if (emails.length > 10) throw fail("Choose up to 10 email addresses.");
    if (summaryEnabled === true && !emails.length) throw fail("Add at least one email address for the summary.");
    if (!Number.isInteger(lowStock) || lowStock < 0 || lowStock > 1000) throw fail("Choose a whole number for low stock.");
    // Switching it on starts with the next time, not with a day that has passed.
    const today = nairobiDay(new Date());
    const startsAfter = nairobiTime() >= summaryTime ? today : nairobiDay(Date.now() - 86_400_000);
    await pool.query("UPDATE shop_settings SET summary_enabled=$1, summary_time=$2, summary_emails=$3, low_stock=$4, summary_error='', summary_last_day=CASE WHEN $1 AND NOT summary_enabled THEN GREATEST(COALESCE(summary_last_day, $5::date), $5::date) ELSE summary_last_day END WHERE id=1", [summaryEnabled === true, summaryTime, emails, lowStock, startsAfter]);
    res.json(show(await readSettings()));
  }));
  app.put("/api/admin/delivery", isOwner, asyncRoute(async (req, res) => {
    const areas = (Array.isArray(req.body?.deliveryAreas) ? req.body.deliveryAreas : []).map(area => ({ name: String(area?.name || "").replace(/\s+/g, " ").trim().slice(0, 60), price: area?.price === "" || area?.price == null ? NaN : Number(area.price) })).filter(area => area.name || Number.isFinite(area.price));
    if (areas.length > 60) throw fail("Choose up to 60 areas.");
    if (areas.some(area => !area.name)) throw fail("Every price needs the name of its area.");
    const noPrice = areas.find(area => !Number.isFinite(area.price) || area.price < 0 || area.price > 1_000_000);
    if (noPrice) throw fail(`Enter the delivery price for ${noPrice.name}. Use 0 for free delivery.`);
    if (new Set(areas.map(area => area.name.toLowerCase())).size !== areas.length) throw fail("The same area is in the list twice.");
    await pool.query("UPDATE shop_settings SET delivery_areas=$1, pickup_enabled=$2 WHERE id=1", [JSON.stringify(areas.map(area => ({ name: area.name, price: Math.round(area.price) }))), req.body?.pickupEnabled === true]);
    shopInfo = null;
    notify({ kind: "settings", title: "Delivery prices changed", body: "Customers see them when they order.", view: "settings", managersOnly: true, actor: req.admin });
    res.json(show(await readSettings()));
  }));
  // What the checkout needs to know. Nothing else from the settings is public.
  let shopInfo = null;
  app.get("/api/shop-info", asyncRoute(async (_req, res) => {
    if (!shopInfo || Date.now() - shopInfo.at > 60_000) { const settings = await readSettings(); shopInfo = { at: Date.now(), info: { deliveryAreas: settings.delivery_areas, pickup: settings.pickup_enabled } }; }
    res.set("Cache-Control", "no-cache").json(shopInfo.info);
  }));
  app.get("/api/admin/summary", isOwner, asyncRoute(async (req, res) => { res.set("Cache-Control", "no-store").json(await buildSummary(nairobiDay(new Date()), siteAddress(req))); }));
  let lastManual = 0;
  app.post("/api/admin/summary/send", isOwner, asyncRoute(async (req, res) => {
    const settings = await readSettings();
    if (!settings.summary_emails.length) throw fail("Add at least one email address first.");
    if (Date.now() - lastManual < 30_000) throw Object.assign(new Error("One was just sent. Please wait half a minute."), { status: 429, expose: true });
    await sendEmail({ to: settings.summary_emails, ...await buildSummary(nairobiDay(new Date()), siteAddress(req)) });
    lastManual = Date.now();
    res.json({ sentTo: settings.summary_emails });
  }));

  // ---------- Sending it on time ----------
  // A sleeping server can miss the time, so each check asks "which day should have
  // been sent by now?" and sends that one, once.
  let running = false;
  let retryAfter = 0;
  async function sendIfDue() {
    if (running || Date.now() < retryAfter || !emailReady()) return false;
    running = true;
    try {
      const settings = await readSettings();
      if (!settings.summary_enabled || !settings.summary_emails.length) return false;
      const due = nairobiTime() >= settings.summary_time ? nairobiDay(new Date()) : nairobiDay(Date.now() - 86_400_000);
      if (settings.last_day && settings.last_day >= due) return false;
      // Only one server can take the day.
      const taken = await pool.query("UPDATE shop_settings SET summary_last_day=$1 WHERE id=1 AND summary_enabled AND (summary_last_day IS NULL OR summary_last_day < $1::date) RETURNING id", [due]);
      if (!taken.rowCount) return false;
      try {
        await sendEmail({ to: settings.summary_emails, ...await buildSummary(due, siteAddress()) });
        await pool.query("UPDATE shop_settings SET summary_sent_at=NOW(), summary_error='' WHERE id=1");
        return true;
      } catch (error) {
        retryAfter = Date.now() + 10 * 60_000;
        await pool.query("UPDATE shop_settings SET summary_last_day=$1, summary_error=$2 WHERE id=1", [settings.last_day, String(error.expose ? error.message : "The summary could not be sent.").slice(0, 300)]);
        return false;
      }
    } finally {
      running = false;
    }
  }
  const check = () => sendIfDue().catch(error => console.error("Daily summary:", error.message));
  setInterval(check, 60_000).unref();
  setTimeout(check, 5_000).unref();
  // Something outside can call this to wake the server near the chosen time. It
  // gives nothing away and can't send a day twice.
  app.get("/api/wake", (_req, res) => { check(); res.set("Cache-Control", "no-store").json({ ok: true }); });
}
