'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const PORT = Number(process.env.PORT) || 3027;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resolutions.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SESSION_COOKIE = 'atelier_2027_sid';
const MAX_BODY_BYTES = 32 * 1024;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

const ALLOWED_CATEGORIES = new Set([
  'Growth',
  'Health',
  'Career',
  'Creativity',
  'Travel',
  'Finance',
  'Kindness',
]);

const AVATAR_TONES = [
  '#c9a25e',
  '#9c89b8',
  '#6ea39f',
  '#c87d6b',
  '#7c94b8',
  '#b59d6d',
  '#8ca07a',
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const SEED_RESOLUTIONS = [
  {
    id: 'res-seed-1',
    authorName: 'Clara Vance',
    authorEmail: 'clara.vance@example.com',
    category: 'Growth',
    text: 'Read twenty-four books slowly, take handwritten margin notes in every one, and leave my phone outside the bedroom after ten.',
    createdAt: '2026-12-27T18:15:00.000Z',
    updatedAt: '2026-12-27T18:15:00.000Z',
    cheeredBy: ['julian.mercer@example.com', 'ananya.rao@example.com', 'mateo.silva@example.com'],
  },
  {
    id: 'res-seed-2',
    authorName: 'Julian Mercer',
    authorEmail: 'julian.mercer@example.com',
    category: 'Health',
    text: 'Walk at sunrise three mornings a week without headphones, notice the seasons change, and train steadily for my first half marathon in October.',
    createdAt: '2026-12-27T21:40:00.000Z',
    updatedAt: '2026-12-27T21:40:00.000Z',
    cheeredBy: ['clara.vance@example.com', 'elena.roberts@example.com'],
  },
  {
    id: 'res-seed-3',
    authorName: 'Ananya Rao',
    authorEmail: 'ananya.rao@example.com',
    category: 'Creativity',
    text: 'Publish one thoughtful essay every month and finish the ceramic tea set I promised myself I would throw before turning thirty.',
    createdAt: '2026-12-28T03:20:00.000Z',
    updatedAt: '2026-12-28T03:20:00.000Z',
    cheeredBy: ['clara.vance@example.com', 'julian.mercer@example.com', 'elena.roberts@example.com', 'mateo.silva@example.com'],
  },
  {
    id: 'res-seed-4',
    authorName: 'Mateo Silva',
    authorEmail: 'mateo.silva@example.com',
    category: 'Travel',
    text: 'Take the overnight train across Kyoto and Kanazawa with a single carry-on, sketch every quiet café, and learn fifty phrases of Japanese.',
    createdAt: '2026-12-28T05:45:00.000Z',
    updatedAt: '2026-12-28T05:45:00.000Z',
    cheeredBy: ['ananya.rao@example.com'],
  },
  {
    id: 'res-seed-5',
    authorName: 'Elena Roberts',
    authorEmail: 'elena.roberts@example.com',
    category: 'Kindness',
    text: 'Write twelve real letters on fountain-pen paper to the people who shaped me and host one unhurried candlelight dinner each month.',
    createdAt: '2026-12-28T07:10:00.000Z',
    updatedAt: '2026-12-28T07:10:00.000Z',
    cheeredBy: ['clara.vance@example.com', 'ananya.rao@example.com', 'mateo.silva@example.com'],
  },
];

// ---------------------------------------------------------------------------
// Storage helpers (atomic JSON writes)
// ---------------------------------------------------------------------------

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDataDir();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function loadResolutions() {
  ensureDataDir();
  if (!fs.existsSync(DATA_FILE)) {
    writeJsonAtomic(DATA_FILE, SEED_RESOLUTIONS);
    return structuredClone(SEED_RESOLUTIONS);
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch (err) {
    console.error('Failed to read resolutions.json, falling back to empty list:', err.message);
  }
  return [];
}

function loadSessions() {
  ensureDataDir();
  if (!fs.existsSync(SESSIONS_FILE)) {
    return new Map();
  }
  try {
    const raw = fs.readFileSync(SESSIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const map = new Map();
    for (const [token, session] of Object.entries(parsed)) {
      if (session && session.email && session.name && session.expiresAt > now) {
        map.set(token, session);
      }
    }
    return map;
  } catch (err) {
    console.error('Failed to read sessions.json, starting fresh:', err.message);
    return new Map();
  }
}

let resolutions = loadResolutions();
const sessions = loadSessions();

function saveResolutions() {
  writeJsonAtomic(DATA_FILE, resolutions);
}

function saveSessions() {
  const now = Date.now();
  const obj = {};
  for (const [token, session] of sessions.entries()) {
    if (session.expiresAt > now) {
      obj[token] = session;
    } else {
      sessions.delete(token);
    }
  }
  writeJsonAtomic(SESSIONS_FILE, obj);
}

// ---------------------------------------------------------------------------
// Domain & serialization helpers
// ---------------------------------------------------------------------------

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function normalizeName(name) {
  return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function getInitials(name) {
  const parts = normalizeName(name).split(' ').filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getAvatarTone(email) {
  const hash = crypto.createHash('sha256').update(normalizeEmail(email)).digest();
  return AVATAR_TONES[hash[0] % AVATAR_TONES.length];
}

function getAuthorKey(email) {
  return crypto.createHash('sha256').update(normalizeEmail(email)).digest('hex').slice(0, 12);
}

function publicUser(session) {
  if (!session) return null;
  return {
    name: session.name,
    email: session.email,
    initials: getInitials(session.name),
    tone: getAvatarTone(session.email),
    authorKey: getAuthorKey(session.email),
  };
}

function serializeResolution(item, viewerEmail = '') {
  const normalizedViewer = normalizeEmail(viewerEmail);
  const cheeredBy = Array.isArray(item.cheeredBy) ? item.cheeredBy : [];
  return {
    id: item.id,
    authorName: item.authorName,
    authorInitials: getInitials(item.authorName),
    authorTone: getAvatarTone(item.authorEmail),
    authorKey: getAuthorKey(item.authorEmail),
    category: ALLOWED_CATEGORIES.has(item.category) ? item.category : 'Growth',
    text: item.text,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt || item.createdAt,
    cheers: cheeredBy.length,
    isOwn: Boolean(normalizedViewer && normalizeEmail(item.authorEmail) === normalizedViewer),
    hasCheered: Boolean(normalizedViewer && cheeredBy.includes(normalizedViewer)),
  };
}

function computeStats(viewerEmail = '') {
  const normalizedViewer = normalizeEmail(viewerEmail);
  const uniqueAuthors = new Set();
  let totalCheers = 0;
  let yourPosts = 0;

  for (const item of resolutions) {
    uniqueAuthors.add(normalizeEmail(item.authorEmail));
    totalCheers += Array.isArray(item.cheeredBy) ? item.cheeredBy.length : 0;
    if (normalizedViewer && normalizeEmail(item.authorEmail) === normalizedViewer) {
      yourPosts += 1;
    }
  }

  return {
    totalPosts: resolutions.length,
    uniqueAuthors: uniqueAuthors.size,
    totalCheers,
    yourPosts,
    viewers: sseClients.size,
  };
}

function sortResolutionsNewestFirst(list) {
  return [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

// ---------------------------------------------------------------------------
// HTTP & Cookie helpers
// ---------------------------------------------------------------------------

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getSessionFromReq(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    saveSessions();
    return null;
  }
  return { token, session };
}

function setSessionCookie(res, token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
  );
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Live SSE broadcasting
// ---------------------------------------------------------------------------

/** @type {Set<{ res: http.ServerResponse, email: string }>} */
const sseClients = new Set();

function sendSseEvent(res, eventName, data) {
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcastResolutionEvent(eventName, item, extra = {}) {
  for (const client of sseClients) {
    try {
      const payload = {
        ...extra,
        stats: computeStats(client.email),
      };
      if (item) {
        payload.resolution = serializeResolution(item, client.email);
      }
      sendSseEvent(client.res, eventName, payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastPresence() {
  for (const client of sseClients) {
    try {
      sendSseEvent(client.res, 'presence', {
        viewers: sseClients.size,
        stats: computeStats(client.email),
      });
    } catch {
      sseClients.delete(client);
    }
  }
}

// Keep SSE connections alive through proxies & idle timeouts
setInterval(() => {
  for (const client of sseClients) {
    try {
      client.res.write(': heartbeat\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 20000).unref();

// ---------------------------------------------------------------------------
// Static file serving
// ---------------------------------------------------------------------------

function serveStaticFile(req, res, pathname) {
  const cleanPath = pathname === '/' ? '/index.html' : pathname;
  const resolvedPath = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep) && resolvedPath !== path.join(PUBLIC_DIR, 'index.html')) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.stat(resolvedPath, (err, stat) => {
    if (err || !stat.isFile()) {
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      if (!path.extname(cleanPath) && fs.existsSync(indexPath)) {
        const html = fs.readFileSync(indexPath);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
        });
        res.end(html);
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolvedPath).pipe(res);
  });
}

// ---------------------------------------------------------------------------
// Request router
// ---------------------------------------------------------------------------

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method || 'GET';
  const sessionInfo = getSessionFromReq(req);
  const viewerEmail = sessionInfo ? sessionInfo.session.email : '';

  if (method === 'GET' && pathname === '/api/me') {
    sendJson(res, 200, {
      user: sessionInfo ? publicUser(sessionInfo.session) : null,
      stats: computeStats(viewerEmail),
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/login') {
    const body = await readJsonBody(req);
    const name = normalizeName(body.name);
    const email = normalizeEmail(body.email);

    if (name.length < 2 || name.length > 60) {
      sendJson(res, 400, { error: 'Please enter your name (2–60 characters).' });
      return;
    }
    if (!isValidEmail(email)) {
      sendJson(res, 400, { error: 'Please enter a valid email address.' });
      return;
    }

    if (sessionInfo) {
      sessions.delete(sessionInfo.token);
    }

    const token = crypto.randomBytes(32).toString('hex');
    const session = {
      name,
      email,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    sessions.set(token, session);
    saveSessions();
    setSessionCookie(res, token);

    sendJson(res, 200, {
      user: publicUser(session),
      resolutions: sortResolutionsNewestFirst(resolutions).map((item) => serializeResolution(item, email)),
      stats: computeStats(email),
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/logout') {
    if (sessionInfo) {
      sessions.delete(sessionInfo.token);
      saveSessions();
    }
    clearSessionCookie(res);
    sendJson(res, 200, {
      ok: true,
      stats: computeStats(''),
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/resolutions') {
    sendJson(res, 200, {
      resolutions: sortResolutionsNewestFirst(resolutions).map((item) => serializeResolution(item, viewerEmail)),
      stats: computeStats(viewerEmail),
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/resolutions') {
    if (!sessionInfo) {
      sendJson(res, 401, { error: 'Please sign in with your name and email to post a resolution.' });
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
    const category = ALLOWED_CATEGORIES.has(body.category) ? body.category : 'Growth';

    if (text.length < 8) {
      sendJson(res, 400, { error: 'Write at least 8 characters so your resolution feels meaningful.' });
      return;
    }
    if (text.length > 360) {
      sendJson(res, 400, { error: 'Keep your resolution within 360 characters.' });
      return;
    }

    const now = new Date().toISOString();
    const record = {
      id: `res-${crypto.randomUUID()}`,
      authorName: sessionInfo.session.name,
      authorEmail: sessionInfo.session.email,
      category,
      text,
      createdAt: now,
      updatedAt: now,
      cheeredBy: [],
    };

    resolutions.unshift(record);
    saveResolutions();

    broadcastResolutionEvent('resolution:created', record);

    sendJson(res, 201, {
      resolution: serializeResolution(record, sessionInfo.session.email),
      stats: computeStats(sessionInfo.session.email),
    });
    return;
  }

  const cheerMatch = pathname.match(/^\/api\/resolutions\/([^/]+)\/cheer$/);
  if (method === 'POST' && cheerMatch) {
    if (!sessionInfo) {
      sendJson(res, 401, { error: 'Sign in to applaud a resolution.' });
      return;
    }
    const id = decodeURIComponent(cheerMatch[1]);
    const record = resolutions.find((item) => item.id === id);
    if (!record) {
      sendJson(res, 404, { error: 'Resolution not found.' });
      return;
    }
    if (!Array.isArray(record.cheeredBy)) record.cheeredBy = [];
    const userEmail = normalizeEmail(sessionInfo.session.email);
    const idx = record.cheeredBy.indexOf(userEmail);
    if (idx === -1) {
      record.cheeredBy.push(userEmail);
    } else {
      record.cheeredBy.splice(idx, 1);
    }
    saveResolutions();

    broadcastResolutionEvent('resolution:cheered', record);

    sendJson(res, 200, {
      resolution: serializeResolution(record, userEmail),
      stats: computeStats(userEmail),
    });
    return;
  }

  const itemMatch = pathname.match(/^\/api\/resolutions\/([^/]+)$/);
  if (itemMatch && (method === 'PATCH' || method === 'DELETE')) {
    if (!sessionInfo) {
      sendJson(res, 401, { error: 'Please sign in to manage your resolutions.' });
      return;
    }
    const id = decodeURIComponent(itemMatch[1]);
    const index = resolutions.findIndex((item) => item.id === id);
    if (index === -1) {
      sendJson(res, 404, { error: 'Resolution not found.' });
      return;
    }
    const record = resolutions[index];
    if (normalizeEmail(record.authorEmail) !== normalizeEmail(sessionInfo.session.email)) {
      sendJson(res, 403, { error: 'You can only modify your own resolutions.' });
      return;
    }

    if (method === 'DELETE') {
      resolutions.splice(index, 1);
      saveResolutions();
      broadcastResolutionEvent('resolution:deleted', null, { id });
      sendJson(res, 200, {
        ok: true,
        id,
        stats: computeStats(sessionInfo.session.email),
      });
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : record.text;
    const category = ALLOWED_CATEGORIES.has(body.category) ? body.category : record.category;

    if (text.length < 8) {
      sendJson(res, 400, { error: 'Write at least 8 characters so your resolution feels meaningful.' });
      return;
    }
    if (text.length > 360) {
      sendJson(res, 400, { error: 'Keep your resolution within 360 characters.' });
      return;
    }

    record.text = text;
    record.category = category;
    record.updatedAt = new Date().toISOString();
    saveResolutions();

    broadcastResolutionEvent('resolution:updated', record);

    sendJson(res, 200, {
      resolution: serializeResolution(record, sessionInfo.session.email),
      stats: computeStats(sessionInfo.session.email),
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('\n');

    const client = { res, email: viewerEmail };
    sseClients.add(client);

    sendSseEvent(res, 'connected', {
      viewers: sseClients.size,
      stats: computeStats(viewerEmail),
    });
    broadcastPresence();

    req.on('close', () => {
      sseClients.delete(client);
      broadcastPresence();
    });
    return;
  }

  sendJson(res, 404, { error: 'Endpoint not found.' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    serveStaticFile(req, res, url.pathname);
  } catch (err) {
    const status = err.statusCode || 500;
    console.error('Request error:', err);
    if (!res.headersSent) {
      sendJson(res, status, { error: status >= 500 ? 'Internal server error' : err.message });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Atelier 2027 Resolution Wall running at http://${HOST}:${PORT}`);
});

function shutdown() {
  for (const client of sseClients) {
    try {
      client.res.end();
    } catch {
      // ignore
    }
  }
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
