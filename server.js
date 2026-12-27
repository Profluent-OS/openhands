import http from 'node:http';
import https from 'node:https';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 256 * 1024;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

// Room ids are bearer capabilities: high-entropy, URL-safe, bounded length.
export const ROOM_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const WEAK_ROOM_IDS = new Set([
  'demo',
  'default',
  'public',
  'test',
  'admin',
  'guest',
  'room',
  'openhands',
  'e2e',
  'newroom',
]);

// Bounded room state (memory-exhaustion guards).
const MAX_CANDIDATES = 200;
const MAX_EVENTS = 500;
const MAX_TEXT_CHARS = 1000;
const MAX_SDP_CHARS = 65536;
const MAX_CANDIDATE_JSON_CHARS = 4096;

// Fixed-window rate limiting, per client IP, in-memory and bounded.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 180;

const STUN_URL = 'stun:stun.l.google.com:19302';
const PEER_ROLES = new Set(['deaf', 'hearing']);
const EVENT_TYPES = new Set(['caption', 'message', 'status']);

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'content-security-policy':
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
};
const HSTS_VALUE = 'max-age=31536000; includeSubDomains';

export function configFromEnv(env = process.env) {
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (env.TURN_URL) {
    iceServers.push({
      urls: env.TURN_URL.split(',').map((url) => url.trim()).filter(Boolean),
      username: env.TURN_USERNAME || '',
      credential: env.TURN_CREDENTIAL || '',
    });
  }
  return { iceServers };
}

// Short-lived TURN credentials bound to a room, so a leaked credential
// expires (~10 min) and is useless outside its room.
export function ephemeralTurnConfig(env = process.env, roomId = 'anonymous') {
  if (env.TURN_SECRET && env.TURN_URL) {
    const username = `${Math.floor(Date.now() / 1000) + 600}:${roomId}`;
    const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');
    return {
      iceServers: [
        { urls: STUN_URL },
        {
          urls: env.TURN_URL.split(',').map((url) => url.trim()).filter(Boolean),
          username,
          credential,
        },
      ],
    };
  }
  return configFromEnv(env);
}

export function cleanupRooms(rooms, now = Date.now(), ttlMs = ROOM_TTL_MS) {
  let removed = 0;
  for (const [id, room] of rooms.entries()) {
    if (now - room.lastTouch > ttlMs) {
      rooms.delete(id);
      removed += 1;
    }
  }
  return removed;
}

function isValidRoomId(id) {
  return typeof id === 'string' && ROOM_ID_RE.test(id) && !WEAK_ROOM_IDS.has(id.toLowerCase());
}

function getRoom(rooms, id, create = false) {
  let room = rooms.get(id);
  if (!room) {
    if (!create) {
      return null;
    }
    room = {
      id,
      offer: null,
      answer: null,
      candidates: [],
      events: [],
      seq: 0,
      createdAt: new Date().toISOString(),
      lastTouch: Date.now(),
    };
    rooms.set(id, room);
  }
  room.lastTouch = Date.now();
  return room;
}

