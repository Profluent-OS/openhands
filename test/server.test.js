import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupRooms, configFromEnv, createServer } from '../server.js';

const ROOM_OFFER = 'roundtripRoom0001';
const ROOM_ICE = 'iceRoomTest000001';
const ROOM_EVENTS = 'eventsRoomTest001';
const ROOM_INVALID = 'badEventsRoomTest';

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

function post(body) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

test('health endpoint reports service', async () => {
  await withServer(async (base) => {
    const result = await json(base, '/api/health');
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.equal(result.body.service, 'openhands-access');
  });
});

test('offer and answer round-trip through signaling', async () => {
  await withServer(async (base) => {
    const room = ROOM_OFFER;

    const offer = await json(base, `/api/rooms/${room}/offer`, post({ sdp: 'v=0 offer' }));
    assert.equal(offer.status, 201);

    const storedOffer = await json(base, `/api/rooms/${room}/offer`);
    assert.equal(storedOffer.body.sdp, 'v=0 offer');

    const emptyAnswer = await json(base, `/api/rooms/${room}/answer`);
    assert.deepEqual(emptyAnswer.body, { sdp: null });

    const answer = await json(base, `/api/rooms/${room}/answer`, post({ sdp: 'v=0 answer' }));
    assert.equal(answer.status, 201);

    const storedAnswer = await json(base, `/api/rooms/${room}/answer`);
    assert.equal(storedAnswer.body.sdp, 'v=0 answer');
  });
});

test('ICE candidates are stored and filtered by cursor', async () => {
  await withServer(async (base) => {
    const room = ROOM_ICE;
    await json(base, `/api/rooms/${room}/offer`, post({ sdp: 'v=0 offer' }));
    await json(
      base,
      `/api/rooms/${room}/candidates`,
      post({ candidate: { candidate: 'candidate:1', sdpMid: '0' }, from: 'deaf' }),
    );
    await json(
      base,
      `/api/rooms/${room}/candidates`,
      post({ candidate: { candidate: 'candidate:2', sdpMid: '0' }, from: 'hearing' }),
    );

    const all = await json(base, `/api/rooms/${room}/candidates`);
    assert.equal(all.body.candidates.length, 2);

    const newer = await json(base, `/api/rooms/${room}/candidates?since=1`);
    assert.equal(newer.body.candidates.length, 1);
    assert.equal(newer.body.candidates[0].candidate.candidate, 'candidate:2');
  });
});

test('events are sequenced and filtered by cursor', async () => {
  await withServer(async (base) => {
    const room = ROOM_EVENTS;
    await json(base, `/api/rooms/${room}/offer`, post({ sdp: 'v=0 offer' }));
    const first = await json(
      base,
      `/api/rooms/${room}/events`,
      post({ type: 'caption', text: 'hello', from: 'hearing' }),
    );
    const second = await json(
      base,
      `/api/rooms/${room}/events`,
      post({ type: 'message', text: 'yes', from: 'deaf' }),
    );
    assert.equal(first.body.seq, 1);
    assert.equal(second.body.seq, 2);

    const later = await json(base, `/api/rooms/${room}/events?since=1`);
    assert.equal(later.body.events.length, 1);
    assert.equal(later.body.events[0].text, 'yes');
  });
});

test('invalid events are rejected', async () => {
  await withServer(async (base) => {
    await json(base, `/api/rooms/${ROOM_INVALID}/offer`, post({ sdp: 'v=0 offer' }));
    const result = await json(
      base,
      `/api/rooms/${ROOM_INVALID}/events`,
      post({ type: 'unknown', text: 'x', from: 'deaf' }),
    );
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'type, text and from required');
  });
});

test('root serves the browser app', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /OpenHands Access/);
    assert.match(html, /Join as Deaf signer/);
  });
});

test('sign modules are served', async () => {
  await withServer(async (base) => {
    for (const path of ['/sign.js', '/sign-classifier.js', '/sign-output.js']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      assert.match(await response.text(), /ASL|HandLandmarker|classifyAsl/);
    }
  });
});

test('config endpoint exposes STUN by default and TURN when configured', async () => {
  await withServer(async (base) => {
    const baseConfig = await json(base, '/api/config');
    assert.deepEqual(baseConfig.body.iceServers, [{ urls: 'stun:stun.l.google.com:19302' }]);
  });

  await withServer(
    async (base) => {
      const config = await json(base, '/api/config');
      assert.equal(config.body.iceServers.length, 2);
      assert.deepEqual(config.body.iceServers[1].urls, ['turn:turn.example.com:3478']);
      assert.equal(config.body.iceServers[1].username, 'user');
    },
    {
      TURN_URL: 'turn:turn.example.com:3478',
      TURN_USERNAME: 'user',
      TURN_CREDENTIAL: 'secret',
    },
  );
});

test('configFromEnv splits multiple TURN URLs', () => {
  const config = configFromEnv({ TURN_URL: 'turn:a:3478, turn:b:3478', TURN_USERNAME: 'u' });
  assert.deepEqual(config.iceServers[1].urls, ['turn:a:3478', 'turn:b:3478']);
  assert.equal(config.iceServers[1].credential, '');
});

test('cleanupRooms removes only expired rooms', () => {
  const rooms = new Map([
    ['fresh', { lastTouch: 1000 }],
    ['stale', { lastTouch: 500 }],
  ]);
  const removed = cleanupRooms(rooms, 2000, 1200);
  assert.equal(removed, 1);
  assert.deepEqual([...rooms.keys()], ['fresh']);
});
