// What happened in the shop: kept as a list for the bell in the admin, and sent to
// phones and computers that asked for it, also while the admin is closed.
import webpush from "web-push";

const KEEP_DAYS = 60;
const money = value => "KSh " + (Math.round((Number(value) || 0) * 100) / 100).toLocaleString("en-KE");
const niceName = name => {
  const text = String(name || "").replace(/\s+/g, " ").trim();
  const letters = text.replace(/[^a-z]/gi, "");
  return letters.replace(/[^A-Z]/g, "").length < letters.length * 0.6 ? text : text.toLowerCase().replace(/(^|[.(]\s*)([a-z])/g, match => match.toUpperCase());
};
// Only the places browsers really use for this, so the server can't be sent elsewhere.
const PUSH_HOSTS = /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/;
const personOf = admin => String(Number(admin?.id) || 0);
export const nameOf = admin => admin ? admin.username || String(admin.email || "").split("@")[0] || "The main login" : "";

export async function ensureNotificationSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_notifications (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      view TEXT NOT NULL DEFAULT '',
      target TEXT NOT NULL DEFAULT '',
      managers_only BOOLEAN NOT NULL DEFAULT FALSE,
      actor TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("CREATE TABLE IF NOT EXISTS admin_notifications_seen (person TEXT PRIMARY KEY, last_id BIGINT NOT NULL DEFAULT 0)");
  await pool.query("CREATE TABLE IF NOT EXISTS admin_devices (endpoint TEXT PRIMARY KEY, keys JSONB NOT NULL, person TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await pool.query("CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL, private_key TEXT NOT NULL)");
  for (const table of ["admin_notifications", "admin_notifications_seen", "admin_devices", "push_keys"]) await pool.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
  // The shop makes its own pair of keys once, so nothing has to be typed anywhere.
  const made = webpush.generateVAPIDKeys();
  await pool.query("INSERT INTO push_keys (id, public_key, private_key) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING", [made.publicKey, made.privateKey]);
  await pool.query(`DELETE FROM admin_notifications WHERE created_at < NOW() - INTERVAL '${KEEP_DAYS} days'`);
}

export function createNotifications({ pool }) {
  let keys = null;
  const pushKeys = async () => keys || (keys = (await pool.query("SELECT public_key, private_key FROM push_keys WHERE id=1")).rows[0]);

  async function push(item) {
    const { rows } = await pool.query(`
      SELECT d.endpoint, d.keys FROM admin_devices d LEFT JOIN admin_users u ON d.person <> '0' AND u.id = d.person::bigint
      WHERE (d.person = '0' OR u.active) AND d.person IS DISTINCT FROM $1 AND (NOT $2 OR d.person = '0' OR u.role <> 'cashier')`, [item.actor, item.managers_only]);
    if (!rows.length) return;
    const { public_key: publicKey, private_key: privateKey } = await pushKeys();
    const message = JSON.stringify({ id: Number(item.id), title: item.title, body: item.body, view: item.view, target: item.target, kind: item.kind });
    const options = { vapidDetails: { subject: "https://rays-enterprise-sw87.vercel.app", publicKey, privateKey }, TTL: 12 * 60 * 60, urgency: "high", timeout: 10_000 };
    await Promise.all(rows.map(device => webpush.sendNotification({ endpoint: device.endpoint, keys: device.keys }, message, options).catch(async error => {
      // That browser no longer wants them.
      if (error.statusCode === 404 || error.statusCode === 410) await pool.query("DELETE FROM admin_devices WHERE endpoint=$1", [device.endpoint]);
      else console.error("A notification could not be sent:", error.statusCode || error.message);
    })));
  }

  // Never stops or slows the thing it tells about. "loud" ones also go to phones.
  function notify({ kind, title, body = "", view = "", target = "", managersOnly = false, actor = null, loud = false }) {
    return pool.query(
      "INSERT INTO admin_notifications (kind, title, body, view, target, managers_only, actor) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [kind, String(title).slice(0, 200), String(body).slice(0, 400), view, String(target), managersOnly, actor ? personOf(actor) : null]
    ).then(({ rows }) => loud ? push(rows[0]) : null).catch(error => console.error("Notification:", error.message));
  }

  // changes: [{ id, name, before, after }]
  async function stockChanged(changes) {
    try {
      const { low_stock: low } = (await pool.query("SELECT low_stock FROM shop_settings WHERE id=1")).rows[0];
      const finished = changes.filter(item => item.before > 0 && item.after <= 0);
      const running = changes.filter(item => item.after > 0 && item.after <= low && item.before > low);
      const names = list => list.slice(0, 4).map(item => niceName(item.name)).join(", ") + (list.length > 4 ? ` and ${list.length - 4} more` : "");
      if (finished.length) await notify({ kind: "stock", title: finished.length === 1 ? `${niceName(finished[0].name)} has finished` : `${finished.length} products have finished`, body: finished.length === 1 ? "Customers now see it as sold out." : names(finished), view: "inventory", target: "out", loud: true });
      if (running.length) await notify({ kind: "stock", title: running.length === 1 ? `${niceName(running[0].name)} is running low` : `${running.length} products are running low`, body: running.length === 1 ? `${running[0].after} left.` : names(running), view: "inventory", target: "low", loud: true });
    } catch (error) { console.error("Notification:", error.message); }
  }

  function routes({ app, asyncRoute, isAdmin }) {
    const visible = "(NOT managers_only OR $1)";
    app.get("/api/admin/notifications", isAdmin, asyncRoute(async (req, res) => {
      const manager = req.admin.role !== "cashier";
      const person = personOf(req.admin);
      // Someone who opens the admin for the first time starts with nothing unread.
      await pool.query("INSERT INTO admin_notifications_seen (person, last_id) SELECT $1, COALESCE(MAX(id), 0) FROM admin_notifications WHERE created_at < NOW() - INTERVAL '1 day' ON CONFLICT (person) DO NOTHING", [person]);
      const seen = Number((await pool.query("SELECT last_id FROM admin_notifications_seen WHERE person=$1", [person])).rows[0].last_id);
      const [items, unread] = await Promise.all([
        pool.query(`SELECT id, kind, title, body, view, target, created_at, actor IS NOT DISTINCT FROM $2 AS mine FROM admin_notifications WHERE ${visible} ORDER BY id DESC LIMIT 80`, [manager, person]),
        // Nobody is told about what they did themselves.
        pool.query(`SELECT COUNT(*)::int AS count FROM admin_notifications WHERE ${visible} AND id > $3 AND actor IS DISTINCT FROM $2`, [manager, person, seen])
      ]);
      res.set("Cache-Control", "no-store").json({ items: items.rows.map(item => ({ ...item, id: Number(item.id), unread: Number(item.id) > seen && !item.mine })), unread: unread.rows[0].count });
    }));
    app.post("/api/admin/notifications/seen", isAdmin, asyncRoute(async (req, res) => {
      const id = Number(req.body?.id);
      if (!Number.isSafeInteger(id) || id < 0) return res.status(400).json({ error: "Nothing to mark." });
      await pool.query("INSERT INTO admin_notifications_seen (person, last_id) VALUES ($1, $2) ON CONFLICT (person) DO UPDATE SET last_id=GREATEST(admin_notifications_seen.last_id, LEAST($2, (SELECT COALESCE(MAX(id), 0) FROM admin_notifications)))", [personOf(req.admin), id]);
      res.status(204).end();
    }));
    app.get("/api/admin/devices/key", isAdmin, asyncRoute(async (_req, res) => res.json({ key: (await pushKeys()).public_key })));
    app.post("/api/admin/devices", isAdmin, asyncRoute(async (req, res) => {
      const { endpoint = "", keys: given = {} } = req.body || {};
      let host = "";
      try { const address = new URL(endpoint); host = address.protocol === "https:" && !address.port ? address.hostname : ""; } catch { /* refused below */ }
      const good = value => typeof value === "string" && /^[A-Za-z0-9_-]{10,200}=*$/.test(value);
      if (!PUSH_HOSTS.test(host) || endpoint.length > 1000 || !good(given.p256dh) || !good(given.auth)) return res.status(400).json({ error: "This browser can't get notifications." });
      await pool.query("INSERT INTO admin_devices (endpoint, keys, person) VALUES ($1,$2,$3) ON CONFLICT (endpoint) DO UPDATE SET keys=$2, person=$3", [endpoint, JSON.stringify({ p256dh: given.p256dh, auth: given.auth }), personOf(req.admin)]);
      res.status(204).end();
    }));
    app.post("/api/admin/devices/remove", isAdmin, asyncRoute(async (req, res) => {
      await pool.query("DELETE FROM admin_devices WHERE endpoint=$1 AND person=$2", [String(req.body?.endpoint || ""), personOf(req.admin)]);
      res.status(204).end();
    }));
    // So people can see that it works.
    app.post("/api/admin/devices/test", isAdmin, asyncRoute(async (req, res) => {
      const { rows } = await pool.query("SELECT endpoint, keys FROM admin_devices WHERE endpoint=$1 AND person=$2", [String(req.body?.endpoint || ""), personOf(req.admin)]);
      if (!rows[0]) return res.status(404).json({ error: "Turn notifications on first." });
      const { public_key: publicKey, private_key: privateKey } = await pushKeys();
      try { await webpush.sendNotification(rows[0], JSON.stringify({ id: 0, title: "Notifications work", body: "New orders and messages will look like this.", view: "dashboard" }), { vapidDetails: { subject: "https://rays-enterprise-sw87.vercel.app", publicKey, privateKey }, TTL: 60, urgency: "high", timeout: 10_000 }); }
      catch (error) { return res.status(502).json({ error: "This device did not accept it. Turn notifications off and on again." }); }
      res.status(204).end();
    }));
  }
  return { notify, stockChanged, routes, money, niceName };
}
