// People who may use the admin: the main login from the server settings, people
// who were invited, and "Continue with Google" for both.
import crypto from "crypto";
import { promisify } from "util";
import { emailReady, sendEmail, emailPage, escapeHtml } from "./email.js";

const scrypt = promisify(crypto.scrypt);
const INVITE_HOURS = 24;
const SESSION_SECONDS = 60 * 60 * 8;
const COMMON_PASSWORDS = new Set(["password", "password1", "12345678", "123456789", "1234567890", "qwertyuiop", "raysenterprise", "ilovejesus", "iloveyou1"]);

// owner: everything. staff ("helper"): runs the shop, but not people or settings.
// cashier: sells and handles orders, and never sees costs, profit or reports.
const ROLES = ["owner", "staff", "cashier"];
export const cleanEmail = value => String(value || "").trim().toLowerCase();
export const isEmail = value => value.length <= 200 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(value);
const hashToken = token => crypto.createHash("sha256").update(String(token)).digest("hex");
const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt:${salt.toString("base64url")}:${(await scrypt(password, salt, 64)).toString("base64url")}`;
}
async function passwordMatches(password, stored) {
  // A made-up hash takes the same time, so nobody can find out which usernames exist.
  const [, salt, hash] = String(stored || "scrypt:AAAAAAAAAAAAAAAAAAAAAA:AA").split(":");
  const expected = Buffer.from(hash, "base64url");
  const actual = await scrypt(String(password), Buffer.from(salt, "base64url"), 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
function checkPassword(password, username) {
  if (typeof password !== "string" || password.length < 8 || password.length > 200) throw fail(400, "The password needs at least 8 letters or numbers.");
  if (COMMON_PASSWORDS.has(password.toLowerCase()) || /^(.)\1+$/.test(password) || password.toLowerCase() === username) throw fail(400, "That password is too easy to guess. Choose another one.");
}

// ---------- Continue with Google, straight from Google ----------
// The client ID is public: it only tells Google which website is asking.
const googleClientId = () => String(process.env.GOOGLE_CLIENT_ID ?? "1056930629178-741qaus4t9e60r96v7jq2msjdr0ovq0g.apps.googleusercontent.com").trim();
let googleKeys = { at: 0, keys: [] };
async function googleKey(id) {
  const find = () => googleKeys.keys.find(key => key.kid === id);
  const age = Date.now() - googleKeys.at;
  // Google changes its keys now and then, so an unknown one is worth asking for again.
  if (age > 3_600_000 || (!find() && age > 60_000)) {
    const answer = await fetch(process.env.GOOGLE_KEYS_URL || "https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(15_000) });
    if (!answer.ok) throw new Error(`Google's keys: ${answer.status}`);
    googleKeys = { at: Date.now(), keys: (await answer.json()).keys || [] };
  }
  return find();
}
// Returns the email Google vouches for, or "" when the proof is not good.
async function emailFromGoogle(credential) {
  const parts = String(credential || "").split(".");
  if (parts.length !== 3 || credential.length > 8000) return "";
  let header, claims;
  try { [header, claims] = parts.slice(0, 2).map(part => JSON.parse(Buffer.from(part, "base64url").toString("utf8"))); } catch { return ""; }
  if (header?.alg !== "RS256" || typeof header.kid !== "string") return "";
  const key = await googleKey(header.kid);
  if (!key || !crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key, format: "jwk" }), Buffer.from(parts[2], "base64url"))) return "";
  const now = Date.now() / 1000;
  const good = claims.aud === googleClientId() && ["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) && claims.exp > now - 30 && claims.iat < now + 300 && claims.email_verified === true;
  return good ? cleanEmail(claims.email) : "";
}

export async function ensureAccountSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      username TEXT UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff', 'cashier')),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      session_version INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_sign_in_at TIMESTAMPTZ
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_invites (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff', 'cashier')),
      token_hash TEXT NOT NULL UNIQUE,
      invited_by TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      cancelled_at TIMESTAMPTZ
    )
  `);
  for (const table of ["admin_users", "admin_invites"]) {
    await pool.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    // Tables made before cashiers existed.
    await pool.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_role_check, ADD CONSTRAINT ${table}_role_check CHECK (role IN ('owner', 'staff', 'cashier'))`);
  }
  // The first owner comes from the server settings (OWNER_EMAIL), never from the code.
  for (const email of String(process.env.OWNER_EMAIL || "").split(",").map(cleanEmail).filter(isEmail)) {
    await pool.query("INSERT INTO admin_users (email, role) VALUES ($1, 'owner') ON CONFLICT (email) DO NOTHING", [email]);
  }
}

