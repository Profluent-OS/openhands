import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, ROOM_ID_RE, WEAK_ROOM_IDS } from '../server.js';

const ROOM = 'secRoomTest0000001';

const CSP =
  "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";

async function withServer(run, env) {
  const server = createServer(env);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function json(base, path, options) {
  const response = await fetch(`${base}${path}`, options);
  return { status: response.status, body: await response.json() };
}

function post(body, headers = {}) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}

function createRoom(base, room = ROOM, headers = {}) {
  return json(base, `/api/rooms/${room}/offer`, post({ sdp: 'v=0 offer' }, headers));
}

function ipFactory() {
  let n = 0;
  return () => {
    n += 1;
    return `10.0.${(n >> 8) & 0xff}.${n & 0xff}`;
  };
}

test('room id policy exports', () => {
  assert.ok(ROOM_ID_RE.test('Abcdefghijklmnop123'));
  assert.ok(!ROOM_ID_RE.test('short'));
  assert.ok(!ROOM_ID_RE.test('a'.repeat(65)));
  assert.ok(ROOM_ID_RE.test('b'.repeat(16)));
  assert.ok(WEAK_ROOM_IDS.has('demo'));
  assert.ok(WEAK_ROOM_IDS.has('openhands'));
  assert.ok(WEAK_ROOM_IDS.has('newroom'));
});

test('invalid, short and weak room ids are rejected with 400', async () => {
  await withServer(async (base) => {
    const badIds = [
      'abc',
      'shortRoomID12',
      'demo',
      'e2e',
      'openhands',
      'default',
      'guest',
      'a'.repeat(65),
      'has space!',
      '%20',
      'room/../x',
    ];
    for (const id of badIds) {
      const encoded = encodeURIComponent(id);
      const getResult = await json(base, `/api/rooms/${encoded}/offer`);
      assert.equal(getResult.status, 400, `GET ${id}`);
      assert.equal(getResult.body.error, 'invalid room id', `GET ${id}`);

      const postResult = await json(base, `/api/rooms/${encoded}/offer`, post({ sdp: 'v=0' }));
      assert.equal(postResult.status, 400, `POST ${id}`);
      assert.equal(postResult.body.error, 'invalid room id', `POST ${id}`);
    }
  });
});

test('GET on a nonexistent room returns 404 and does not create it', async () => {
  await withServer(async (base) => {
    for (const action of ['offer', 'answer', 'candidates', 'events']) {
      const result = await json(base, `/api/rooms/${ROOM}/${action}`);
      assert.equal(result.status, 404, `GET ${action}`);
      assert.equal(result.body.error, 'room not found', `GET ${action}`);
    }

    const postAnswer = await json(base, `/api/rooms/${ROOM}/answer`, post({ sdp: 'v=0' }));
    assert.equal(postAnswer.status, 404);
    assert.equal(postAnswer.body.error, 'room not found');

    const postCandidate = await json(
      base,
      `/api/rooms/${ROOM}/candidates`,
      post({ candidate: 'c', from: 'deaf' }),
    );
    assert.equal(postCandidate.status, 404);

    const health = await json(base, '/api/health');
    assert.equal(health.body.rooms, 0);
  });
});

test('event state is capped at 500 with 429', async () => {
  const nextIp = ipFactory();
  await withServer(
    async (base) => {
      await createRoom(base, ROOM, { 'x-forwarded-for': nextIp() });
      for (let i = 0; i < 500; i += 1) {
        const result = await json(
          base,
          `/api/rooms/${ROOM}/events`,
          post({ type: 'caption', text: 'x', from: 'deaf' }, { 'x-forwarded-for': nextIp() }),
        );
        assert.equal(result.status, 201, `event ${i + 1}`);
      }
      const overflow = await json(
        base,
        `/api/rooms/${ROOM}/events`,
        post({ type: 'caption', text: 'x', from: 'deaf' }, { 'x-forwarded-for': nextIp() }),
      );
      assert.equal(overflow.status, 429);
      assert.equal(overflow.body.error, 'room state limit reached');
    },
    { TRUST_PROXY: '1' },
  );
});

test('candidate state is capped at 200 with 429', async () => {
  const nextIp = ipFactory();
  await withServer(
    async (base) => {
      await createRoom(base, ROOM, { 'x-forwarded-for': nextIp() });
      for (let i = 0; i < 200; i += 1) {
        const result = await json(
          base,
          `/api/rooms/${ROOM}/candidates`,
          post(
            { candidate: { candidate: `candidate:${i}`, sdpMid: '0' }, from: 'deaf' },
            { 'x-forwarded-for': nextIp() },
          ),
        );
        assert.equal(result.status, 201, `candidate ${i + 1}`);
      }
      const overflow = await json(
        base,
        `/api/rooms/${ROOM}/candidates`,
        post({ candidate: 'overflow', from: 'deaf' }, { 'x-forwarded-for': nextIp() }),
      );
      assert.equal(overflow.status, 429);
      assert.equal(overflow.body.error, 'room state limit reached');
    },
    { TRUST_PROXY: '1' },
  );
});

test('event text longer than 1000 chars is rejected', async () => {
  await withServer(async (base) => {
    await createRoom(base);
    const result = await json(
      base,
      `/api/rooms/${ROOM}/events`,
      post({ type: 'caption', text: 'a'.repeat(1001), from: 'deaf' }),
    );
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'text too long');

    const boundary = await json(
      base,
      `/api/rooms/${ROOM}/events`,
      post({ type: 'caption', text: 'a'.repeat(1000), from: 'deaf' }),
    );
    assert.equal(boundary.status, 201);
  });
});

