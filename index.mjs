import express from 'express';
import { Server } from 'socket.io';
import http from 'node:http';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:8080').replace(/\/$/, '');
const PORT = Number(process.env.PORT || 8080);
const ADMIN_IDS = new Set((process.env.ADMIN_IDS || '').split(',').filter(Boolean).map(Number));
const FREE24_CHANNEL = process.env.FREE24_CHANNEL || '@TollyWorlds';
const FREE24_REFS = Number(process.env.FREE24_REFS || 3);
const FREE24_ADMIN_TG = Number(process.env.FREE24_ADMIN_TG || 0) || Array.from(ADMIN_IDS)[0] || 0;
const DEV_TG_ID = Number(process.env.DEV_TG_ID || 0);
const START_BAL_POINTS = Number(process.env.START_BALANCE || 1000);
const START_BAL_STARS = Number(process.env.START_STARS || 0);
const WHEEL_COOLDOWN = Number(process.env.WHEEL_COOLDOWN_HOURS || 4) * 3600;
const REF_BONUS_PCT = Number(process.env.REF_BONUS_PCT || 5);

const db = new Database('tolly.sqlite');
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id INTEGER UNIQUE NOT NULL,
  username TEXT, first_name TEXT,
  balance_points INTEGER NOT NULL DEFAULT 0, balance_stars INTEGER NOT NULL DEFAULT 0,
  ref_code TEXT UNIQUE NOT NULL, ref_by INTEGER,
  is_admin INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0,
  client_seed TEXT NOT NULL DEFAULT 'tolly', nonce INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, image TEXT,
  price_points INTEGER NOT NULL DEFAULT 0, price_stars INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS case_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id),
  name TEXT NOT NULL, rarity TEXT NOT NULL DEFAULT 'common', weight INTEGER NOT NULL DEFAULT 1,
  price_points INTEGER NOT NULL DEFAULT 0, price_stars INTEGER NOT NULL DEFAULT 0, image TEXT
);
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  item_id INTEGER, name TEXT NOT NULL, rarity TEXT,
  price_points INTEGER NOT NULL DEFAULT 0, price_stars INTEGER NOT NULL DEFAULT 0, image TEXT,
  status TEXT NOT NULL DEFAULT 'owned', acquired_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS games_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, game TEXT NOT NULL,
  bet REAL NOT NULL, currency TEXT NOT NULL, payout REAL DEFAULT 0, multiplier REAL DEFAULT 0,
  result TEXT, server_seed TEXT, server_seed_hash TEXT, client_seed TEXT, nonce INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL,
  currency TEXT NOT NULL, amount REAL NOT NULL, meta TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS case_rigs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL, user_id INTEGER,
  forced_item_id INTEGER, weights_json TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS deposit_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  method TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'stars',
  amount REAL NOT NULL, note TEXT, tx_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_id INTEGER, created_at INTEGER NOT NULL, processed_at INTEGER
);
CREATE TABLE IF NOT EXISTS promos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL,
  amount_stars INTEGER DEFAULT 0, amount_points INTEGER DEFAULT 0,
  max_uses INTEGER DEFAULT 0, uses INTEGER DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS promo_uses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL, UNIQUE(promo_id, user_id)
);
CREATE TABLE IF NOT EXISTS free24_withdraw_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, inventory_id INTEGER NOT NULL,
  item_name TEXT, rarity TEXT, status TEXT NOT NULL DEFAULT 'pending',
  admin_id INTEGER, note TEXT, created_at INTEGER NOT NULL, processed_at INTEGER
);
CREATE TABLE IF NOT EXISTS daily_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE,
  last_claim_at INTEGER NOT NULL DEFAULT 0, streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS wheel_spins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE,
  last_spin_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS battle_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE,
  case_id INTEGER NOT NULL, currency TEXT NOT NULL, bet INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS battles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL,
  player1_id INTEGER NOT NULL, player2_id INTEGER NOT NULL, winner_id INTEGER NOT NULL,
  item1_json TEXT, item2_json TEXT, currency TEXT NOT NULL, bet INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS author_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL,
  owner_user_id INTEGER NOT NULL, total_stars INTEGER NOT NULL DEFAULT 0,
  total_points INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mines_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  currency TEXT NOT NULL,
  bet INTEGER NOT NULL,
  mines INTEGER NOT NULL,
  mine_set TEXT NOT NULL,
  opened TEXT NOT NULL DEFAULT '[]',
  seed TEXT NOT NULL,
  seed_hash TEXT NOT NULL,
  client_seed TEXT NOT NULL,
  nonce INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rocket_bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  currency TEXT NOT NULL,
  bet INTEGER NOT NULL,
  auto_cashout REAL,
  cashed_at REAL,
  settled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rocket_bets_round ON rocket_bets(round_id);