export function setupAccounts({ notify, app, pool, asyncRoute, safeEqual, signToken, loginBlockedFor, recordLoginFailure, clearLoginFailures, siteAddress }) {
  // ---------- Sessions ----------
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const createToken = user => {
    const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ role: "admin", uid: user ? Number(user.id) : 0, sv: user ? user.session_version : 0, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS })}`;
    return `${unsigned}.${signToken(unsigned)}`;
  };
  const MAIN = { id: 0, email: "", username: "Main login", role: "owner" };
  const recent = new Map(); // user id -> { at, user }; a removed person is forgotten at once
  const readUser = async id => {
    const known = recent.get(id);
    if (known && Date.now() - known.at < 20_000) return known.user;
    const user = (await pool.query("SELECT id, email, username, role, active, session_version FROM admin_users WHERE id=$1", [id])).rows[0];
    if (recent.size > 500) recent.clear();
    recent.set(id, { at: Date.now(), user });
    return user;
  };
  const whoIs = async token => {
    if (!process.env.ADMIN_SESSION_SECRET || !token) return null;
    const [header, payload, signature] = token.split(".");
    if (!header || !payload || !signature || !safeEqual(signature, signToken(`${header}.${payload}`))) return null;
    let claims;
    try { claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
    if (claims.role !== "admin" || !(Number(claims.exp) > Date.now() / 1000)) return null;
    if (!claims.uid) return MAIN;
    const user = await readUser(Number(claims.uid));
    return user && user.active && user.session_version === claims.sv ? user : null;
  };
  const isAdmin = asyncRoute(async (req, res, next) => {
    const token = String(req.get("authorization") || req.get("x-admin-token") || "").replace(/^Bearer\s+/i, "");
    const keyIsValid = process.env.ADMIN_API_KEY && safeEqual(String(req.get("x-admin-key") || ""), process.env.ADMIN_API_KEY);
    req.admin = await whoIs(token) || (keyIsValid ? MAIN : null);
    if (!req.admin) return res.status(401).json({ error: "Admin authorization is required." });
    next();
  });
  const isOwner = [isAdmin, (req, res, next) => req.admin.role === "owner" ? next() : res.status(403).json({ error: "Only an owner can do this." })];
  const isManager = [isAdmin, (req, res, next) => req.admin.role !== "cashier" ? next() : res.status(403).json({ error: "Your sign-in can't do this. Ask the owner." })];
  const signIn = async (res, user, status = 200) => {
    if (user) await pool.query("UPDATE admin_users SET last_sign_in_at=NOW() WHERE id=$1", [user.id]);
    res.status(status).json({ token: createToken(user), expiresIn: SESSION_SECONDS });
  };
  const refuseIfBlocked = (req, res) => {
    const minutes = loginBlockedFor(req);
    if (minutes) res.status(429).json({ error: `Too many wrong sign-in attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.` });
    return Boolean(minutes);
  };

  // ---------- Signing in ----------
  app.post("/api/admin/login", asyncRoute(async (req, res) => {
    if (refuseIfBlocked(req, res)) return;
    if (!process.env.ADMIN_SESSION_SECRET) return res.status(503).json({ error: "Admin sign-in is not configured yet." });
    const username = String(req.body?.username || "").trim();
    // Passwords are exact strings; whitespace may be intentional.
    const password = String(req.body?.password || "");
    const mainName = String(process.env.ADMIN_USERNAME || "");
    if (mainName && process.env.ADMIN_PASSWORD && safeEqual(username, mainName) && safeEqual(password, String(process.env.ADMIN_PASSWORD))) {
      clearLoginFailures(req);
      return signIn(res, null);
    }
    const name = username.toLowerCase();
    const user = (await pool.query("SELECT * FROM admin_users WHERE (username=$1 OR email=$1) AND active AND password_hash IS NOT NULL", [name])).rows[0];
    if (!await passwordMatches(password, user?.password_hash) || !user) {
      recordLoginFailure(req);
      return res.status(401).json({ error: "Incorrect username or password." });
    }
    clearLoginFailures(req);
    await signIn(res, user);
  }));

  // Google proves who someone is; being on our list lets them in.
  app.get("/api/admin/sign-in-options", (_req, res) => res.set("Cache-Control", "public, max-age=300").json({ googleClientId: googleClientId() }));
  app.post("/api/admin/google", asyncRoute(async (req, res) => {
    if (refuseIfBlocked(req, res)) return;
    if (!googleClientId() || !process.env.ADMIN_SESSION_SECRET) throw fail(503, "Google sign-in is not set up yet. Use your username and password.");
    let email;
    try { email = await emailFromGoogle(req.body?.credential); }
    catch (error) { console.error("Google sign-in:", error.message); throw fail(503, "Google can't be reached right now. Use your username and password."); }
    if (!email) { recordLoginFailure(req); throw fail(401, "Google sign-in did not finish. Please try again."); }
    const user = (await pool.query("SELECT * FROM admin_users WHERE email=$1 AND active", [email])).rows[0];
    if (!user) { recordLoginFailure(req); throw fail(403, `${email} has not been invited to this shop. Ask the owner for an invitation.`); }
    clearLoginFailures(req);
    await signIn(res, user);
  }));

  app.get("/api/admin/me", isAdmin, (req, res) => {
    const { id, email, username, role } = req.admin;
    res.json({ id: Number(id), email, username: username || "", role, hasPassword: Boolean(id && username) });
  });

  app.post("/api/admin/password", isAdmin, asyncRoute(async (req, res) => {
    if (!Number(req.admin.id)) throw fail(400, "The main login's password is changed on the server (Render).");
    if (refuseIfBlocked(req, res)) return;
    const user = (await pool.query("SELECT * FROM admin_users WHERE id=$1", [req.admin.id])).rows[0];
    if (!user.username) throw fail(400, "You sign in with Google, so there is no password to change.");
    if (!await passwordMatches(String(req.body?.current || ""), user.password_hash)) { recordLoginFailure(req); throw fail(400, "Your present password is not right."); }
    checkPassword(req.body?.password, user.username);
    const saved = (await pool.query("UPDATE admin_users SET password_hash=$1, session_version=session_version+1 WHERE id=$2 RETURNING *", [await hashPassword(req.body.password), user.id])).rows[0];
    recent.delete(Number(user.id));
    await signIn(res, saved); // other devices are signed out
  }));

  // ---------- People and invitations (owners only) ----------
  app.get("/api/admin/people", isOwner, asyncRoute(async (_req, res) => {
    const [people, invites] = await Promise.all([
      pool.query("SELECT id, email, username, role, created_at, last_sign_in_at FROM admin_users WHERE active ORDER BY role, created_at"),
      pool.query("SELECT id, email, role, created_at, expires_at, expires_at <= NOW() AS expired FROM admin_invites WHERE used_at IS NULL AND cancelled_at IS NULL AND created_at > NOW() - INTERVAL '14 days' ORDER BY created_at DESC")
    ]);
    res.set("Cache-Control", "no-store").json({ people: people.rows.map(person => ({ ...person, id: Number(person.id) })), invites: invites.rows.map(invite => ({ ...invite, id: Number(invite.id) })), emailReady: emailReady() });
  }));

  app.post("/api/admin/invites", isOwner, asyncRoute(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const role = ROLES.includes(req.body?.role) ? req.body.role : "cashier";
    if (!isEmail(email)) throw fail(400, "That email address doesn't look right.");
    if ((await pool.query("SELECT 1 FROM admin_users WHERE email=$1 AND active AND username IS NOT NULL", [email])).rows[0] && !req.body?.reset) throw fail(409, `${email} can already sign in. Invite again only if they forgot their password.`);
    if ((await pool.query("SELECT COUNT(*)::int AS count FROM admin_invites WHERE created_at > NOW() - INTERVAL '1 day'")).rows[0].count >= 30) throw fail(429, "That's a lot of invitations for one day. Please try again tomorrow.");
    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query("UPDATE admin_invites SET cancelled_at=NOW() WHERE email=$1 AND used_at IS NULL AND cancelled_at IS NULL", [email]);
    const invite = (await pool.query(`INSERT INTO admin_invites (email, role, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4, NOW() + INTERVAL '${INVITE_HOURS} hours') RETURNING id, email, role, expires_at`, [email, role, hashToken(token), req.admin.email || req.admin.username])).rows[0];
    // The secret part is after the #, so it never reaches server logs.
    const link = `${siteAddress(req)}/admin#invite=${token}`;
    let emailed = false;
    if (emailReady()) {
      try {
        await sendEmail({
          to: [email], subject: "You're invited to run Ray's Enterprise",
          text: `You have been invited to help run Ray's Enterprise.\n\nOpen this link and choose your own username and password:\n${link}\n\nThe link works once, for ${INVITE_HOURS} hours. If you weren't expecting it, ignore this email.`,
          html: emailPage("You're invited", `<p>You have been invited to help run <strong>Ray's Enterprise</strong>.</p><p>Open the link and choose your own username and password.</p><p style="margin:26px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:15px 26px;border-radius:12px;background:#f5b400;color:#1d1a10;font-weight:bold;text-decoration:none">Accept the invitation</a></p><p style="color:#52635f">The link works once, for ${INVITE_HOURS} hours. If you weren't expecting it, ignore this email.</p>`)
        });
        emailed = true;
      } catch (error) { console.error("Invitation email was not sent:", error.message); }
    }
    res.status(201).json({ ...invite, id: Number(invite.id), link, emailed });
  }));

  app.delete("/api/admin/invites/:id", isOwner, asyncRoute(async (req, res) => {
    await pool.query("UPDATE admin_invites SET cancelled_at=NOW() WHERE id=$1 AND used_at IS NULL", [Number(req.params.id) || 0]);
    res.status(204).end();
  }));

  app.delete("/api/admin/people/:id", isOwner, asyncRoute(async (req, res) => {
    const id = Number(req.params.id) || 0;
    if (id === Number(req.admin.id)) throw fail(400, "You can't remove yourself.");
    const removed = await pool.query("UPDATE admin_users SET active=FALSE, username=NULL, password_hash=NULL, session_version=session_version+1 WHERE id=$1 AND active RETURNING id, email", [id]);
    if (!removed.rows[0]) throw fail(404, "That person was not found.");
    await pool.query("UPDATE admin_invites SET cancelled_at=NOW() WHERE email=$1 AND used_at IS NULL AND cancelled_at IS NULL", [removed.rows[0].email]);
    recent.delete(id);
    await pool.query("DELETE FROM admin_devices WHERE person=$1", [String(id)]);
    notify({ kind: "person", title: `${removed.rows[0].email} was removed`, body: "They can't open the admin any more.", view: "settings", managersOnly: true, actor: req.admin });
    res.status(204).end();
  }));

  app.patch("/api/admin/people/:id", isOwner, asyncRoute(async (req, res) => {
    const id = Number(req.params.id) || 0;
    if (!ROLES.includes(req.body?.role)) throw fail(400, "Choose what they can do.");
    if (id === Number(req.admin.id)) throw fail(400, "You can't change your own role.");
    const changed = await pool.query("UPDATE admin_users SET role=$1 WHERE id=$2 AND active RETURNING id, role", [req.body.role, id]);
    if (!changed.rows[0]) throw fail(404, "That person was not found.");
    recent.delete(id);
    res.json({ id, role: changed.rows[0].role });
  }));

  // ---------- Accepting an invitation ----------
  const OPEN_INVITE = "token_hash=$1 AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > NOW()";
  const EXPIRED = "This invitation has expired or was already used. Ask the owner for a new one.";
  app.post("/api/admin/invites/check", asyncRoute(async (req, res) => {
    const invite = (await pool.query(`SELECT email, expires_at FROM admin_invites WHERE ${OPEN_INVITE}`, [hashToken(req.body?.token)])).rows[0];
    if (!invite) throw fail(410, EXPIRED);
    res.json(invite);
  }));
  app.post("/api/admin/invites/accept", asyncRoute(async (req, res) => {
    const username = String(req.body?.username || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) throw fail(400, "Choose a username of 3 to 30 letters or numbers, without spaces.");
    checkPassword(req.body?.password, username);
    const taken = fail(409, "That username is taken. Try another one.");
    if (username === String(process.env.ADMIN_USERNAME || "").toLowerCase()) throw taken;
    const tokenHash = hashToken(req.body?.token);
    if (!(await pool.query(`SELECT 1 FROM admin_invites WHERE ${OPEN_INVITE}`, [tokenHash])).rows[0]) throw fail(410, EXPIRED);
    const passwordHash = await hashPassword(req.body.password);
    const client = await pool.connect();
    let user;
    try {
      await client.query("BEGIN");
      const invite = (await client.query(`UPDATE admin_invites SET used_at=NOW() WHERE ${OPEN_INVITE} RETURNING email, role`, [tokenHash])).rows[0];
      if (!invite) throw fail(410, EXPIRED);
      if ((await client.query("SELECT 1 FROM admin_users WHERE username=$1 AND email<>$2", [username, invite.email])).rows[0]) throw taken;
      // Also used when someone forgot their password, or was removed and invited again.
      user = (await client.query(`INSERT INTO admin_users (email, username, password_hash, role) VALUES ($1,$2,$3,$4)
        ON CONFLICT (email) DO UPDATE SET username=$2, password_hash=$3, active=TRUE, session_version=admin_users.session_version+1,
          role=CASE WHEN admin_users.active AND admin_users.role='owner' THEN 'owner' ELSE $4 END RETURNING *`, [invite.email, username, passwordHash, invite.role])).rows[0];
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505") throw taken;
      throw error;
    } finally {
      client.release();
    }
    recent.delete(Number(user.id));
    notify({ kind: "person", title: `${username} can now sign in`, body: `${user.email} · ${{ owner: "owner", staff: "helper", cashier: "cashier" }[user.role]}`, view: "settings", managersOnly: true, actor: user, loud: true });
    await signIn(res, user, 201);
  }));

  return { isAdmin, isManager, isOwner };
}