test('SDP longer than 65536 chars is rejected', async () => {
  await withServer(async (base) => {
    const result = await json(
      base,
      `/api/rooms/${ROOM}/offer`,
      post({ sdp: 'a'.repeat(65537) }),
    );
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'sdp too large');

    const health = await json(base, '/api/health');
    assert.equal(health.body.rooms, 0);
  });
});

test('candidate JSON longer than 4096 chars is rejected', async () => {
  await withServer(async (base) => {
    await createRoom(base);
    const result = await json(
      base,
      `/api/rooms/${ROOM}/candidates`,
      post({ candidate: 'a'.repeat(4097), from: 'deaf' }),
    );
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'candidate too large');
  });
});

test('from must be exactly deaf or hearing', async () => {
  await withServer(async (base) => {
    await createRoom(base);

    const badCandidate = await json(
      base,
      `/api/rooms/${ROOM}/candidates`,
      post({ candidate: 'c', from: 'root' }),
    );
    assert.equal(badCandidate.status, 400);
    assert.equal(badCandidate.body.error, 'invalid from');

    const badEvent = await json(
      base,
      `/api/rooms/${ROOM}/events`,
      post({ type: 'caption', text: 'hi', from: 'admin' }),
    );
    assert.equal(badEvent.status, 400);
    assert.equal(badEvent.body.error, 'invalid from');
  });
});

test('security headers are present on every response', async () => {
  await withServer(async (base) => {
    const paths = ['/', '/api/health', '/api/nope', `/api/rooms/short/offer`];
    for (const path of paths) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer', path);
      assert.equal(response.headers.get('x-frame-options'), 'DENY', path);
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin', path);
      assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin', path);
      assert.equal(response.headers.get('content-security-policy'), CSP, path);
      assert.equal(response.headers.get('strict-transport-security'), null, path);
      assert.equal(response.headers.get('access-control-allow-origin'), null, path);
      await response.arrayBuffer();
    }
  });
});

test('rate limit returns 429 with retry-after after 180 requests', async () => {
  await withServer(async (base) => {
    for (let i = 0; i < 180; i += 1) {
      const response = await fetch(`${base}/api/health`);
      assert.equal(response.status, 200, `request ${i + 1}`);
      await response.arrayBuffer();
    }
    const blocked = await fetch(`${base}/api/health`);
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.error, 'too many requests');
    const retryAfter = blocked.headers.get('retry-after');
    assert.ok(retryAfter, 'retry-after header present');
    assert.ok(Number(retryAfter) > 0, `retry-after is a positive number: ${retryAfter}`);
    assert.equal(blocked.headers.get('x-content-type-options'), 'nosniff');

    const again = await fetch(`${base}/api/health`);
    assert.equal(again.status, 429);
    await again.arrayBuffer();
  });
});

test('ephemeral TURN credentials are derived per room', async () => {
  await withServer(
    async (base) => {
      const result = await json(base, `/api/config?room=${ROOM}`);
      assert.equal(result.status, 200);
      const servers = result.body.iceServers;
      assert.equal(servers.length, 2);
      assert.equal(servers[0].urls, 'stun:stun.l.google.com:19302');
      assert.deepEqual(servers[1].urls, ['turn:turn.example.com:3478']);

      const turn = servers[1];
      assert.ok(turn.username.endsWith(`:${ROOM}`), turn.username);
      const expected = createHmac('sha1', 'topsecret').update(turn.username).digest('base64');
      assert.equal(turn.credential, expected);

      const expiry = Number(turn.username.split(':')[0]);
      const now = Math.floor(Date.now() / 1000);
      assert.ok(expiry >= now + 590, `expiry ${expiry} not ~now+600`);
      assert.ok(expiry <= now + 615, `expiry ${expiry} not ~now+600`);

      const weak = await json(base, '/api/config?room=demo');
      assert.ok(weak.body.iceServers[1].username.endsWith(':anonymous'));
    },
    { TURN_URL: 'turn:turn.example.com:3478', TURN_SECRET: 'topsecret' },
  );
});

test('malformed JSON returns a generic error without leaking details', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/rooms/${ROOM}/offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ not json',
    });
    assert.equal(response.status, 400);
    const text = await response.text();
    assert.equal(JSON.parse(text).error, 'invalid json');
    assert.ok(!text.includes('SyntaxError'), text);
    assert.ok(!text.includes('stack'), text);
    assert.ok(!text.includes('position'), text);

    const weird = await fetch(`${base}/api/rooms/${ROOM}/offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'null',
    });
    assert.equal(weird.status, 400);
    const weirdText = await weird.text();
    assert.equal(JSON.parse(weirdText).error, 'bad request');
    assert.ok(!weirdText.includes('TypeError'), weirdText);
  });
});

test('oversized payloads are rejected with payload too large', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/rooms/${ROOM}/offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sdp: 'a'.repeat(300 * 1024) }),
    });
    assert.equal(response.status, 400);
    const text = await response.text();
    assert.equal(JSON.parse(text).error, 'payload too large');
    assert.ok(!text.includes('Error'), text);
  });
});