CREATE INDEX IF NOT EXISTS idx_rocket_bets_settled ON rocket_bets(settled);
`);

try { db.exec('ALTER TABLE users ADD COLUMN balance_stars INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE cases ADD COLUMN price_stars INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE case_items ADD COLUMN price_stars INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE case_items ADD COLUMN image TEXT'); } catch {}
try { db.exec('ALTER TABLE inventory ADD COLUMN price_stars INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE inventory ADD COLUMN image TEXT'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN last_free24_at INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN author_code_changed_at INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN author_id INTEGER'); } catch {}
try { db.exec('ALTER TABLE inventory ADD COLUMN locked_reason TEXT'); } catch {}
try { db.exec('ALTER TABLE promos ADD COLUMN case_id INTEGER'); } catch {}
try { db.exec('ALTER TABLE promos ADD COLUMN item_id INTEGER'); } catch {}
try { db.exec('ALTER TABLE battle_queue ADD COLUMN nonce INTEGER'); } catch {}

try { db.exec("UPDATE cases SET image = '/images/cases/' || slug || '.png' WHERE image IS NULL OR (image NOT LIKE '/%' AND image NOT LIKE 'http%')"); } catch {}
try { db.exec("UPDATE case_items SET image = '/images/items/' || COALESCE(rarity,'common') || '.png' WHERE image IS NULL OR (image NOT LIKE '/%' AND image NOT LIKE 'http%')"); } catch {}
try { db.exec("UPDATE inventory SET image = '/images/items/' || COALESCE(rarity,'common') || '.png' WHERE image IS NULL OR (image NOT LIKE '/%' AND image NOT LIKE 'http%')"); } catch {}

(function seedCases() {
  if (db.prepare('SELECT COUNT(*) c FROM cases').get().c > 0) return;
  const cases = [
    ['free24','Free 24h',0],['free','Free',10],['farm','Farm',50],['winter','Winter',100],
    ['hell','Hell',150],['heaven','Heaven',200],['movie','Movie',250],['telegram','Telegram',300],
    ['space','Space',400],['18plus','18+',450],['money','Money',500],['pepe','Pepe',550],
    ['black','Black',750],['onyx','Onyx Black',1000],['arm','Arm',1100],['heart','Heart',1200],
    ['oscar','Oscar',1300],['fortune','Fortune',1400],['ring','Ring',1500],['gem','Gem',1700],
    ['magic','Magic',1800],['peach','Peach',1900],['snoop','Snoop',2000],['kitty','Kitty',2200],
    ['cap','Cap',2400],['epic','Epic',2600],['vip','VIP',5000],['elite','Elite',10000]
  ];
  const rarities = [['common',81,0.2],['rare',15,0.8],['epic',4,3],['legendary',1,10],['mythic',1,50]];
  const ic = db.prepare('INSERT INTO cases (slug, name, image, price_points, price_stars, is_active) VALUES (?, ?, ?, ?, ?, 1)');
  const ii = db.prepare('INSERT INTO case_items (case_id, name, rarity, weight, price_points, price_stars, image) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const [slug, name, price] of cases) {
    const stars = Math.max(0, Math.round(price / 10));
    const cid = ic.run(slug, name, '/images/cases/' + slug + '.png', price, stars).lastInsertRowid;
    for (const [rarity, weight, mult] of rarities) {
      for (let i = 1; i <= 3; i++) {
        const pp = Math.max(1, Math.floor(price * mult));
        ii.run(cid, name + ' ' + rarity + ' #' + i, rarity, weight, pp, Math.max(0, Math.round(pp / 10)), '/images/items/' + rarity + '.png');
      }
    }
  }
})();

const now = () => Math.floor(Date.now() / 1000);
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const randSeed = () => crypto.randomBytes(32).toString('hex');
const hmacFloat = (seed, client, nonce) => {
  const h = crypto.createHmac('sha256', seed).update(client + ':' + nonce).digest('hex');
  return parseInt(h.slice(0, 13), 16) / Math.pow(2, 52);
};
const hmacInt = (seed, client, nonce, max) => Math.floor(hmacFloat(seed, client, nonce) * max);
const weightedPick = (items, r) => {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let acc = 0; const target = r * total;
  for (const it of items) { acc += it.weight; if (target < acc) return it; }
  return items[items.length - 1];
};

const validateBet = (bet) => {
  if (!Number.isFinite(bet) || !Number.isInteger(bet) || bet < 1) throw new Error('bad_bet');
};

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
function setSetting(key, val) {
  if (val === null || val === undefined) db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  else db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, String(val));
}

function verifyInitData(initData) {
  if ((!BOT_TOKEN || !initData) && DEV_TG_ID) {
    return { user: { id: DEV_TG_ID, username: 'dev', first_name: 'Dev' }, startParam: undefined };
  }
  if (!BOT_TOKEN || !initData) return null;
  const params = new URLSearchParams(initData);
  const h = params.get('hash'); if (!h) return null;
  params.delete('hash');
  const dcs = [...params.entries()].sort((a,b) => a[0].localeCompare(b[0])).map(p => p[0] + '=' + p[1]).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
  const a = Buffer.from(calc, 'hex'), b = Buffer.from(h, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (Math.floor(Date.now() / 1000) - authDate > 86400) return null;
  const user = JSON.parse(params.get('user') || '{}');
  if (!user.id) return null;
  return { user, startParam: params.get('start_param') || undefined };
}

function upsertUser(tg, startParam) {
  let row = db.prepare('SELECT * FROM users WHERE tg_id = ?').get(tg.id);
  const isAdmin = ADMIN_IDS.has(tg.id) ? 1 : 0;
  if (!row) {
    let refCode = crypto.randomBytes(6).toString('hex');
    let tries = 0;
    while (db.prepare('SELECT 1 FROM users WHERE ref_code = ?').get(refCode) && tries < 5) {
      refCode = crypto.randomBytes(6).toString('hex');
      tries++;
    }
    let refBy = null;
    if (startParam && startParam.indexOf('ref_') === 0) {
      const ref = db.prepare('SELECT id FROM users WHERE ref_code = ?').get(startParam.slice(4));
      if (ref) refBy = ref.id;
    }
    const info = db.prepare('INSERT INTO users (tg_id, username, first_name, ref_code, ref_by, balance_points, balance_stars, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(tg.id, tg.username || null, tg.first_name || null, refCode, refBy, START_BAL_POINTS, START_BAL_STARS, isAdmin, now());
    row = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  } else {
    db.prepare('UPDATE users SET username = ?, first_name = ?, is_admin = ? WHERE id = ?')
      .run(tg.username || null, tg.first_name || null, isAdmin, row.id);
    row = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
  }
  return row;
}

function authMiddleware(req, res, next) {
  const v = verifyInitData(req.header('x-telegram-init-data') || '');
  if (!v) return res.status(401).json({ error: 'unauthorized' });
  req.user = upsertUser(v.user, v.startParam);
  if (req.user.banned) return res.status(403).json({ error: 'banned' });
  next();
}
function adminOnly(req, res, next) {
  if (!req.user || !req.user.is_admin) return res.status(403).json({ error: 'admin_only' });
  next();
}
const authAdmin = adminOnly;
const authUser = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  next();
};

function notifyUser(userId, event, data) {
  const set = userSockets.get(userId);
  if (set) for (const s of set) { try { s.emit(event, data); } catch(e) {} }
}
function notifyAll(event, data) {
  try { io.emit(event, data); } catch(e) {}
}
function pushBalance(userId) {
  try {
    const f = db.prepare('SELECT balance_stars, balance_points FROM users WHERE id = ?').get(userId);
    if (f) notifyUser(userId, 'balance:update', { stars: f.balance_stars, points: f.balance_points });
  } catch(e) {}
}

function debitAndNonce(userId, currency, amount) {
  if (!Number.isFinite(amount) || amount < 0) throw new Error('bad_amount');
  const col = currency === 'stars' ? 'balance_stars' : 'balance_points';
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u) throw new Error('user_not_found');
  if ((u[col] || 0) < amount) throw new Error('insufficient_balance');
  const nonce = u.nonce + 1;
  db.prepare('UPDATE users SET ' + col + ' = ' + col + ' - ?, nonce = ? WHERE id = ?').run(amount, nonce, userId);
  pushBalance(userId);
  return { clientSeed: u.client_seed, nonce };
}

// [FIX #5] Все кредиты — целые числа
function credit(userId, currency, amount) {
  const col = currency === 'stars' ? 'balance_stars' : 'balance_points';
  const amt = Math.floor(Number(amount)) || 0;
  if (amt <= 0) return;
  db.prepare('UPDATE users SET ' + col + ' = MAX(0, ' + col + ' + ?) WHERE id = ?').run(amt, userId);
  pushBalance(userId);
}

// ============ STARTUP RECOVERY ============
function recoverOnStartup() {
  try {
    // Stale battle_queue rows without nonce (migration) — refund & drop
    const staleQueue = db.prepare('SELECT * FROM battle_queue WHERE nonce IS NULL').all();
    for (const q of staleQueue) {
      try { credit(q.user_id, q.currency, q.bet); } catch(e) {}
      db.prepare('DELETE FROM battle_queue WHERE id = ?').run(q.id);
    }
    if (staleQueue.length) console.log('[startup] refunded ' + staleQueue.length + ' stale battle queue');

    // Mines: refund at current multiplier
    const activeMines = db.prepare('SELECT * FROM mines_sessions WHERE active = 1').all();
    for (const r of activeMines) {
      try {
        const opened = JSON.parse(r.opened || '[]');
        const mult = minesMult(r.mines, opened.length);
        const payout = Math.floor(r.bet * mult);
        credit(r.user_id, r.currency, payout);
      } catch(e) {}
      db.prepare('UPDATE mines_sessions SET active = 0 WHERE id = ?').run(r.id);
    }
    if (activeMines.length) console.log('[startup] refunded ' + activeMines.length + ' mines sessions');

    // Rocket: refund uncashed bets, mark all settled
    const uncashed = db.prepare('SELECT * FROM rocket_bets WHERE settled = 0 AND cashed_at IS NULL').all();
    for (const r of uncashed) {
      try { credit(r.user_id, r.currency, r.bet); } catch(e) {}
    }
    db.prepare('UPDATE rocket_bets SET settled = 1 WHERE settled = 0').run();
    if (uncashed.length) console.log('[startup] refunded ' + uncashed.length + ' rocket bets');
  } catch(e) { console.error('[startup recovery]', e.message); }
}

// ============ DAILY / WHEEL / CONTRACT / BATTLE / PROMO / REF ============
const DAILY_DAY = 86400;
const DAILY_RESET_AFTER = 2 * DAILY_DAY;
const DAILY_BASE = [
  { points: 500, stars: 0 }, { points: 750, stars: 0 }, { points: 1000, stars: 0 },
  { points: 1500, stars: 0 }, { points: 2000, stars: 0 }, { points: 3000, stars: 0 },
  { points: 5000, stars: 5 }
];
function dailyStreakMult(streak) { if (streak >= 30) return 5; if (streak >= 7) return 2; return 1; }
function dailyRewardFor(streak) {
  const idx = (streak - 1) % 7;
  const base = DAILY_BASE[idx];
  const mult = dailyStreakMult(streak);
  return { points: Math.floor(base.points * mult), stars: Math.floor(base.stars * mult), mult, day: idx + 1 };
}
function ensureDailyRow(userId) {
  let r = db.prepare('SELECT * FROM daily_claims WHERE user_id = ?').get(userId);
  if (!r) {
    db.prepare('INSERT INTO daily_claims (user_id, last_claim_at, streak, best_streak, created_at) VALUES (?,0,0,0,?)').run(userId, now());
    r = db.prepare('SELECT * FROM daily_claims WHERE user_id = ?').get(userId);
  }
  return r;
}

const WHEEL_SEGMENTS = [
  { label: '50 pts',   type: 'points', amount: 50,   weight: 25 },
  { label: '100 pts',  type: 'points', amount: 100,  weight: 20 },
  { label: '200 pts',  type: 'points', amount: 200,  weight: 15 },
  { label: '500 pts',  type: 'points', amount: 500,  weight: 12 },
  { label: '1000 pts', type: 'points', amount: 1000, weight: 8  },
  { label: '1 Star',   type: 'stars',  amount: 1,    weight: 10 },
  { label: '5 Stars',  type: 'stars',  amount: 5,    weight: 5  },
  { label: 'Rare skin',type: 'skin',   amount: 0,    weight: 3  },
  { label: 'Nothing',  type: 'none',   amount: 0,    weight: 2  }
];
function ensureWheelRow(userId) {
  let r = db.prepare('SELECT * FROM wheel_spins WHERE user_id = ?').get(userId);
  if (!r) {
    db.prepare('INSERT INTO wheel_spins (user_id, last_spin_at, created_at) VALUES (?,0,?)').run(userId, now());
    r = db.prepare('SELECT * FROM wheel_spins WHERE user_id = ?').get(userId);
  }
  return r;
}

function contractCreate(userId, itemIds) {
  if (!Array.isArray(itemIds) || itemIds.length < 2 || itemIds.length > 10) throw new Error('bad_items_count');
  let totalValue = 0;
  const consumed = [];
  for (const id of itemIds) {
    const it = db.prepare("SELECT * FROM inventory WHERE id = ? AND user_id = ? AND status = 'owned'").get(Number(id), userId);
    if (!it) throw new Error('item_not_owned');
    if (it.locked_reason) throw new Error('item_locked');
    consumed.push(it);
    totalValue += it.price_points || 0;
  }
  if (totalValue <= 0) throw new Error('no_value');
  const pool = db.prepare('SELECT * FROM case_items WHERE price_points BETWEEN ? AND ?')
    .all(Math.floor(totalValue * 0.4), Math.ceil(totalValue * 2.2));
  if (!pool.length) throw new Error('no_pool_items');
  const weighted = pool.map(it => {
    const ratio = (it.price_points || 1) / totalValue;
    const w = ratio <= 0.5 ? 8 : ratio <= 1 ? 4 : ratio <= 1.5 ? 2 : 1;
    return Object.assign({}, it, { weight: w });
  });
  const chosen = weightedPick(weighted, Math.random());
  for (const it of consumed) db.prepare("UPDATE inventory SET status = 'consumed' WHERE id = ?").run(it.id);
  db.prepare("INSERT INTO inventory (user_id, item_id, name, rarity, price_points, price_stars, image, status, acquired_at) VALUES (?,?,?,?,?,?,?,'owned',?)")
    .run(userId, chosen.id, chosen.name, chosen.rarity, chosen.price_points, chosen.price_stars || 0, chosen.image, now());
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(userId, 'contract', totalValue, 'points', chosen.price_points, chosen.price_points / totalValue,
         JSON.stringify({ inputCount: consumed.length, chosen: chosen.name }), now());
  return { chosen, totalValue };
}

// [FIX #3 + #4] Battle: provably-fair HMAC + payout = сумма предметов
function battleJoin(userId, caseSlug, currency, bet) {
  currency = currency === 'stars' ? 'stars' : 'points';
  const c = db.prepare('SELECT * FROM cases WHERE slug = ? AND is_active = 1').get(caseSlug);
  if (!c) throw new Error('case_not_found');
  const price = currency === 'stars' ? c.price_stars : c.price_points;
  if (price !== Number(bet)) throw new Error('bet_mismatch');
  if (db.prepare('SELECT 1 FROM battle_queue WHERE user_id = ?').get(userId)) throw new Error('already_in_queue');

  const { clientSeed, nonce } = debitAndNonce(userId, currency, price);

  const opponent = db.prepare(
    'SELECT * FROM battle_queue WHERE case_id = ? AND currency = ? AND bet = ? AND user_id != ? ORDER BY id LIMIT 1'
  ).get(c.id, currency, price, userId);

  if (!opponent) {
    db.prepare('INSERT INTO battle_queue (user_id, case_id, currency, bet, nonce, created_at) VALUES (?,?,?,?,?,?)')
      .run(userId, c.id, currency, price, nonce, now());
    return { status: 'waiting' };
  }

  db.prepare('DELETE FROM battle_queue WHERE id = ?').run(opponent.id);

  const items = db.prepare('SELECT * FROM case_items WHERE case_id = ?').all(c.id);
  if (!items.length) { credit(userId, currency, price); throw new Error('empty_case'); }

  const p1 = opponent.user_id;
  const p2 = userId;
  const p1u = db.prepare('SELECT client_seed FROM users WHERE id = ?').get(p1);
  const p1ClientSeed = p1u.client_seed;
  const p1Nonce = opponent.nonce;
  const p2ClientSeed = clientSeed;
  const p2Nonce = nonce;

  const seed = randSeed(), seedHash = hash(seed);
  const r1 = hmacFloat(seed, p1ClientSeed + ':battle', p1Nonce);
  const r2 = hmacFloat(seed, p2ClientSeed + ':battle', p2Nonce);
  const item1 = weightedPick(items, r1);
  const item2 = weightedPick(items, r2);

  const winnerId = (item1.price_points >= item2.price_points) ? p2 : p1;

  for (const it of [item1, item2]) {
    db.prepare("INSERT INTO inventory (user_id, item_id, name, rarity, price_points, price_stars, image, status, acquired_at) VALUES (?,?,?,?,?,?,?,'owned',?)")
      .run(winnerId, it.id, it.name, it.rarity, it.price_points, it.price_stars || 0, it.image, now());
  }

  // [FIX #4] Payout = сумма значений предметов победителя в валюте ставки
  const valueField = currency === 'stars' ? 'price_stars' : 'price_points';
  const winValue = Math.floor((item1[valueField] || 0) + (item2[valueField] || 0));
  const mult = price > 0 ? winValue / price : 0;

  const resultPayload = JSON.stringify({
    winnerId,
    serverSeed: seed, serverSeedHash: seedHash,
    item1: { name: item1.name, rarity: item1.rarity, price_points: item1.price_points, price_stars: item1.price_stars, image: item1.image },
    item2: { name: item2.name, rarity: item2.rarity, price_points: item2.price_points, price_stars: item2.price_stars, image: item2.image },
    p1: { clientSeed: p1ClientSeed, nonce: p1Nonce },
    p2: { clientSeed: p2ClientSeed, nonce: p2Nonce }
  });

  const bInfo = db.prepare(
    'INSERT INTO battles (case_id, player1_id, player2_id, winner_id, item1_json, item2_json, currency, bet, created_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).run(c.id, p1, p2, winnerId, JSON.stringify(item1), JSON.stringify(item2), currency, price, now());

  const resultJSON = JSON.stringify(Object.assign({ battleId: bInfo.lastInsertRowid }, JSON.parse(resultPayload)));

  for (const [uid, won, cs, n] of [[p1, winnerId === p1, p1ClientSeed, p1Nonce], [p2, winnerId === p2, p2ClientSeed, p2Nonce]]) {
    db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(uid, 'battle', price, currency, won ? winValue : 0, won ? mult : 0, resultJSON, seed, seedHash, cs, n, now());
  }

  notifyUser(p1, 'battle:matched', { battleId: bInfo.lastInsertRowid, winnerId, youWin: winnerId === p1, item1, item2, opponent: p2 });
  notifyUser(p2, 'battle:matched', { battleId: bInfo.lastInsertRowid, winnerId, youWin: winnerId === p2, item1, item2, opponent: p1 });
  pushBalance(p1); pushBalance(p2);
  return { status: 'matched', battleId: bInfo.lastInsertRowid, winnerId, youWin: winnerId === userId, item1, item2, winValue };
}

function checkAutoPromo(userId) {
  try {
    const opens = db.prepare("SELECT COUNT(*) c FROM games_history WHERE user_id = ? AND game = 'case'").get(userId).c;
    const milestone = [10, 25, 50, 100, 250, 500].find(m => m === opens);
    if (!milestone) return null;
    const key = 'auto_promo_' + userId + '_' + milestone;
    if (getSetting(key)) return null;
    setSetting(key, '1');
    const code = 'ACT' + userId + '_' + milestone + '_' + crypto.randomBytes(2).toString('hex').toUpperCase();
    const amount_points = milestone * 100;
    db.prepare('INSERT INTO promos (code, amount_points, max_uses, uses, active, created_at) VALUES (?,?,?,?,1,?)')
      .run(code, amount_points, 1, 0, now());
    notifyUser(userId, 'promo:issued', { code, amount: amount_points, milestone, message: 'Открыто ' + milestone + ' кейсов! Промокод на ' + amount_points + ' pts: ' + code });
    return { code, amount: amount_points };
  } catch(e) { console.error('[autoPromo]', e.message); return null; }
}

function creditReferralFromDeposit(userId, starsAmount) {
  if (!userId || !starsAmount || starsAmount <= 0) return;
  try {
    const u = db.prepare('SELECT ref_by FROM users WHERE id = ?').get(userId);
    if (!u || !u.ref_by) return;
    const bonus = Math.floor(Number(starsAmount) * REF_BONUS_PCT / 100);
    if (bonus <= 0) return;
    db.prepare('UPDATE users SET balance_stars = balance_stars + ? WHERE id = ?').run(bonus, u.ref_by);
    db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?,?,?,?,?,?)')
      .run(u.ref_by, 'ref_bonus', 'stars', bonus, JSON.stringify({ from_user: userId, deposit: starsAmount, pct: REF_BONUS_PCT }), now());
    pushBalance(u.ref_by);
  } catch(e) { console.error('[ref bonus]', e.message); }
}
// ============ END NEW ============

function openCase(userId, slug, currency) {
  currency = currency === 'stars' ? 'stars' : 'points';
  const c = db.prepare('SELECT * FROM cases WHERE slug = ? AND is_active = 1').get(slug);
  if (!c) throw new Error('case_not_found');
  const price = currency === 'stars' ? c.price_stars : c.price_points;
  if (!Number.isFinite(price) || price < 0) throw new Error('bad_price');
  let items = db.prepare('SELECT * FROM case_items WHERE case_id = ?').all(c.id);
  if (!items.length) throw new Error('empty_case');
  if (slug === 'free24') {
    const u = db.prepare('SELECT last_free24_at FROM users WHERE id = ?').get(userId);
    const nowSec = now();
    const last = (u && u.last_free24_at) || 0;
    if (last && nowSec - last < 86400) {
      const err = new Error('free24_cooldown');
      err.wait = 86400 - (nowSec - last);
      err.nextAt = last + 86400;
      throw err;
    }
  }
  const rig = db.prepare('SELECT * FROM case_rigs WHERE case_id = ? AND active = 1 AND (user_id = ? OR user_id IS NULL OR user_id = 0) ORDER BY user_id DESC LIMIT 1').get(c.id, userId);
  let win = null;
  if (rig) {
    if (rig.forced_item_id) {
      const forced = items.find(it => it.id === rig.forced_item_id);
      if (forced) win = forced;
    } else if (rig.weights_json) {
      let mult = {};
      try { mult = JSON.parse(rig.weights_json) || {}; } catch {}
      items = items.map(it => {
        const m = Number(mult[it.rarity]);
        return m > 0 ? Object.assign({}, it, { weight: Math.max(1, Math.round(it.weight * m)) }) : it;
      });
    }
  }
  const { clientSeed, nonce } = debitAndNonce(userId, currency, price);
  const seed = randSeed(), seedHash = hash(seed);
  const r = hmacFloat(seed, clientSeed, nonce);
  if (!win) win = weightedPick(items, r);
  const reel = [];
  for (let i = 0; i < 60; i++) reel.push(i === 50 ? win : items[Math.floor(Math.random() * items.length)]);
  const lockedReason = slug === 'free24' ? 'free24_conditions' : null;
  db.prepare('INSERT INTO inventory (user_id, item_id, name, rarity, price_points, price_stars, image, status, locked_reason, acquired_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, win.id, win.name, win.rarity, win.price_points, win.price_stars || 0, win.image || '/images/items/' + win.rarity + '.png', 'owned', lockedReason, now());
  if (slug === 'free24') db.prepare('UPDATE users SET last_free24_at = ? WHERE id = ?').run(now(), userId);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'case', price, currency, 0, 0, JSON.stringify({ slug, item: win.name, rarity: win.rarity, image: win.image, locked: !!lockedReason }), seed, seedHash, clientSeed, nonce, now());
  try {
    const uname = db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
    notifyAll('live:drop', { username: uname && uname.username, result: JSON.stringify({ slug, item: win.name, rarity: win.rarity, image: win.image }) });
  } catch(e) {}
  try { checkAutoPromo(userId); } catch(e) {}
  const isRareAnim = (win.rarity === 'mythic' || win.rarity === 'legendary') || Math.random() < 0.01;
  return { item: win, reel, rollIndex: 50, serverSeed: seed, serverSeedHash: seedHash, rareAnim: isRareAnim, locked: !!lockedReason };
}

// [FIX #5] Все payout через Math.floor
function playDice(userId, currency, bet, target) {
  validateBet(bet);
  if (!Number.isFinite(target) || target < 2 || target > 98) throw new Error('bad_target');
  const { clientSeed, nonce } = debitAndNonce(userId, currency, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const roll = Math.floor(hmacFloat(seed, clientSeed, nonce) * 10000) / 100;
  const win = roll < target;
  const mult = win ? 97 / target : 0;
  const payout = win ? Math.floor(bet * mult) : 0;
  if (payout) credit(userId, currency, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'dice', bet, currency, payout, mult, JSON.stringify({ target, roll, win }), seed, seedHash, clientSeed, nonce, now());
  return { roll, win, multiplier: mult, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const PLINKO = { easy: [5.6,2.1,1.1,1,0.5,1,1.1,2.1,5.6], medium: [13,3,1.3,0.7,0.4,0.7,1.3,3,13], hard: [29,4,1.5,0.3,0.2,0.3,1.5,4,29] };
function playPlinko(userId, currency, bet, risk) {
  validateBet(bet);
  const table = PLINKO[risk]; if (!table) throw new Error('bad_risk');
  const { clientSeed, nonce } = debitAndNonce(userId, currency, bet);
  const seed = randSeed(), seedHash = hash(seed);
  let pos = 0; const pathArr = [];
  for (let i = 0; i < 8; i++) { const bit = hmacInt(seed, clientSeed, nonce * 100 + i, 2); pathArr.push(bit); pos += bit; }
  const mult = table[pos];
  const payout = Math.floor(bet * mult);
  credit(userId, currency, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'plinko', bet, currency, payout, mult, JSON.stringify({ risk, pos }), seed, seedHash, clientSeed, nonce, now());
  return { pos, path: pathArr, mult, payout, serverSeed: seed, serverSeedHash: seedHash };
}

function playUpgrade(userId, currency, bet, targetMult) {
  validateBet(bet);
  if (!Number.isFinite(targetMult) || targetMult < 1.1 || targetMult > 100) throw new Error('bad_mult');
  const { clientSeed, nonce } = debitAndNonce(userId, currency, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const chance = 0.97 / targetMult;
  const roll = hmacFloat(seed, clientSeed, nonce);
  const win = roll < chance;
  const payout = win ? Math.floor(bet * targetMult) : 0;
  if (payout) credit(userId, currency, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'upgrade', bet, currency, payout, win ? targetMult : 0, JSON.stringify({ targetMult, roll, win }), seed, seedHash, clientSeed, nonce, now());
  return { win, roll, chance, multiplier: win ? targetMult : 0, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const CRAFTS = { safe: { mult: 3, chance: 0.97 / 3 }, normal: { mult: 5, chance: 0.97 / 5 }, risky: { mult: 100, chance: 0.97 / 100 } };
function playCrafts(userId, currency, bet, mode, slot) {
  validateBet(bet);
  const cfg = CRAFTS[mode]; if (!cfg) throw new Error('bad_mode');
  const s = Number(slot); if (!Number.isInteger(s) || s < 0 || s > 8) throw new Error('bad_slot');
  const { clientSeed, nonce } = debitAndNonce(userId, currency, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const winningSlot = hmacInt(seed, clientSeed, nonce, 9);
  const win = s === winningSlot;
  const payout = win ? Math.floor(bet * cfg.mult) : 0;
  if (payout) credit(userId, currency, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'crafts', bet, currency, payout, win ? cfg.mult : 0, JSON.stringify({ mode, slot: s, winningSlot, win }), seed, seedHash, clientSeed, nonce, now());
  return { win, slot: s, winningSlot, multiplier: win ? cfg.mult : 0, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const RACE_CHARS = ['Ice','Fire','Shadow','Storm','Leaf','Bolt'];
function playRace(userId, currency, bet, character) {
  validateBet(bet);
  if (RACE_CHARS.indexOf(character) === -1) throw new Error('bad_character');
  const { clientSeed, nonce } = debitAndNonce(userId, currency, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const order = RACE_CHARS.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = hmacInt(seed, clientSeed, nonce * 10 + i, i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const winner = order[0];
  const win = winner === character, mult = win ? 5.5 : 0;
  const payout = win ? Math.floor(bet * mult) : 0;
  if (payout) credit(userId, currency, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'race', bet, currency, payout, mult, JSON.stringify({ character, winner, order }), seed, seedHash, clientSeed, nonce, now());
  return { winner, order, win, multiplier: mult, payout, serverSeed: seed, serverSeedHash: seedHash };
}

// [FIX #1] Mines → БД (переживают рестарт)
function minesMult(mines, opened) {
  if (opened === 0) return 1;
  const safe = 25 - mines; let prob = 1;
  for (let i = 0; i < opened; i++) prob *= (safe - i) / (25 - i);
  return Math.floor((0.97 / prob) * 100) / 100;
}
function minesStart(userId, currency, bet, minesCount) {
  validateBet(bet);
  const m = Number(minesCount);
  if (!Number.isInteger(m) || m < 3 || m > 24) throw new Error('bad_mines');
  const { clientSeed, nonce } = debitAndNonce(userId, currency, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const positions = Array.from({ length: 25 }, (_, i) => i);
  for (let i = 24; i > 0; i--) {
    const j = hmacInt(seed, clientSeed, nonce * 100 + i, i + 1);
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }
  const mineSet = positions.slice(0, m);
  const id = crypto.randomBytes(8).toString('hex');
  db.prepare('INSERT INTO mines_sessions (id, user_id, currency, bet, mines, mine_set, opened, seed, seed_hash, client_seed, nonce, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)')
    .run(id, userId, currency, bet, m, JSON.stringify(mineSet), '[]', seed, seedHash, clientSeed, nonce, now());
  return { id, mines: m, bet };
}
function minesOpen(userId, id, cell) {
  const row = db.prepare('SELECT * FROM mines_sessions WHERE id = ? AND user_id = ? AND active = 1').get(id, userId);
  if (!row) throw new Error('session_not_found');
  if (!Number.isInteger(cell) || cell < 0 || cell > 24) throw new Error('bad_cell');
  const opened = JSON.parse(row.opened || '[]');
  if (opened.indexOf(cell) !== -1) throw new Error('already_opened');
  const mineSet = JSON.parse(row.mine_set);
  if (mineSet.indexOf(cell) !== -1) {
    db.prepare('UPDATE mines_sessions SET active = 0 WHERE id = ?').run(id);
    db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(userId, 'mines', row.bet, row.currency, 0, 0, JSON.stringify({ boom: true, cell, mines: row.mines }), row.seed, row.seed_hash, row.client_seed, row.nonce, now());
    return { boom: true, cell, mineSet, payout: 0 };
  }
  opened.push(cell);
  const mult = minesMult(row.mines, opened.length);
  const payout = Math.floor(row.bet * mult);
  if (opened.length === 25 - row.mines) {
    db.prepare('UPDATE mines_sessions SET active = 0 WHERE id = ?').run(id);
    credit(userId, row.currency, payout);
    db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(userId, 'mines', row.bet, row.currency, payout, mult, JSON.stringify({ win: true, auto: true }), row.seed, row.seed_hash, row.client_seed, row.nonce, now());
    return { safe: true, cell, multiplier: mult, payout, autoCashout: true };
  }
  db.prepare('UPDATE mines_sessions SET opened = ? WHERE id = ?').run(JSON.stringify(opened), id);
  return { safe: true, cell, multiplier: mult, nextPayout: payout };
}
function minesCashout(userId, id) {
  const row = db.prepare('SELECT * FROM mines_sessions WHERE id = ? AND user_id = ? AND active = 1').get(id, userId);
  if (!row) throw new Error('session_not_found');
  const opened = JSON.parse(row.opened || '[]');
  if (!opened.length) throw new Error('nothing_opened');
  db.prepare('UPDATE mines_sessions SET active = 0 WHERE id = ?').run(id);
  const mult = minesMult(row.mines, opened.length);
  const payout = Math.floor(row.bet * mult);
  credit(userId, row.currency, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'mines', row.bet, row.currency, payout, mult, JSON.stringify({ win: true }), row.seed, row.seed_hash, row.client_seed, row.nonce, now());
  return { payout, multiplier: mult };
}

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/public/cases', (_req, res) => {
  res.json({ cases: db.prepare('SELECT * FROM cases WHERE is_active = 1 ORDER BY price_points').all() });
});
app.get('/api/public/live-drops', (_req, res) => {
  const drops = db.prepare("SELECT g.created_at, g.result, u.username FROM games_history g JOIN users u ON u.id = g.user_id WHERE g.game = 'case' ORDER BY g.id DESC LIMIT 20").all();
  res.json({ drops });
});
app.get('/api/public/wallets', (_req, res) => {
  res.json({ ton: getSetting('wallet_ton') || '', gram: getSetting('wallet_gram') || '', crypto: getSetting('wallet_crypto') || '' });
});

app.use('/api', (req, res, next) => req.path.indexOf('/public') === 0 ? next() : authMiddleware(req, res, next));

app.get('/api/me', (req, res) => res.json({ user: req.user }));
app.get('/api/items', (_req, res) => {
  const items = db.prepare('SELECT ci.*, c.slug AS case_slug FROM case_items ci JOIN cases c ON c.id = ci.case_id WHERE ci.price_points > 0 ORDER BY ci.id DESC').all();
  res.json({ items });
});
app.get('/api/cases/:slug/items', (req, res) => {
  const c = db.prepare('SELECT * FROM cases WHERE slug = ?').get(req.params.slug);
  if (!c) return res.status(404).json({ error: 'not_found' });
  res.json({ case: c, items: db.prepare('SELECT * FROM case_items WHERE case_id = ?').all(c.id) });
});
app.post('/api/cases/:slug/open', (req, res) => {
  try { res.json(openCase(req.user.id, req.params.slug, req.body.currency)); }
  catch (e) {
    if (e.message === 'free24_cooldown') return res.status(429).json({ error: 'free24_cooldown', wait: e.wait, nextAt: e.nextAt });
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/games/dice', (req, res) => { try { res.json(playDice(req.user.id, req.body.currency, +req.body.bet, +req.body.target)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/plinko', (req, res) => { try { res.json(playPlinko(req.user.id, req.body.currency, +req.body.bet, req.body.risk)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/upgrade', (req, res) => { try { res.json(playUpgrade(req.user.id, req.body.currency, +req.body.bet, +req.body.targetMult)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/crafts', (req, res) => { try { res.json(playCrafts(req.user.id, req.body.currency, +req.body.bet, req.body.mode, +req.body.slot)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/race', (req, res) => { try { res.json(playRace(req.user.id, req.body.currency, +req.body.bet, req.body.character)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/mines/start', (req, res) => { try { res.json(minesStart(req.user.id, req.body.currency, +req.body.bet, +req.body.mines)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/mines/open', (req, res) => { try { res.json(minesOpen(req.user.id, req.body.id, +req.body.cell)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/mines/cashout', (req, res) => { try { res.json(minesCashout(req.user.id, req.body.id)); } catch (e) { res.status(400).json({ error: e.message }); } });

app.post('/api/games/upgrade-v2', (req, res) => {
  try {
    const userId = req.user.id;
    const targetItemId = Number(req.body.targetItemId);
    const itemIds = Array.isArray(req.body.itemIds) ? req.body.itemIds.map(Number).filter(Boolean) : [];
    const balAmt = Math.max(0, Math.floor(Number(req.body.balanceAmount) || 0));
    const currency = req.body.balanceCurrency === 'stars' ? 'stars' : 'points';
    const target = db.prepare('SELECT * FROM case_items WHERE id = ?').get(targetItemId);
    if (!target) return res.status(400).json({ error: 'target_not_found' });
    const targetValue = target.price_points || 0;
    if (targetValue <= 0) return res.status(400).json({ error: 'target_no_price' });
    let itemsValue = 0;
    const ownedItems = [];
    for (const id of itemIds) {
      const it = db.prepare('SELECT * FROM inventory WHERE id = ? AND user_id = ? AND status = ?').get(id, userId, 'owned');
      if (!it) return res.status(400).json({ error: 'item_not_owned' });
      if (it.locked_reason === 'free24_conditions') return res.status(400).json({ error: 'item_locked_free24' });
      ownedItems.push(it);
      itemsValue += it.price_points || 0;
    }
    const balInPoints = currency === 'stars' ? balAmt * 10 : balAmt;
    const totalValue = itemsValue + balInPoints;
    if (totalValue <= 0) return res.status(400).json({ error: 'no_value' });
    const chance = Math.min(0.95, totalValue / targetValue);
    const { clientSeed, nonce } = debitAndNonce(userId, currency, balAmt);
    for (const it of ownedItems) db.prepare('UPDATE inventory SET status = ? WHERE id = ?').run('upgraded', it.id);
    const seed = randSeed(), seedHash = hash(seed);
    const roll = hmacFloat(seed, clientSeed, nonce);
    const win = roll < chance;
    if (win) {
      db.prepare('INSERT INTO inventory (user_id, item_id, name, rarity, price_points, price_stars, image, status, acquired_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(userId, target.id, target.name, target.rarity, target.price_points, target.price_stars || 0, target.image, 'owned', now());
    }
    db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(userId, 'upgrade-v2', totalValue, 'points', win ? targetValue : 0, win ? targetValue / totalValue : 0,
           JSON.stringify({ targetItemId, win, chance: +chance.toFixed(4), totalValue, targetValue }), seed, seedHash, clientSeed, nonce, now());
    res.json({ roll, win, target, chance, totalValue, targetValue });
  } catch(e) { res.status(400).json({ error: e.message }); }
});

app.get('/api/inventory', (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM inventory WHERE user_id = ? ORDER BY id DESC').all(req.user.id) });
});
app.post('/api/inventory/:id/sell', (req, res) => {
  const item = db.prepare('SELECT * FROM inventory WHERE id = ? AND user_id = ? AND status = ?').get(req.params.id, req.user.id, 'owned');
  if (!item) return res.status(404).json({ error: 'not_found' });
  if (item.locked_reason === 'free24_conditions') return res.status(400).json({ error: 'item_locked_free24' });
  db.prepare('UPDATE inventory SET status = ? WHERE id = ?').run('sold', item.id);
  const currency = req.body.currency === 'stars' ? 'stars' : 'points';
  const amt = Math.floor(currency === 'stars' ? (item.price_stars || 0) : item.price_points);
  credit(req.user.id, currency, amt);
  res.json({ ok: true, amount: amt, currency });
});
app.get('/api/leaderboard', (_req, res) => {
  const rows = db.prepare('SELECT u.username, COALESCE(SUM(g.payout),0) won, COUNT(*) games FROM games_history g JOIN users u ON u.id = g.user_id GROUP BY g.user_id ORDER BY won DESC LIMIT 50').all();
  res.json({ rows });
});

let bot = null;
app.post('/api/stars/invoice', async (req, res) => {
  try {
    if (!bot) return res.status(400).json({ error: 'bot_not_configured' });
    const amount = Math.max(1, Math.floor(Number(req.body.amount) || 0));
    if (amount < 1 || amount > 100000) return res.status(400).json({ error: 'bad_amount' });
    const payload = JSON.stringify({ userId: req.user.id, amount, ts: Date.now() });
    const link = await bot.api.createInvoiceLink('Tolly Gift Stars', 'Пополнение баланса на ' + amount + ' Stars', payload, '', 'XTR', [{ label: amount + ' Stars', amount: amount }]);
    res.json({ link });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/deposit/request', (req, res) => {
  const method = String(req.body.method || '').toLowerCase();
  const amount = Number(req.body.amount);
  const note = String(req.body.note || '').slice(0, 200);
  if (!['ton','gram','crypto'].includes(method)) return res.status(400).json({ error: 'bad_method' });
  if (!(amount > 0)) return res.status(400).json({ error: 'bad_amount' });
  const info = db.prepare('INSERT INTO deposit_requests (user_id, method, currency, amount, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.id, method, 'stars', amount, note || null, 'pending', now());
  res.json({ ok: true, id: info.lastInsertRowid });
});
app.get('/api/deposit/mine', (req, res) => {
  const rows = db.prepare('SELECT * FROM deposit_requests WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id);
  res.json({ rows });
});

app.post('/api/promo/redeem', (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'empty' });
  const p = db.prepare('SELECT * FROM promos WHERE code = ? AND active = 1').get(code);
  if (!p) return res.status(404).json({ error: 'not_found' });
  if (p.max_uses > 0 && p.uses >= p.max_uses) return res.status(400).json({ error: 'limit_reached' });
  if (p.expires_at && p.expires_at < now()) return res.status(400).json({ error: 'expired' });
  const used = db.prepare('SELECT 1 FROM promo_uses WHERE promo_id = ? AND user_id = ?').get(p.id, req.user.id);
  if (used) return res.status(400).json({ error: 'already_used' });
  db.prepare('INSERT INTO promo_uses (promo_id, user_id, created_at) VALUES (?, ?, ?)').run(p.id, req.user.id, now());
  db.prepare('UPDATE promos SET uses = uses + 1 WHERE id = ?').run(p.id);
  if (p.amount_stars > 0) credit(req.user.id, 'stars', p.amount_stars);
  if (p.amount_points > 0) credit(req.user.id, 'points', p.amount_points);
  db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.id, 'promo', 'stars', p.amount_stars || 0, JSON.stringify({ code: p.code, points: p.amount_points || 0 }), now());
  res.json({ ok: true, stars: p.amount_stars, points: p.amount_points });
});

app.get('/api/profile/stats', (req, res) => {
  const userId = req.user.id;
  const totalGames = db.prepare('SELECT COUNT(*) c FROM games_history WHERE user_id = ?').get(userId).c;
  const casesOpened = db.prepare("SELECT COUNT(*) c FROM games_history WHERE user_id = ? AND game = 'case'").get(userId).c;
  const wag = db.prepare('SELECT COALESCE(SUM(bet),0) s FROM games_history WHERE user_id = ?').get(userId).s;
  const won = db.prepare('SELECT COALESCE(SUM(payout),0) s FROM games_history WHERE user_id = ?').get(userId).s;
  const bestDropRow = db.prepare("SELECT result, created_at FROM games_history WHERE user_id = ? AND game = 'case' ORDER BY id DESC LIMIT 1").get(userId);
  let bestDrop = null;
  if (bestDropRow) {
    try {
      const info = JSON.parse(bestDropRow.result || '{}');
      const item = db.prepare('SELECT * FROM case_items WHERE name = ? LIMIT 1').get(info.item);
      bestDrop = item || { name: info.item, rarity: info.rarity, image: info.image, price_points: 0, price_stars: 0 };
    } catch(e) {}
  }
  const bestUpgradeRow = db.prepare("SELECT bet, currency, payout, multiplier, created_at FROM games_history WHERE user_id = ? AND multiplier > 1 ORDER BY multiplier DESC LIMIT 1").get(userId);
  res.json({ totalGames, casesOpened, totalWagered: wag, totalWon: won, createdAt: req.user.created_at, bestDrop, bestUpgrade: bestUpgradeRow || null });
});

app.get('/api/admin/overview', adminOnly, (req, res) => {
  const users = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  const stars = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE type='deposit' AND currency='stars'").get().s;
  const pending = db.prepare("SELECT COUNT(*) c FROM deposit_requests WHERE status='pending'").get().c;
  const cases = db.prepare("SELECT COUNT(*) c FROM cases").get().c;
  const promos = db.prepare("SELECT COUNT(*) c FROM promos WHERE active=1").get().c;
  res.json({ users, starsDeposited: stars, pendingDeposits: pending, cases, promos });
});
app.get('/api/admin/users', adminOnly, (req, res) => {
  const q = '%' + (req.query.q || '') + '%';
  const users = db.prepare('SELECT id, tg_id, username, balance_stars, balance_points, is_admin, banned FROM users WHERE username LIKE ? OR CAST(tg_id AS TEXT) LIKE ? OR CAST(id AS TEXT) LIKE ? ORDER BY id DESC LIMIT 100').all(q, q, q);
  res.json({ users });
});
app.post('/api/admin/user-balance', adminOnly, (req, res) => {
  const { userId, currency, amount, mode } = req.body;
  const col = currency === 'stars' ? 'balance_stars' : 'balance_points';
  const amt = Math.floor(Number(amount)) || 0;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u) return res.status(404).json({ error: 'user_not_found' });
  if (mode === 'set') db.prepare('UPDATE users SET ' + col + ' = ? WHERE id = ?').run(Math.max(0, amt), userId);
  else db.prepare('UPDATE users SET ' + col + ' = MAX(0, ' + col + ' + ?) WHERE id = ?').run(amt, userId);
  db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(userId, 'admin_adjust', currency, amt, JSON.stringify({ mode }), now());
  pushBalance(userId);
  res.json({ ok: true });
});
app.get('/api/admin/cases-full', adminOnly, (req, res) => {
  const cases = db.prepare('SELECT * FROM cases ORDER BY id').all();
  const items = db.prepare('SELECT * FROM case_items ORDER BY case_id, id').all();
  res.json({ cases, items });
});
app.post('/api/admin/case-update', adminOnly, (req, res) => {
  const { id, name, price_stars, price_points, image, is_active } = req.body;
  const ps = price_stars != null ? Math.max(0, Math.round(Number(price_stars) || 0)) : null;
  const pp = price_points != null ? Math.max(0, Math.round(Number(price_points) || 0)) : null;
  db.prepare('UPDATE cases SET name = COALESCE(?, name), price_stars = COALESCE(?, price_stars), price_points = COALESCE(?, price_points), image = COALESCE(?, image), is_active = COALESCE(?, is_active) WHERE id = ?')
    .run(name ?? null, ps, pp, image ?? null, is_active ?? null, id);
  res.json({ ok: true });
});
app.post('/api/admin/item-update', adminOnly, (req, res) => {
  const { id, name, weight, price_stars, price_points, image } = req.body;
  const w = weight != null ? Math.max(1, Math.round(Number(weight) || 1)) : null;
  const ps = price_stars != null ? Math.max(0, Math.round(Number(price_stars) || 0)) : null;
  const pp = price_points != null ? Math.max(0, Math.round(Number(price_points) || 0)) : null;
  db.prepare('UPDATE case_items SET name = COALESCE(?, name), weight = COALESCE(?, weight), price_stars = COALESCE(?, price_stars), price_points = COALESCE(?, price_points), image = COALESCE(?, image) WHERE id = ?')
    .run(name ?? null, w, ps, pp, image ?? null, id);
  res.json({ ok: true });
});
app.get('/api/admin/rigs', adminOnly, (req, res) => {
  const rigs = db.prepare('SELECT r.*, c.name as case_name, u.username as user_name, i.name as item_name FROM case_rigs r LEFT JOIN cases c ON c.id = r.case_id LEFT JOIN users u ON u.id = r.user_id LEFT JOIN case_items i ON i.id = r.forced_item_id ORDER BY r.id DESC LIMIT 100').all();
  const cases = db.prepare('SELECT id, slug, name FROM cases').all();
  const items = db.prepare('SELECT id, case_id, name, rarity FROM case_items').all();
  res.json({ rigs, cases, items });
});
app.post('/api/admin/case-rig', adminOnly, (req, res) => {
  const { case_id, user_id, forced_item_id, weights_json } = req.body;
  db.prepare('INSERT INTO case_rigs (case_id, user_id, forced_item_id, weights_json, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(case_id, user_id || null, forced_item_id || null, weights_json || null, now());
  res.json({ ok: true });
});
app.delete('/api/admin/case-rig/:id', adminOnly, (req, res) => {
  db.prepare('DELETE FROM case_rigs WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
app.get('/api/admin/rocket-force', adminOnly, (req, res) => { res.json({ crash: getSetting('rocket_force_crash') }); });
app.post('/api/admin/rocket-force', adminOnly, (req, res) => {
  const crash = req.body.crash;
  if (crash === null || crash === '' || crash === undefined) setSetting('rocket_force_crash', null);
  else setSetting('rocket_force_crash', Number(crash));
  res.json({ ok: true, crash: getSetting('rocket_force_crash') });
});
app.get('/api/admin/transactions', adminOnly, (req, res) => {
  const rows = db.prepare('SELECT t.*, u.username, u.tg_id FROM transactions t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.id DESC LIMIT 200').all();
  res.json({ rows });
});

app.get('/api/admin/deposits', adminOnly, (req, res) => {
  const status = req.query.status || '';
  let rows;
  if (status) rows = db.prepare('SELECT d.*, u.username, u.tg_id FROM deposit_requests d LEFT JOIN users u ON u.id = d.user_id WHERE d.status = ? ORDER BY d.id DESC LIMIT 200').all(status);
  else rows = db.prepare('SELECT d.*, u.username, u.tg_id FROM deposit_requests d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.id DESC LIMIT 200').all();
  res.json({ rows });
});
app.post('/api/admin/deposit/approve', adminOnly, (req, res) => {
  const { id, amount } = req.body;
  const d = db.prepare('SELECT * FROM deposit_requests WHERE id = ?').get(id);
  if (!d || d.status !== 'pending') return res.status(400).json({ error: 'not_pending' });
  const amt = Math.floor(amount != null && Number(amount) > 0 ? Number(amount) : d.amount);
  const r = db.prepare("UPDATE deposit_requests SET status='approved', admin_id=?, processed_at=?, amount=? WHERE id=? AND status='pending'")
    .run(req.user.id, now(), amt, id);
  if (r.changes === 0) return res.status(400).json({ error: 'not_pending' });
  credit(d.user_id, 'stars', amt);
  db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(d.user_id, 'deposit', 'stars', amt, JSON.stringify({ via: d.method, deposit_id: d.id }), now());
  try { creditAuthorFromDeposit(d.user_id, amt); } catch(e){ console.error('[deposit author bonus]', e); }
  try { creditReferralFromDeposit(d.user_id, amt); } catch(e){ console.error('[deposit ref bonus]', e); }
  res.json({ ok: true });
});
app.post('/api/admin/deposit/reject', adminOnly, (req, res) => {
  const { id } = req.body;
  const r = db.prepare("UPDATE deposit_requests SET status='rejected', admin_id=?, processed_at=? WHERE id=? AND status='pending'")
    .run(req.user.id, now(), id);
  if (r.changes === 0) return res.status(400).json({ error: 'not_pending' });
  res.json({ ok: true });
});

app.get('/api/admin/promos', adminOnly, (req, res) => { res.json({ rows: db.prepare('SELECT * FROM promos ORDER BY id DESC LIMIT 100').all() }); });
app.post('/api/admin/promo', adminOnly, (req, res) => {
  const { code, amount_stars, amount_points, max_uses, expires_at } = req.body;
  if (!code) return res.status(400).json({ error: 'bad_code' });
  try {
    db.prepare('INSERT INTO promos (code, amount_stars, amount_points, max_uses, active, expires_at, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
      .run(String(code).toUpperCase(), Math.floor(Number(amount_stars)||0), Math.floor(Number(amount_points)||0), Number(max_uses)||0, expires_at ? Number(expires_at) : null, now());
    res.json({ ok: true });
  } catch(e) { res.status(400).json({ error: 'exists' }); }
});
app.delete('/api/admin/promo/:id', adminOnly, (req, res) => {
  db.prepare('DELETE FROM promos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/wallets', adminOnly, (req, res) => {
  res.json({ ton: getSetting('wallet_ton')||'', gram: getSetting('wallet_gram')||'', crypto: getSetting('wallet_crypto')||'' });
});
app.post('/api/admin/wallet', adminOnly, (req, res) => {
  const { method, address } = req.body;
  if (!['ton','gram','crypto'].includes(method)) return res.status(400).json({ error: 'bad_method' });
  setSetting('wallet_' + method, String(address || ''));
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const userSockets = new Map();

let rocket = null, rocketHistory = [], rocketTimer = null;

function startWaiting() {
  if (rocketTimer) clearInterval(rocketTimer);
  const seed = randSeed();
  const roundId = crypto.randomBytes(8).toString('hex');
  rocket = { roundId, phase: 'waiting', seed, seedHash: hash(seed), startAt: Date.now() + 5000, players: new Map() };
  io.emit('rocket:state', { phase: 'waiting', startAt: rocket.startAt, seedHash: rocket.seedHash, history: rocketHistory });
  rocketTimer = setTimeout(startRunning, 5000);
}
function startRunning() {
  if (!rocket) return;
  rocket.phase = 'running'; rocket.startedAt = Date.now();
  const forced = getSetting('rocket_force_crash');
  let cp;
  if (forced && Number(forced) > 1) { cp = Number(forced); setSetting('rocket_force_crash', null); }
  else { const u = hmacFloat(rocket.seed, 'rocket', 0); cp = u < 0.03 ? 1 : Math.floor((0.97 / (1 - u)) * 100) / 100; }
  rocket.crashPoint = cp;
  io.emit('rocket:state', { phase: 'running', startedAt: rocket.startedAt });
  rocketTimer = setInterval(() => {
    if (!rocket || rocket.phase !== 'running') return;
    const elapsed = (Date.now() - rocket.startedAt) / 1000;
    const mult = Math.max(1, Math.exp(0.06 * elapsed));
    if (mult >= rocket.crashPoint) return crash();
    io.emit('rocket:tick', { multiplier: Math.floor(mult * 100) / 100, elapsed });
    for (const p of rocket.players.values()) {
      if (!p.cashedAt && p.autoCashout && mult >= p.autoCashout) doCashout(p, p.autoCashout);
    }
  }, 100);
}
function crash() {
  if (rocketTimer) clearInterval(rocketTimer);
  const cp = rocket.crashPoint;
  const roundId = rocket.roundId;
  io.emit('rocket:crash', { crashPoint: cp, seed: rocket.seed });
  rocketHistory = [cp].concat(rocketHistory).slice(0, 30);
  try { db.prepare('UPDATE rocket_bets SET settled = 1 WHERE round_id = ? AND settled = 0').run(roundId); } catch(e) {}
  rocket = null;
  rocketTimer = setTimeout(startWaiting, 3000);
}
function doCashout(p, mult) {
  if (p.cashedAt) return;
  p.cashedAt = mult;
  const payout = Math.floor(p.bet * mult);
  if (rocket) {
    try {
      db.prepare('UPDATE rocket_bets SET cashed_at = ? WHERE round_id = ? AND user_id = ? AND cashed_at IS NULL')
        .run(mult, rocket.roundId, p.userId);
    } catch(e) {}
  }
  credit(p.userId, p.currency, payout);
  io.emit('rocket:player-cashed', { userId: p.userId, mult, payout });
}

function getStats() {
  try {
    return {
      cases: db.prepare('SELECT COUNT(*) c FROM cases WHERE is_active = 1').get().c,
      drops: db.prepare("SELECT COUNT(*) c FROM games_history WHERE game = 'case'").get().c,
      players: db.prepare('SELECT COUNT(*) c FROM users').get().c,
      online: io.engine.clientsCount
    };
  } catch(e) { return null; }
}
setInterval(() => {
  const s = getStats();
  if (s) io.emit('stats', s);
}, 15000);

io.on('connection', (socket) => {
  let user = null;
  const v = verifyInitData(socket.handshake.auth && socket.handshake.auth.initData || '');
  if (v) user = upsertUser(v.user, v.startParam);
  if (!user) return socket.disconnect(true);
  socket.userId = user.id;
  if (!userSockets.has(user.id)) userSockets.set(user.id, new Set());
  userSockets.get(user.id).add(socket);
  socket.on('disconnect', () => {
    const set = userSockets.get(user.id);
    if (set) { set.delete(socket); if (!set.size) userSockets.delete(user.id); }
  });
  const st = getStats(); if (st) socket.emit('stats', st);
  if (rocket) {
    try { socket.emit('rocket:state', { phase: rocket.phase, startAt: rocket.startAt, startedAt: rocket.startedAt, seedHash: rocket.seedHash, history: rocketHistory }); } catch(e) {}
  }
  pushBalance(user.id);
  socket.on('rocket:bet', (data) => {
    if (!rocket || rocket.phase !== 'waiting') return socket.emit('rocket:error', 'waiting_phase');
    if (rocket.players.has(user.id)) return socket.emit('rocket:error', 'already_bet');
    const amt = Number(data && data.amount);
    const currency = data && data.currency === 'stars' ? 'stars' : 'points';
    if (!Number.isFinite(amt) || !Number.isInteger(amt) || amt < 1) return socket.emit('rocket:error', 'bad_amount');
    try { debitAndNonce(user.id, currency, amt); } catch (e) { return socket.emit('rocket:error', e.message); }
    try {
      db.prepare('INSERT INTO rocket_bets (round_id, user_id, currency, bet, auto_cashout, created_at) VALUES (?,?,?,?,?,?)')
        .run(rocket.roundId, user.id, currency, amt, data.autoCashout || null, now());
    } catch(e) { console.error('[rocket bet persist]', e.message); }
    rocket.players.set(user.id, { userId: user.id, username: user.username || 'Игрок ' + user.id, bet: amt, currency, cashedAt: null, autoCashout: data.autoCashout || null });
    io.emit('rocket:player-joined', { userId: user.id, username: user.username || 'Игрок ' + user.id, amount: amt });
  });
  socket.on('rocket:cashout', () => {
    if (!rocket || rocket.phase !== 'running') return;
    const p = rocket.players.get(user.id);
    if (!p || p.cashedAt) return;
    const elapsed = (Date.now() - rocket.startedAt) / 1000;
    doCashout(p, Math.max(1, Math.exp(0.06 * elapsed)));
  });
  socket.on('battle:ping', () => {
    const q = db.prepare('SELECT * FROM battle_queue WHERE user_id = ?').get(user.id);
    socket.emit('battle:queue', { inQueue: !!q, queue: q || null });
  });
});

if (BOT_TOKEN) {
  try {
    const { Bot } = await import('grammy');
    bot = new Bot(BOT_TOKEN);
    bot.command('start', async (ctx) => {
      const payload = ctx.match ? ctx.match.toString() : '';
      const url = PUBLIC_URL + (payload ? '?startapp=' + encodeURIComponent(payload) : '');
      await ctx.reply('Tolly Gift', { reply_markup: { inline_keyboard: [[{ text: 'Открыть Tolly Gift', web_app: { url } }]] } });
    });
    bot.on('callback_query:data', async (ctx) => {
      try {
        const data = ctx.callbackQuery.data || '';
        if (data.startsWith('fw_approve_')) {
          const reqId = Number(data.slice(11));
          const r = db.prepare('SELECT * FROM free24_withdraw_requests WHERE id = ?').get(reqId);
          if (r && r.status === 'pending') {
            db.prepare('UPDATE free24_withdraw_requests SET status = ?, processed_at = ? WHERE id = ?').run('approved', now(), reqId);
            db.prepare("UPDATE inventory SET status = 'withdrawn', locked_reason = NULL WHERE id = ?").run(r.inventory_id);
            const u = db.prepare('SELECT tg_id FROM users WHERE id = ?').get(r.user_id);
            if (u && bot) { try { await bot.api.sendMessage(u.tg_id, '✅ Заявка на вывод скина «' + r.item_name + '» одобрена. Скин отправлен.'); } catch {} }
          }
          await ctx.answerCallbackQuery({ text: 'Одобрено' });
          try { await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }); } catch {}
        } else if (data.startsWith('fw_reject_')) {
          const reqId = Number(data.slice(10));
          const r = db.prepare('SELECT * FROM free24_withdraw_requests WHERE id = ?').get(reqId);
          if (r && r.status === 'pending') {
            db.prepare('UPDATE free24_withdraw_requests SET status = ?, processed_at = ? WHERE id = ?').run('rejected', now(), reqId);
            const u = db.prepare('SELECT tg_id FROM users WHERE id = ?').get(r.user_id);
            if (u && bot) { try { await bot.api.sendMessage(u.tg_id, '❌ Заявка на вывод скина «' + r.item_name + '» отклонена.'); } catch {} }
          }
          await ctx.answerCallbackQuery({ text: 'Отклонено' });
          try { await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }); } catch {}
        } else { await ctx.answerCallbackQuery(); }
      } catch(e) { console.error('[cb]', e.message); try { await ctx.answerCallbackQuery({ text: 'Ошибка' }); } catch {} }
    });
    bot.on('pre_checkout_query', async (ctx) => { try { await ctx.answerPreCheckoutQuery(true); } catch (e) {} });
    bot.on('message:successful_payment', async (ctx) => {
      try {
        const sp = ctx.message.successful_payment;
        if (!sp || sp.currency !== 'XTR') return;
        let payload = {};
        try { payload = JSON.parse(sp.invoice_payload || '{}'); } catch {}
        const userId = Number(payload.userId);
        const amount = Number(sp.total_amount) || 0;
        if (!userId || amount <= 0) return;
        const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
        if (!u) return;
        credit(userId, 'stars', amount);
        db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(userId, 'deposit', 'stars', amount, JSON.stringify({ via: 'telegram_stars', charge_id: sp.telegram_payment_charge_id }), now());
        try { creditAuthorFromDeposit(userId, amount); } catch(e){ console.error('[stars author bonus]', e); }
        try { creditReferralFromDeposit(userId, amount); } catch(e){ console.error('[stars ref bonus]', e); }
        try { await bot.api.sendMessage(u.tg_id, 'Баланс пополнен на ' + amount + ' Stars'); } catch {}
      } catch (e) { console.error('payment error', e.message); }
    });
    bot.start({ onStart: () => console.log('Bot started') }).catch(e => console.error('Bot polling error:', e.message));
  } catch (e) { console.error('Bot failed:', e.message); }
}

function creditAuthorFromDeposit(userId, starsAmount){
  if (!userId || !starsAmount || starsAmount <= 0) return;
  try {
    const u = db.prepare('SELECT author_id FROM users WHERE id = ?').get(userId);
    if (!u || !u.author_id) return;
    const bonus = Math.floor(Number(starsAmount) * 0.05);
    if (bonus <= 0) return;
    db.prepare('UPDATE users SET balance_stars = balance_stars + ? WHERE id = ?').run(bonus, u.author_id);
    db.prepare('UPDATE author_codes SET total_stars = total_stars + ? WHERE owner_user_id = ?').run(bonus, u.author_id);
    db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?,?,?,?,?,?)')
      .run(u.author_id, 'author_bonus', 'stars', bonus, JSON.stringify({ from_user: userId, deposit: Number(starsAmount) }), now());
    pushBalance(u.author_id);
  } catch(e){ console.error('[author bonus]', e); }
}

app.get('/api/admin/promos-v2', authAdmin, (req, res) => {
  const rows = db.prepare(`SELECT p.*, c.name AS case_name FROM promos p LEFT JOIN cases c ON c.id = p.case_id ORDER BY p.id DESC`).all();
  res.json({ rows });
});
app.post('/api/admin/promo-v2', authAdmin, (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  const amount_stars  = Math.floor(Number(req.body.amount_stars))  || 0;
  const amount_points = Math.floor(Number(req.body.amount_points)) || 0;
  const max_uses      = Number(req.body.max_uses)      || 0;
  const case_id = req.body.case_id ? Number(req.body.case_id) : null;
  const item_id = req.body.item_id ? Number(req.body.item_id) : null;
  if (!code) return res.status(400).json({ error: 'empty_code' });
  try {
    db.prepare(`INSERT INTO promos (code, amount_stars, amount_points, max_uses, uses, active, case_id, item_id, created_at) VALUES (?,?,?,?,0,1,?,?,?)`)
      .run(code, amount_stars, amount_points, max_uses, case_id, item_id, now());
    res.json({ ok: true });
  } catch(e){ res.status(400).json({ error: 'code_exists' }); }
});
app.delete('/api/admin/promo-v2/:id', authAdmin, (req, res) => {
  db.prepare('DELETE FROM promos WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});
app.post('/api/promo/redeem-v2', authUser, (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'empty' });
  const promo = db.prepare('SELECT * FROM promos WHERE code = ? AND active = 1').get(code);
  if (!promo) return res.status(404).json({ error: 'not_found' });
  if (promo.max_uses > 0 && promo.uses >= promo.max_uses) return res.status(400).json({ error: 'limit_reached' });
  if (promo.expires_at && promo.expires_at < now()) return res.status(400).json({ error: 'expired' });
  if (db.prepare('SELECT 1 FROM promo_uses WHERE promo_id = ? AND user_id = ?').get(promo.id, req.user.id))
    return res.status(400).json({ error: 'already_used' });
  if (promo.amount_stars > 0) credit(req.user.id, 'stars', promo.amount_stars);
  if (promo.amount_points > 0) credit(req.user.id, 'points', promo.amount_points);
  let grantedItem = null;
  if (promo.case_id){
    const items = db.prepare('SELECT * FROM case_items WHERE case_id = ?').all(promo.case_id);
    if (items.length){
      let chosen = promo.item_id ? items.find(i => i.id === promo.item_id) : null;
      if (!chosen) chosen = weightedPick(items, Math.random());
      if (chosen){
        db.prepare(`INSERT INTO inventory (user_id, item_id, name, rarity, price_points, price_stars, image, status, acquired_at) VALUES (?,?,?,?,?,?,?,'owned',?)`)
          .run(req.user.id, chosen.id, chosen.name, chosen.rarity, chosen.price_points, chosen.price_stars, chosen.image, now());
        grantedItem = chosen;
      }
    }
  }
  db.prepare('INSERT INTO promo_uses (promo_id, user_id, created_at) VALUES (?,?,?)').run(promo.id, req.user.id, now());
  db.prepare('UPDATE promos SET uses = uses + 1 WHERE id = ?').run(promo.id);
  db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.id, 'promo', 'stars', promo.amount_stars || 0, JSON.stringify({ code: promo.code, points: promo.amount_points || 0, item: grantedItem ? grantedItem.name : null }), now());
  pushBalance(req.user.id);
  res.json({ ok: true, stars: promo.amount_stars, points: promo.amount_points, item: grantedItem });
});

app.get('/api/admin/author-codes', authAdmin, (req, res) => {
  const rows = db.prepare(`SELECT ac.*, u.username AS owner_username FROM author_codes ac LEFT JOIN users u ON u.id = ac.owner_user_id ORDER BY ac.id DESC`).all();
  res.json({ rows });
});
app.post('/api/admin/author-code', authAdmin, (req, res) => {
  const code  = String(req.body.code || '').trim().toUpperCase();
  const owner = Number(req.body.owner_user_id);
  if (!code || !owner) return res.status(400).json({ error: 'invalid' });
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(owner)) return res.status(400).json({ error: 'owner_not_found' });
  try {
    db.prepare('INSERT INTO author_codes (code, owner_user_id, created_at) VALUES (?,?,?)').run(code, owner, now());
    res.json({ ok: true });
  } catch(e){ res.status(400).json({ error: 'code_exists' }); }
});
app.delete('/api/admin/author-code/:id', authAdmin, (req, res) => {
  db.prepare('DELETE FROM author_codes WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});
app.post('/api/author-code/redeem', authUser, (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'empty' });
  const ac = db.prepare('SELECT * FROM author_codes WHERE code = ?').get(code);
  if (!ac) return res.status(404).json({ error: 'not_found' });
  if (ac.owner_user_id === req.user.id) return res.status(400).json({ error: 'self_code' });
  const me = db.prepare('SELECT author_id, author_code_changed_at FROM users WHERE id = ?').get(req.user.id);
  const nowSec = now();
  const DAY30 = 30 * 86400;
  if (me.author_id && me.author_code_changed_at && (nowSec - me.author_code_changed_at) < DAY30) {
    return res.status(400).json({ error: 'cooldown', wait: DAY30 - (nowSec - me.author_code_changed_at), nextAt: me.author_code_changed_at + DAY30 });
  }
  db.prepare('UPDATE users SET author_id = ?, author_code_changed_at = ? WHERE id = ?').run(ac.owner_user_id, nowSec, req.user.id);
  res.json({ ok: true, author_id: ac.owner_user_id });
});

app.get('/api/free24/status', authUser, (req, res) => {
  const userId = req.user.id;
  const u = db.prepare('SELECT last_free24_at FROM users WHERE id = ?').get(userId);
  const nowSec = now();
  const last = (u && u.last_free24_at) || 0;
  const wait = last ? Math.max(0, 86400 - (nowSec - last)) : 0;
  const refsCount = db.prepare('SELECT COUNT(*) c FROM users WHERE ref_by = ?').get(userId).c;
  const subscribed = !!getSetting('free24_subscribed_' + userId);
  const lockedItems = db.prepare("SELECT id, item_id, name, rarity, price_points, price_stars, image FROM inventory WHERE user_id = ? AND locked_reason = 'free24_conditions' AND status = 'owned'").all(userId);
  const pendingRequests = db.prepare("SELECT COUNT(*) c FROM free24_withdraw_requests WHERE user_id = ? AND status = 'pending'").get(userId).c;
  res.json({
    cooldown: { wait, nextAt: last ? last + 86400 : 0, last },
    conditions: { channel: { handle: FREE24_CHANNEL, subscribed }, refs: { required: FREE24_REFS, have: refsCount, ok: refsCount >= FREE24_REFS } },
    lockedItems, pendingRequests
  });
});
app.post('/api/free24/verify-subscription', authUser, async (req, res) => {
  try {
    if (DEV_TG_ID && req.user.tg_id === DEV_TG_ID) {
      setSetting('free24_subscribed_' + req.user.id, '1');
      return res.json({ ok: true, status: 'member', dev: true });
    }
    if (!bot) return res.status(400).json({ error: 'bot_not_configured' });
    const member = await bot.api.getChatMember(FREE24_CHANNEL, req.user.tg_id);
    const ok = ['creator', 'administrator', 'member'].includes(member.status);
    if (ok) setSetting('free24_subscribed_' + req.user.id, '1');
    else setSetting('free24_subscribed_' + req.user.id, null);
    res.json({ ok, status: member.status });
  } catch(e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/free24/my-requests', authUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM free24_withdraw_requests WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id);
  res.json({ rows });
});
app.post('/api/free24/request-withdraw', authUser, async (req, res) => {
  try {
    const userId = req.user.id;
    const invId = Number(req.body.inventoryId);
    const inv = db.prepare("SELECT * FROM inventory WHERE id = ? AND user_id = ? AND status = 'owned' AND locked_reason = 'free24_conditions'").get(invId, userId);
    if (!inv) return res.status(400).json({ error: 'not_locked_item' });
    const isDev = DEV_TG_ID && req.user.tg_id === DEV_TG_ID;
    let subscribed = false;
    if (isDev) subscribed = true;
    else if (bot) {
      try {
        const member = await bot.api.getChatMember(FREE24_CHANNEL, req.user.tg_id);
        subscribed = ['creator', 'administrator', 'member'].includes(member.status);
      } catch(e) { return res.status(400).json({ error: 'cannot_verify_subscription', message: e.message }); }
    }
    if (!subscribed) return res.status(400).json({ error: 'not_subscribed', channel: FREE24_CHANNEL });
    const refsCount = isDev ? FREE24_REFS : db.prepare('SELECT COUNT(*) c FROM users WHERE ref_by = ?').get(userId).c;
    if (refsCount < FREE24_REFS) return res.status(400).json({ error: 'not_enough_refs', have: refsCount, required: FREE24_REFS });
    const existing = db.prepare("SELECT id FROM free24_withdraw_requests WHERE inventory_id = ? AND status = 'pending'").get(invId);
    if (existing) return res.status(400).json({ error: 'already_requested' });
    const info = db.prepare('INSERT INTO free24_withdraw_requests (user_id, inventory_id, item_name, rarity, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, invId, inv.name, inv.rarity, 'pending', now());
    const reqId = info.lastInsertRowid;
    try {
      const refs = db.prepare('SELECT tg_id, username, first_name FROM users WHERE ref_by = ?').all(userId);
      const refsList = refs.length ? refs.map(r => '• ' + (r.username ? '@' + r.username : (r.first_name || '—')) + ' (tg_id: ' + r.tg_id + ')').join('\n') : '(нет)';
      const uname = req.user.username ? '@' + req.user.username : (req.user.first_name || '—') + ' (tg_id: ' + req.user.tg_id + ')';
      const msg = '📥 Заявка на вывод Free 24h\n\n👤 Юзер: ' + uname + '\n🎁 Скин: ' + inv.name + ' (' + inv.rarity + ')\n💰 Цена: ' + (inv.price_points || 0) + ' pts\n✅ Подписка на ' + FREE24_CHANNEL + ': подтверждена\n👥 Рефов: ' + refsCount + ' / ' + FREE24_REFS + '\n\nСписок рефов:\n' + refsList + '\n\nЗаявка #' + reqId;
      if (bot && FREE24_ADMIN_TG) {
        await bot.api.sendMessage(FREE24_ADMIN_TG, msg, { reply_markup: { inline_keyboard: [[
          { text: '✅ Одобрить (скин подарен)', callback_data: 'fw_approve_' + reqId },
          { text: '❌ Отклонить', callback_data: 'fw_reject_' + reqId }
        ]] } });
      }
    } catch(e) { console.error('[free24 notify admin]', e.message); }
    res.json({ ok: true, requestId: reqId });
  } catch(e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/admin/free24-requests', adminOnly, (req, res) => {
  const status = req.query.status || '';
  let rows;
  if (status) rows = db.prepare('SELECT r.*, u.username, u.tg_id FROM free24_withdraw_requests r LEFT JOIN users u ON u.id = r.user_id WHERE r.status = ? ORDER BY r.id DESC LIMIT 200').all(status);
  else rows = db.prepare('SELECT r.*, u.username, u.tg_id FROM free24_withdraw_requests r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.id DESC LIMIT 200').all();
  res.json({ rows });
});
app.post('/api/admin/free24/approve', adminOnly, async (req, res) => {
  const { requestId } = req.body;
  const r = db.prepare('SELECT * FROM free24_withdraw_requests WHERE id = ?').get(requestId);
  if (!r || r.status !== 'pending') return res.status(400).json({ error: 'not_pending' });
  const upd = db.prepare("UPDATE free24_withdraw_requests SET status='approved', admin_id=?, processed_at=? WHERE id=? AND status='pending'").run(req.user.id, now(), requestId);
  if (upd.changes === 0) return res.status(400).json({ error: 'not_pending' });
  db.prepare("UPDATE inventory SET status = 'withdrawn', locked_reason = NULL WHERE id = ?").run(r.inventory_id);
  try { const u = db.prepare('SELECT tg_id FROM users WHERE id = ?').get(r.user_id); if (bot && u) await bot.api.sendMessage(u.tg_id, '✅ Заявка на вывод скина «' + r.item_name + '» одобрена.'); } catch(e) {}
  res.json({ ok: true });
});
app.post('/api/admin/free24/reject', adminOnly, async (req, res) => {
  const { requestId, note } = req.body;
  const r = db.prepare('SELECT * FROM free24_withdraw_requests WHERE id = ?').get(requestId);
  if (!r || r.status !== 'pending') return res.status(400).json({ error: 'not_pending' });
  const upd = db.prepare("UPDATE free24_withdraw_requests SET status='rejected', admin_id=?, note=?, processed_at=? WHERE id=? AND status='pending'").run(req.user.id, note || null, now(), requestId);
  if (upd.changes === 0) return res.status(400).json({ error: 'not_pending' });
  try { const u = db.prepare('SELECT tg_id FROM users WHERE id = ?').get(r.user_id); if (bot && u) await bot.api.sendMessage(u.tg_id, '❌ Заявка на вывод скина «' + r.item_name + '» отклонена.' + (note ? '\nПричина: ' + note : '')); } catch(e) {}
  res.json({ ok: true });
});

// ============ NEW ENDPOINTS ============

app.get('/api/daily/status', (req, res) => {
  const r = ensureDailyRow(req.user.id);
  const nowSec = now();
  const canClaim = !r.last_claim_at || (nowSec - r.last_claim_at) >= DAILY_DAY;
  const wait = r.last_claim_at ? Math.max(0, DAILY_DAY - (nowSec - r.last_claim_at)) : 0;
  const nextStreak = r.last_claim_at && (nowSec - r.last_claim_at) > DAILY_RESET_AFTER ? 1 : (r.streak + 1);
  const preview = dailyRewardFor(nextStreak);
  res.json({ streak: r.streak, bestStreak: r.best_streak, canClaim, wait, nextAt: r.last_claim_at ? r.last_claim_at + DAILY_DAY : nowSec, preview });
});
app.post('/api/daily/claim', (req, res) => {
  const userId = req.user.id;
  const r = ensureDailyRow(userId);
  const nowSec = now();
  const since = r.last_claim_at ? nowSec - r.last_claim_at : Infinity;
  if (r.last_claim_at && since < DAILY_DAY) return res.status(429).json({ error: 'cooldown', wait: DAILY_DAY - since, nextAt: r.last_claim_at + DAILY_DAY });
  let newStreak = r.last_claim_at && since > DAILY_RESET_AFTER ? 1 : (r.streak + 1);
  const reward = dailyRewardFor(newStreak);
  db.prepare('UPDATE daily_claims SET last_claim_at = ?, streak = ?, best_streak = MAX(best_streak, ?) WHERE user_id = ?').run(nowSec, newStreak, newStreak, userId);
  if (reward.points > 0) credit(userId, 'points', reward.points);
  if (reward.stars > 0)  credit(userId, 'stars',  reward.stars);
  db.prepare('INSERT INTO transactions (user_id, type, currency, amount, meta, created_at) VALUES (?,?,?,?,?,?)')
    .run(userId, 'daily', 'points', reward.points, JSON.stringify({ streak: newStreak, mult: reward.mult, stars: reward.stars }), nowSec);
  res.json({ ok: true, streak: newStreak, bestStreak: Math.max(r.best_streak, newStreak), reward, nextAt: nowSec + DAILY_DAY });
});

app.get('/api/wheel/status', (req, res) => {
  const r = ensureWheelRow(req.user.id);
  const nowSec = now();
  const canSpin = !r.last_spin_at || (nowSec - r.last_spin_at) >= WHEEL_COOLDOWN;
  const wait = r.last_spin_at ? Math.max(0, WHEEL_COOLDOWN - (nowSec - r.last_spin_at)) : 0;
  res.json({ canSpin, wait, nextAt: r.last_spin_at ? r.last_spin_at + WHEEL_COOLDOWN : nowSec,
             segments: WHEEL_SEGMENTS.map(s => s.label), cooldownHours: WHEEL_COOLDOWN / 3600 });
});
app.post('/api/wheel/spin', (req, res) => {
  const userId = req.user.id;
  const r = ensureWheelRow(userId);
  const nowSec = now();
  if (r.last_spin_at && (nowSec - r.last_spin_at) < WHEEL_COOLDOWN) return res.status(429).json({ error: 'cooldown', wait: WHEEL_COOLDOWN - (nowSec - r.last_spin_at) });
  const u = db.prepare('SELECT nonce, client_seed FROM users WHERE id = ?').get(userId);
  const nonce = u.nonce + 1;
  db.prepare('UPDATE users SET nonce = ? WHERE id = ?').run(nonce, userId);
  const seed = randSeed(), seedHash = hash(seed);
  const roll = hmacFloat(seed, u.client_seed, nonce);
  const seg = weightedPick(WHEEL_SEGMENTS, roll);
  const segIndex = WHEEL_SEGMENTS.indexOf(seg);
  let granted = null;
  if (seg.type === 'points') { credit(userId, 'points', seg.amount); granted = { type: 'points', amount: seg.amount }; }
  else if (seg.type === 'stars') { credit(userId, 'stars', seg.amount); granted = { type: 'stars', amount: seg.amount }; }
  else if (seg.type === 'skin') {
    const items = db.prepare("SELECT * FROM case_items WHERE rarity IN ('epic','legendary','mythic')").all();
    if (items.length) {
      const chosen = weightedPick(items, Math.random());
      db.prepare("INSERT INTO inventory (user_id, item_id, name, rarity, price_points, price_stars, image, status, acquired_at) VALUES (?,?,?,?,?,?,?,'owned',?)")
        .run(userId, chosen.id, chosen.name, chosen.rarity, chosen.price_points, chosen.price_stars || 0, chosen.image, now());
      granted = { type: 'skin', item: chosen };
    }
  }
  db.prepare('UPDATE wheel_spins SET last_spin_at = ? WHERE user_id = ?').run(nowSec, userId);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(userId, 'wheel', 0, 'free', granted && granted.amount ? granted.amount : 0, 0,
         JSON.stringify({ segment: segIndex, label: seg.label, granted }), seed, seedHash, u.client_seed, nonce, nowSec);
  res.json({ ok: true, segment: segIndex, label: seg.label, granted, nextAt: nowSec + WHEEL_COOLDOWN });
});

app.post('/api/battle/join', (req, res) => {
  try { res.json(battleJoin(req.user.id, req.body.caseSlug, req.body.currency, req.body.bet)); }
  catch(e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/battle/leave', (req, res) => {
  const q = db.prepare('SELECT * FROM battle_queue WHERE user_id = ?').get(req.user.id);
  if (!q) return res.json({ ok: true });
  db.prepare('DELETE FROM battle_queue WHERE id = ?').run(q.id);
  try { credit(req.user.id, q.currency, q.bet); } catch(e) {}
  res.json({ ok: true, refunded: q.bet, currency: q.currency });
});
app.get('/api/battle/queue', (req, res) => {
  const q = db.prepare('SELECT * FROM battle_queue WHERE user_id = ?').get(req.user.id);
  res.json({ inQueue: !!q, queue: q || null });
});
app.get('/api/battle/history', (req, res) => {
  const rows = db.prepare('SELECT * FROM battles WHERE player1_id = ? OR player2_id = ? ORDER BY id DESC LIMIT 20').all(req.user.id, req.user.id);
  res.json({ rows });
});

app.post('/api/contracts/create', (req, res) => {
  try { res.json(contractCreate(req.user.id, req.body.itemIds)); }
  catch(e) { res.status(400).json({ error: e.message }); }
});

app.all('/api/*', (_req, res) => res.status(404).json({ error: 'not_found' }));

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

recoverOnStartup();
startWaiting();
server.listen(PORT, '0.0.0.0', () => {
  console.log('Tolly Gift running on port ' + PORT + ' [ALL FIXED 2025-04]');
});