function applySecurityHeaders(req, env, res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  if (req.socket.encrypted || env.TRUST_PROXY === '1') {
    res.setHeader('strict-transport-security', HSTS_VALUE);
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

// Discard an unread request body so an early response can flush cleanly.
function drain(req) {
  req.resume();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    const fail = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };
    const onData = (chunk) => {
      if (settled) {
        return;
      }
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.pause();
        const error = new Error('payload too large');
        error.code = 'PAYLOAD_TOO_LARGE';
        fail(error);
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (settled) {
        return;
      }
      if (chunks.length === 0) {
        settled = true;
        cleanup();
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        settled = true;
        cleanup();
        resolve(parsed);
      } catch {
        const error = new Error('invalid json');
        error.code = 'INVALID_JSON';
        fail(error);
      }
    };
    const onError = (error) => fail(error);
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function serveStatic(res, name, contentType) {
  const file = path.join(PUBLIC_DIR, name);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': data.length,
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

function matchRoom(pathname) {
  const match = /^\/api\/rooms\/([^/]+)\/([a-z-]+)$/.exec(pathname);
  if (!match) {
    return null;
  }
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return { error: 'invalid room id' };
  }
  if (!isValidRoomId(id)) {
    return { error: 'invalid room id' };
  }
  return { id, action: match[2] };
}

function clientIp(req, env) {
  if (env.TRUST_PROXY === '1') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim() !== '') {
      const first = forwarded.split(',')[0].trim();
      if (first) {
        return first;
      }
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function sweepRateWindows(rateWindows, now) {
  for (const [ip, window] of rateWindows.entries()) {
    if (now >= window.resetAt) {
      rateWindows.delete(ip);
    }
  }
}

export function createServer(env = process.env) {
  const rooms = new Map();
  const rateWindows = new Map();

  const handler = async (req, res) => {
    applySecurityHeaders(req, env, res);

    const now = Date.now();
    sweepRateWindows(rateWindows, now);
    const ip = clientIp(req, env);
    let window = rateWindows.get(ip);
    if (!window) {
      window = { count: 0, resetAt: now + RATE_WINDOW_MS };
      rateWindows.set(ip, window);
    }
    window.count += 1;
    if (window.count > RATE_MAX_REQUESTS) {
      const retryAfter = Math.max(1, Math.ceil((window.resetAt - now) / 1000));
      res.setHeader('retry-after', String(retryAfter));
      drain(req);
      sendJson(res, 429, { error: 'too many requests' });
      return;
    }

    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;
      cleanupRooms(rooms);

      if (req.method === 'GET' && pathname === '/api/config') {
        const requestedRoom = url.searchParams.get('room');
        const roomId = isValidRoomId(requestedRoom) ? requestedRoom : 'anonymous';
        sendJson(res, 200, ephemeralTurnConfig(env, roomId));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, rooms: rooms.size, service: 'openhands-access' });
        return;
      }

      const staticFiles = {
        '/': ['index.html', 'text/html; charset=utf-8'],
        '/index.html': ['index.html', 'text/html; charset=utf-8'],
        '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
        '/sign.js': ['sign.js', 'text/javascript; charset=utf-8'],
        '/sign-classifier.js': ['sign-classifier.js', 'text/javascript; charset=utf-8'],
        '/sign-output.js': ['sign-output.js', 'text/javascript; charset=utf-8'],
        '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
      };
      if (req.method === 'GET' && staticFiles[pathname]) {
        const [name, contentType] = staticFiles[pathname];
        serveStatic(res, name, contentType);
        return;
      }

      const roomRef = matchRoom(pathname);
      if (!roomRef) {
        drain(req);
        sendJson(res, 404, { error: 'not found' });
        return;
      }
      if (roomRef.error) {
        drain(req);
        sendJson(res, 400, { error: roomRef.error });
        return;
      }

      // Only creating an offer may materialize a room; every other endpoint
      // requires the room to already exist (no GET-based room squatting).
      if (req.method === 'POST' && roomRef.action === 'offer') {
        const body = await readJson(req);
        if (typeof body.sdp !== 'string' || body.sdp.length === 0) {
          sendJson(res, 400, { error: 'sdp required' });
          return;
        }
        if (body.sdp.length > MAX_SDP_CHARS) {
          sendJson(res, 400, { error: 'sdp too large' });
          return;
        }
        const room = getRoom(rooms, roomRef.id, true);
        room.offer = { sdp: body.sdp, type: 'offer', at: new Date().toISOString() };
        sendJson(res, 201, { ok: true });
        return;
      }

      const room = getRoom(rooms, roomRef.id, false);
      if (!room) {
        drain(req);
        sendJson(res, 404, { error: 'room not found' });
        return;
      }

      if (req.method === 'GET' && roomRef.action === 'offer') {
        sendJson(res, 200, room.offer || { sdp: null });
        return;
      }

      if (req.method === 'POST' && roomRef.action === 'answer') {
        const body = await readJson(req);
        if (typeof body.sdp !== 'string' || body.sdp.length === 0) {
          sendJson(res, 400, { error: 'sdp required' });
          return;
        }
        if (body.sdp.length > MAX_SDP_CHARS) {
          sendJson(res, 400, { error: 'sdp too large' });
          return;
        }
        room.answer = { sdp: body.sdp, type: 'answer', at: new Date().toISOString() };
        sendJson(res, 201, { ok: true });
        return;
      }

      if (req.method === 'GET' && roomRef.action === 'answer') {
        sendJson(res, 200, room.answer || { sdp: null });
        return;
      }

      if (req.method === 'POST' && roomRef.action === 'candidates') {
        const body = await readJson(req);
        if (
          (typeof body.candidate !== 'string' && typeof body.candidate !== 'object') ||
          body.candidate === null ||
          typeof body.from !== 'string'
        ) {
          sendJson(res, 400, { error: 'candidate and from required' });
          return;
        }
        if (!PEER_ROLES.has(body.from)) {
          sendJson(res, 400, { error: 'invalid from' });
          return;
        }
        if (JSON.stringify(body.candidate).length > MAX_CANDIDATE_JSON_CHARS) {
          sendJson(res, 400, { error: 'candidate too large' });
          return;
        }
        if (room.candidates.length >= MAX_CANDIDATES) {
          sendJson(res, 429, { error: 'room state limit reached' });
          return;
        }
        room.candidates.push({
          id: room.candidates.length + 1,
          from: body.from,
          candidate: body.candidate,
          at: new Date().toISOString(),
        });
        sendJson(res, 201, { ok: true });
        return;
      }

      if (req.method === 'GET' && roomRef.action === 'candidates') {
        const since = Number.parseInt(url.searchParams.get('since') || '0', 10) || 0;
        sendJson(res, 200, { candidates: room.candidates.filter((item) => item.id > since) });
        return;
      }

      if (req.method === 'POST' && roomRef.action === 'events') {
        const body = await readJson(req);
        if (
          !EVENT_TYPES.has(body.type) ||
          typeof body.text !== 'string' ||
          typeof body.from !== 'string'
        ) {
          sendJson(res, 400, { error: 'type, text and from required' });
          return;
        }
        if (!PEER_ROLES.has(body.from)) {
          sendJson(res, 400, { error: 'invalid from' });
          return;
        }
        if (body.text.length > MAX_TEXT_CHARS) {
          sendJson(res, 400, { error: 'text too long' });
          return;
        }
        if (room.events.length >= MAX_EVENTS) {
          sendJson(res, 429, { error: 'room state limit reached' });
          return;
        }
        room.seq += 1;
        room.events.push({
          seq: room.seq,
          type: body.type,
          text: body.text,
          from: body.from,
          at: new Date().toISOString(),
        });
        sendJson(res, 201, { seq: room.seq });
        return;
      }

      if (req.method === 'GET' && roomRef.action === 'events') {
        const since = Number.parseInt(url.searchParams.get('since') || '0', 10) || 0;
        sendJson(res, 200, { events: room.events.filter((item) => item.seq > since) });
        return;
      }

      drain(req);
      sendJson(res, 404, { error: 'not found' });
    } catch (error) {
      drain(req);
      if (error && error.code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 400, { error: 'payload too large' });
        return;
      }
      if (error && error.code === 'INVALID_JSON') {
        sendJson(res, 400, { error: 'invalid json' });
        return;
      }
      // Never echo arbitrary error messages back to the client.
      sendJson(res, 400, { error: 'bad request' });
    }
  };

  if (env.TLS_CERT && env.TLS_KEY) {
    return https.createServer(
      { cert: fs.readFileSync(env.TLS_CERT), key: fs.readFileSync(env.TLS_KEY) },
      handler,
    );
  }
  return http.createServer(handler);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const port = Number.parseInt(env.PORT || '3000', 10);
  const host = env.HOST || '127.0.0.1';
  const server = createServer(env);
  server.listen(port, host, () => {
    const protocol = env.TLS_CERT && env.TLS_KEY ? 'https' : 'http';
    console.log(`openhands-access listening on ${protocol}://${host}:${port}`);
  });
}
