import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 256 * 1024;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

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

function getRoom(rooms, id) {
  if (!rooms.has(id)) {
    rooms.set(id, {
      id,
      offer: null,
      answer: null,
      candidates: [],
      events: [],
      seq: 0,
      createdAt: new Date().toISOString(),
      lastTouch: Date.now(),
    });
  }
  const room = rooms.get(id);
  room.lastTouch = Date.now();
  return room;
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

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload too large'));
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
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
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
  return match ? { id: decodeURIComponent(match[1]), action: match[2] } : null;
}

export function createServer(env = process.env) {
  const rooms = new Map();

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    cleanupRooms(rooms);

    try {
      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, configFromEnv(env));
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
        sendJson(res, 404, { error: 'not found' });
        return;
      }

      const room = getRoom(rooms, roomRef.id);

      if (req.method === 'POST' && roomRef.action === 'offer') {
        const body = await readJson(req);
        if (typeof body.sdp !== 'string' || body.sdp.length === 0) {
          sendJson(res, 400, { error: 'sdp required' });
          return;
        }
        room.offer = { sdp: body.sdp, type: 'offer', at: new Date().toISOString() };
        sendJson(res, 201, { ok: true });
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
          !['caption', 'message', 'status'].includes(body.type) ||
          typeof body.text !== 'string' ||
          typeof body.from !== 'string'
        ) {
          sendJson(res, 400, { error: 'type, text and from required' });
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

      sendJson(res, 404, { error: 'not found' });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'bad request' });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const server = createServer();
  server.listen(port, () => {
    console.log(`openhands-access listening on http://localhost:${port}`);
  });
}
