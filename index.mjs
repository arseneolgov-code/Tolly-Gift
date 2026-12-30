import express from 'express';
import { Server } from 'socket.io';
import http from 'node:http';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BOT_TOKEN  = process.env.BOT_TOKEN || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:8080').replace(/\/$/, '');
const PORT       = Number(process.env.PORT || 8080);
const ADMIN_IDS  = new Set((process.env.ADMIN_IDS || '').split(',').filter(Boolean).map(Number));
const DEV_USER   = process.env.DEV_USER ? Number(process.env.DEV_USER) : null;
const START_BAL  = Number(process.env.START_BALANCE || 1000);

const db = new Database('tolly.sqlite');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_id INTEGER UNIQUE NOT NULL,
  username TEXT, first_name TEXT,
  balance_points INTEGER NOT NULL DEFAULT 0,
  ref_code TEXT UNIQUE NOT NULL, ref_by INTEGER,
  is_admin INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0,
  client_seed TEXT NOT NULL DEFAULT 'tolly', nonce INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, image TEXT,
  price_points INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS case_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  name TEXT NOT NULL, rarity TEXT NOT NULL DEFAULT 'common',
  weight INTEGER NOT NULL DEFAULT 1, price_points INTEGER NOT NULL DEFAULT 0,
  image TEXT
);
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  item_id INTEGER, name TEXT NOT NULL, rarity TEXT,
  price_points INTEGER NOT NULL DEFAULT 0, image TEXT,
  status TEXT NOT NULL DEFAULT 'owned', acquired_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS games_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, game TEXT NOT NULL, bet REAL NOT NULL, currency TEXT NOT NULL,
  payout REAL DEFAULT 0, multiplier REAL DEFAULT 0, result TEXT,
  server_seed TEXT, server_seed_hash TEXT, client_seed TEXT, nonce INTEGER,
  created_at INTEGER NOT NULL
);
`);

try { db.exec('ALTER TABLE case_items ADD COLUMN image TEXT'); } catch {}
try { db.exec('ALTER TABLE inventory ADD COLUMN image TEXT'); } catch {}

(function seedCases() {
  if (db.prepare('SELECT COUNT(*) c FROM cases').get().c > 0) return;
  const cases = [
    ['free24','Free 24h','🎁',0],['free','Free','🆓',10],['farm','Farm','🌾',50],
    ['winter','Winter','❄️',100],['hell','Hell','🔥',150],['heaven','Heaven','😇',200],
    ['movie','Movie','🎬',250],['telegram','Telegram','✈️',300],['space','Space','🚀',400],
    ['18plus','18+','🔞',450],['money','Money','💰',500],['pepe','Pepe','🐸',550],
    ['black','Black','⚫',750],['onyx','Onyx Black','🖤',1000],['arm','Arm','💪',1100],
    ['heart','Heart','❤️',1200],['oscar','Oscar','🏆',1300],['fortune','Fortune','🍀',1400],
    ['ring','Ring','💍',1500],['gem','Gem','💎',1700],['magic','Magic','🪄',1800],
    ['peach','Peach','🍑',1900],['snoop','Snoop','🎤',2000],['kitty','Kitty','🐱',2200],
    ['cap','Cap','🧢',2400],['epic','Epic','🥇',2600],['vip','VIP','👑',5000],['elite','Elite','⭐',10000]
  ];
  const rarities = [['common',81,0.2,'📦'],['rare',15,0.8,'🔷'],['epic',4,3,'⭐'],['legendary',1,10,'🏆'],['mythic',1,50,'💎']];
  const ic = db.prepare('INSERT INTO cases (slug, name, image, price_points, is_active) VALUES (?, ?, ?, ?, 1)');
  const ii = db.prepare('INSERT INTO case_items (case_id, name, rarity, weight, price_points, image) VALUES (?, ?, ?, ?, ?, ?)');
  for (const [slug, name, emoji, price] of cases) {
    const cid = ic.run(slug, name, emoji, price).lastInsertRowid;
    for (const [rarity, weight, mult, rEmoji] of rarities) {
      for (let i = 1; i <= 3; i++) {
        ii.run(cid, name + ' ' + rarity + ' #' + i, rarity, weight, Math.max(1, Math.floor(price * mult)), rEmoji);
      }
    }
  }
  console.log('Seeded ' + cases.length + ' cases x 15 items');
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

function verifyInitData(initData) {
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
    const refCode = crypto.randomBytes(4).toString('hex');
    let refBy = null;
    if (startParam && startParam.indexOf('ref_') === 0) {
      const ref = db.prepare('SELECT id FROM users WHERE ref_code = ?').get(startParam.slice(4));
      if (ref) refBy = ref.id;
    }
    const info = db.prepare('INSERT INTO users (tg_id, username, first_name, ref_code, ref_by, balance_points, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(tg.id, tg.username || null, tg.first_name || null, refCode, refBy, START_BAL, isAdmin, now());
    row = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    console.log('New user #' + row.id + ' @' + (tg.username || tg.id));
  } else {
    db.prepare('UPDATE users SET username = ?, first_name = ?, is_admin = ? WHERE id = ?')
      .run(tg.username || null, tg.first_name || null, isAdmin, row.id);
    row = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
  }
  return row;
}

function authMiddleware(req, res, next) {
  if (DEV_USER) { req.user = upsertUser({ id: DEV_USER, username: 'dev', first_name: 'Dev' }); return next(); }
  const v = verifyInitData(req.header('x-telegram-init-data') || '');
  if (!v) return res.status(401).json({ error: 'unauthorized' });
  req.user = upsertUser(v.user, v.startParam);
  if (req.user.banned) return res.status(403).json({ error: 'banned' });
  next();
}

function adminOnly(req, res, next) {
  if (!req.user || (!req.user.is_admin && !DEV_USER)) return res.status(403).json({ error: 'admin_only' });
  next();
}

function debitAndNonce(userId, amount) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u) throw new Error('user_not_found');
  if (u.balance_points < amount) throw new Error('insufficient_balance');
  const nonce = u.nonce + 1;
  db.prepare('UPDATE users SET balance_points = balance_points - ?, nonce = ? WHERE id = ?').run(amount, nonce, userId);
  return { clientSeed: u.client_seed, nonce };
}
const credit = (userId, amount) =>
  db.prepare('UPDATE users SET balance_points = balance_points + ? WHERE id = ?').run(amount, userId);

function openCase(userId, slug) {
  const c = db.prepare('SELECT * FROM cases WHERE slug = ? AND is_active = 1').get(slug);
  if (!c) throw new Error('case_not_found');
  const items = db.prepare('SELECT * FROM case_items WHERE case_id = ?').all(c.id);
  const { clientSeed, nonce } = debitAndNonce(userId, c.price_points);
  const seed = randSeed(), seedHash = hash(seed);
  const r = hmacFloat(seed, clientSeed, nonce);
  const win = weightedPick(items, r);
  const reel = [];
  for (let i = 0; i < 60; i++) reel.push(i === 50 ? win : items[Math.floor(Math.random() * items.length)]);
  db.prepare('INSERT INTO inventory (user_id, item_id, name, rarity, price_points, image, acquired_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, win.id, win.name, win.rarity, win.price_points, win.image || '📦', now());
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'case', c.price_points, 'points', 0, 0, JSON.stringify({ slug, item: win.name, rarity: win.rarity }), seed, seedHash, clientSeed, nonce, now());
  return { item: win, reel, rollIndex: 50, serverSeed: seed, serverSeedHash: seedHash };
}

function playDice(userId, bet, target) {
  if (target < 2 || target > 98) throw new Error('bad_target');
  const { clientSeed, nonce } = debitAndNonce(userId, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const roll = Math.floor(hmacFloat(seed, clientSeed, nonce) * 10000) / 100;
  const win = roll < target;
  const mult = win ? 97 / target : 0;
  const payout = win ? bet * mult : 0;
  if (payout) credit(userId, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'dice', bet, 'points', payout, mult, JSON.stringify({ target, roll, win }), seed, seedHash, clientSeed, nonce, now());
  return { roll, win, multiplier: mult, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const PLINKO = { easy: [5.6,2.1,1.1,1,0.5,1,1.1,2.1,5.6], medium: [13,3,1.3,0.7,0.4,0.7,1.3,3,13], hard: [29,4,1.5,0.3,0.2,0.3,1.5,4,29] };
function playPlinko(userId, bet, risk) {
  const table = PLINKO[risk]; if (!table) throw new Error('bad_risk');
  const { clientSeed, nonce } = debitAndNonce(userId, bet);
  const seed = randSeed(), seedHash = hash(seed);
  let pos = 0; const pathArr = [];
  for (let i = 0; i < 8; i++) { const bit = hmacInt(seed, clientSeed, nonce * 100 + i, 2); pathArr.push(bit); pos += bit; }
  const mult = table[pos], payout = bet * mult;
  credit(userId, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'plinko', bet, 'points', payout, mult, JSON.stringify({ risk, pos }), seed, seedHash, clientSeed, nonce, now());
  return { pos, path: pathArr, mult, payout, serverSeed: seed, serverSeedHash: seedHash };
}

function playUpgrade(userId, bet, targetMult) {
  if (targetMult < 1.1 || targetMult > 100) throw new Error('bad_mult');
  const { clientSeed, nonce } = debitAndNonce(userId, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const chance = 0.97 / targetMult;
  const roll = hmacFloat(seed, clientSeed, nonce);
  const win = roll < chance, payout = win ? bet * targetMult : 0;
  if (payout) credit(userId, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'upgrade', bet, 'points', payout, win ? targetMult : 0, JSON.stringify({ targetMult, roll, win }), seed, seedHash, clientSeed, nonce, now());
  return { win, roll, chance, multiplier: win ? targetMult : 0, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const CRAFTS = { safe: { mult: 3, chance: 0.97 / 3 }, normal: { mult: 5, chance: 0.97 / 5 }, risky: { mult: 100, chance: 0.97 / 100 } };
function playCrafts(userId, bet, mode, slot) {
  const cfg = CRAFTS[mode]; if (!cfg) throw new Error('bad_mode');
  const s = Number(slot); if (isNaN(s) || s < 0 || s > 8) throw new Error('bad_slot');
  const { clientSeed, nonce } = debitAndNonce(userId, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const winningSlot = hmacInt(seed, clientSeed, nonce, 9);
  const win = s === winningSlot, payout = win ? bet * cfg.mult : 0;
  if (payout) credit(userId, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'crafts', bet, 'points', payout, win ? cfg.mult : 0, JSON.stringify({ mode, slot: s, winningSlot, win }), seed, seedHash, clientSeed, nonce, now());
  return { win, slot: s, winningSlot, multiplier: win ? cfg.mult : 0, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const RACE_CHARS = ['Ice','Fire','Shadow','Storm','Leaf','Bolt'];
function playRace(userId, bet, character) {
  if (RACE_CHARS.indexOf(character) === -1) throw new Error('bad_character');
  const { clientSeed, nonce } = debitAndNonce(userId, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const order = RACE_CHARS.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = hmacInt(seed, clientSeed, nonce * 10 + i, i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const winner = order[0];
  const win = winner === character, mult = win ? 5.5 : 0;
  const payout = win ? bet * mult : 0;
  if (payout) credit(userId, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'race', bet, 'points', payout, mult, JSON.stringify({ character, winner, order }), seed, seedHash, clientSeed, nonce, now());
  return { winner, order, win, multiplier: mult, payout, serverSeed: seed, serverSeedHash: seedHash };
}

const minesSessions = new Map();
function minesMult(mines, opened) {
  if (opened === 0) return 1;
  const safe = 25 - mines; let prob = 1;
  for (let i = 0; i < opened; i++) prob *= (safe - i) / (25 - i);
  return Math.floor((0.97 / prob) * 100) / 100;
}
function minesStart(userId, bet, minesCount) {
  const m = Number(minesCount);
  if (m < 3 || m > 24) throw new Error('bad_mines');
  const { clientSeed, nonce } = debitAndNonce(userId, bet);
  const seed = randSeed(), seedHash = hash(seed);
  const positions = Array.from({ length: 25 }, (_, i) => i);
  for (let i = 24; i > 0; i--) {
    const j = hmacInt(seed, clientSeed, nonce * 100 + i, i + 1);
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }
  const mineSet = positions.slice(0, m);
  const id = crypto.randomBytes(8).toString('hex');
  minesSessions.set(id, { id, userId, bet, mines: m, mineSet, opened: [], seed, seedHash, clientSeed, nonce, active: true });
  return { id, mines: m, bet };
}
function minesOpen(userId, id, cell) {
  const s = minesSessions.get(id);
  if (!s || s.userId !== userId || !s.active) throw new Error('session_not_found');
  if (s.opened.indexOf(cell) !== -1) throw new Error('already_opened');
  if (s.mineSet.indexOf(cell) !== -1) {
    s.active = false;
    db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(userId, 'mines', s.bet, 'points', 0, 0, JSON.stringify({ boom: true, cell, mines: s.mines }), s.seed, s.seedHash, s.clientSeed, s.nonce, now());
    minesSessions.delete(id);
    return { boom: true, cell, mineSet: s.mineSet, payout: 0 };
  }
  s.opened.push(cell);
  const mult = minesMult(s.mines, s.opened.length);
  const payout = s.bet * mult;
  if (s.opened.length === 25 - s.mines) {
    s.active = false;
    credit(userId, payout);
    db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(userId, 'mines', s.bet, 'points', payout, mult, JSON.stringify({ win: true, auto: true }), s.seed, s.seedHash, s.clientSeed, s.nonce, now());
    minesSessions.delete(id);
    return { safe: true, cell, multiplier: mult, payout, autoCashout: true };
  }
  return { safe: true, cell, multiplier: mult, nextPayout: payout };
}
function minesCashout(userId, id) {
  const s = minesSessions.get(id);
  if (!s || s.userId !== userId || !s.active) throw new Error('session_not_found');
  if (!s.opened.length) throw new Error('nothing_opened');
  s.active = false;
  const mult = minesMult(s.mines, s.opened.length);
  const payout = s.bet * mult;
  credit(userId, payout);
  db.prepare('INSERT INTO games_history (user_id, game, bet, currency, payout, multiplier, result, server_seed, server_seed_hash, client_seed, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, 'mines', s.bet, 'points', payout, mult, JSON.stringify({ win: true }), s.seed, s.seedHash, s.clientSeed, s.nonce, now());
  minesSessions.delete(id);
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

app.use('/api', (req, res, next) => req.path.indexOf('/public') === 0 ? next() : authMiddleware(req, res, next));

app.get('/api/me', (req, res) => res.json({ user: req.user }));
app.post('/api/faucet', (req, res) => {
  if (!DEV_USER) return res.status(403).json({ error: 'only_dev_mode' });
  const amt = Number(req.body.amount || 1000);
  credit(req.user.id, amt);
  res.json({ ok: true, added: amt });
});
app.get('/api/cases/:slug/items', (req, res) => {
  const c = db.prepare('SELECT * FROM cases WHERE slug = ?').get(req.params.slug);
  if (!c) return res.status(404).json({ error: 'not_found' });
  res.json({ case: c, items: db.prepare('SELECT * FROM case_items WHERE case_id = ?').all(c.id) });
});
app.post('/api/cases/:slug/open', (req, res) => {
  try { res.json(openCase(req.user.id, req.params.slug)); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/games/dice', (req, res) => { try { res.json(playDice(req.user.id, +req.body.bet, +req.body.target)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/plinko', (req, res) => { try { res.json(playPlinko(req.user.id, +req.body.bet, req.body.risk)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/upgrade', (req, res) => { try { res.json(playUpgrade(req.user.id, +req.body.bet, +req.body.targetMult)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/crafts', (req, res) => { try { res.json(playCrafts(req.user.id, +req.body.bet, req.body.mode, +req.body.slot)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/race', (req, res) => { try { res.json(playRace(req.user.id, +req.body.bet, req.body.character)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/mines/start', (req, res) => { try { res.json(minesStart(req.user.id, +req.body.bet, +req.body.mines)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/mines/open', (req, res) => { try { res.json(minesOpen(req.user.id, req.body.id, +req.body.cell)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/games/mines/cashout', (req, res) => { try { res.json(minesCashout(req.user.id, req.body.id)); } catch (e) { res.status(400).json({ error: e.message }); } });

app.get('/api/inventory', (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM inventory WHERE user_id = ? ORDER BY id DESC').all(req.user.id) });
});
app.post('/api/inventory/:id/sell', (req, res) => {
  const item = db.prepare('SELECT * FROM inventory WHERE id = ? AND user_id = ? AND status = ?').get(req.params.id, req.user.id, 'owned');
  if (!item) return res.status(404).json({ error: 'not_found' });
  db.prepare('UPDATE inventory SET status = ? WHERE id = ?').run('sold', item.id);
  credit(req.user.id, item.price_points);
  res.json({ ok: true, amount: item.price_points });
});
app.get('/api/leaderboard', (_req, res) => {
  const rows = db.prepare('SELECT u.username, COALESCE(SUM(g.payout),0) won, COUNT(*) games FROM games_history g JOIN users u ON u.id = g.user_id GROUP BY g.user_id ORDER BY won DESC LIMIT 50').all();
  res.json({ rows });
});

// ---- ADMIN ----
app.get('/api/admin/cases', adminOnly, (_req, res) => {
  const cases = db.prepare('SELECT * FROM cases ORDER BY price_points').all();
  const items = db.prepare('SELECT * FROM case_items').all();
  res.json({ cases, items });
});
app.post('/api/admin/case-image', adminOnly, (req, res) => {
  const { type, id, image } = req.body;
  if (type === 'case') db.prepare('UPDATE cases SET image = ? WHERE id = ?').run(image || '📦', id);
  else if (type === 'item') db.prepare('UPDATE case_items SET image = ? WHERE id = ?').run(image || '📦', id);
  res.json({ ok: true });
});

// ---- ROCKET ----
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
let rocket = null, rocketHistory = [], rocketTimer = null;

function startWaiting() {
  if (rocketTimer) clearInterval(rocketTimer);
  const seed = randSeed();
  rocket = { phase: 'waiting', seed, seedHash: hash(seed), startAt: Date.now() + 5000, players: new Map() };
  io.emit('rocket:state', { phase: 'waiting', startAt: rocket.startAt, seedHash: rocket.seedHash, history: rocketHistory });
  rocketTimer = setTimeout(startRunning, 5000);
}
function startRunning() {
  if (!rocket) return;
  rocket.phase = 'running'; rocket.startedAt = Date.now();
  const u = hmacFloat(rocket.seed, 'rocket', 0);
  rocket.crashPoint = u < 0.03 ? 1 : Math.floor((0.97 / (1 - u)) * 100) / 100;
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
  io.emit('rocket:crash', { crashPoint: cp, seed: rocket.seed });
  rocketHistory = [cp].concat(rocketHistory).slice(0, 30);
  rocket = null;
  rocketTimer = setTimeout(startWaiting, 3000);
}
function doCashout(p, mult) {
  if (p.cashedAt) return;
  p.cashedAt = mult;
  const payout = p.bet * mult;
  credit(p.userId, payout);
  io.emit('rocket:player-cashed', { userId: p.userId, mult, payout });
}

io.on('connection', (socket) => {
  let user = null;
  if (DEV_USER) user = upsertUser({ id: DEV_USER, username: 'dev' });
  else { const v = verifyInitData(socket.handshake.auth && socket.handshake.auth.initData || ''); if (v) user = upsertUser(v.user, v.startParam); }
  if (!user) return socket.disconnect(true);

  socket.on('rocket:bet', (data) => {
    if (!rocket || rocket.phase !== 'waiting') return socket.emit('rocket:error', 'waiting_phase');
    if (rocket.players.has(user.id)) return socket.emit('rocket:error', 'already_bet');
    const amt = Number(data && data.amount);
    if (!amt || amt < 1) return socket.emit('rocket:error', 'bad_amount');
    try { debitAndNonce(user.id, amt); } catch (e) { return socket.emit('rocket:error', e.message); }
    rocket.players.set(user.id, { userId: user.id, username: user.username || 'Игрок ' + user.id, bet: amt, cashedAt: null, autoCashout: data.autoCashout || null });
    io.emit('rocket:player-joined', { userId: user.id, username: user.username || 'Игрок ' + user.id, amount: amt });
  });
  socket.on('rocket:cashout', () => {
    if (!rocket || rocket.phase !== 'running') return;
    const p = rocket.players.get(user.id);
    if (!p || p.cashedAt) return;
    const elapsed = (Date.now() - rocket.startedAt) / 1000;
    doCashout(p, Math.max(1, Math.exp(0.06 * elapsed)));
  });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (BOT_TOKEN) {
  try {
    const { Bot } = await import('grammy');
    const bot = new Bot(BOT_TOKEN);
    bot.command('start', async (ctx) => {
      const payload = ctx.match ? ctx.match.toString() : '';
      const url = PUBLIC_URL + (payload ? '?startapp=' + encodeURIComponent(payload) : '');
      await ctx.reply('🎁 Tolly Gift', { reply_markup: { inline_keyboard: [[{ text: '🚀 Открыть Tolly Gift', web_app: { url } }]] } });
    });
    bot.start({ onStart: () => console.log('Bot started') });
  } catch (e) { console.error('Bot failed:', e.message); }
}

startWaiting();
server.listen(PORT, '0.0.0.0', () => {
  console.log('Tolly Gift running on port ' + PORT);
  console.log(DEV_USER ? 'Dev mode — user ' + DEV_USER : 'Telegram mode');
});
