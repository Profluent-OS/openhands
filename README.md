# OpenHands Access

English-first accessibility relay MVP. It gives a deaf signer and a hearing speaker a shared browser room with:

- WebRTC video
- live speech captions on the hearing side using the browser Web Speech API
- text relay in both directions
- spoken output of typed messages on the hearing side using browser TTS
- constrained ASL handshape detection (A/B/D/I/L/U/W) with confidence and stable emission
- speech → fingerspelling-style visual output with replay and speed control
- simple HTTP signaling with no server dependencies or API keys

> **Scope honesty:** this app does **not** understand full ASL. It recognises only seven constrained handshapes — `A`, `B`, `D`, `I`, `L`, `U`, `W` — with a confidence score. Use it as a relay aid, not as a substitute for an interpreter.

## Run

Requires Node.js 18 or newer.

```bash
npm start
```

Open http://localhost:3000 in two browsers/tabs:

1. Join as **Deaf signer** in one tab.
2. Join as **Hearing speaker** in the other.
3. Use the same room code.

Captions work best in Chromium-based browsers with Web Speech API support.

For reliable calls across restrictive networks, set TURN variables before starting:

```bash
TURN_URL=turn:turn.example.com:3478
TURN_USERNAME=user
TURN_CREDENTIAL=secret
npm start
```

The browser receives ICE servers from `GET /api/config`. Credentials are never logged. Rooms expire after two hours of inactivity.

## Docker

Build and run locally:

```bash
docker compose up --build
```

Or copy `.env.example` to `.env`, set your TURN values, then run `docker compose up --build`. The app listens on `${PORT:-3000}` and exposes a Docker health check on `/api/health`.

## Test

```bash
npm test
npm run test:e2e
```

`test:e2e` starts the server on port 3100 and runs a two-browser relay test with fake camera/microphone devices. It verifies WebRTC connection, text relay in both directions, caption-to-fingerspelling output, and room-link copy.

For everything at once:

```bash
npm run test:all
```

## How it works

- `server.js` serves the static browser app and stores short-lived room state in memory.
- `public/app.js` handles `getUserMedia`, peer connection, signaling, captions, chat, and TTS.
- `public/sign.js` loads pinned MediaPipe Tasks Vision from CDN and tracks hand landmarks from the local camera.
- `public/sign-classifier.js` maps landmark geometry to a small ASL handshape set with a confidence score.
- `public/sign-output.js` renders a timed A-Z fingerspelling sequence from speech captions; text stays visible beside it.
- Signaling endpoints:
  - `POST/GET /api/rooms/:id/offer`
  - `POST/GET /api/rooms/:id/answer`
  - `POST/GET /api/rooms/:id/candidates?since=n`
  - `POST/GET /api/rooms/:id/events?since=n`
  - `GET /api/config`
  - `GET /api/health`

Room state is intentionally in memory. Restarting the server clears rooms.

## Roadmap

1. Expand input handshapes beyond A/B/D/I/L/U/W.
2. Add word-level prediction instead of letter-by-letter emission.
3. Replace fingerspelling-style output with a grammar-aware ASL avatar.
4. Persist rooms and captions in a database.
5. Add authentication and room expiry.
6. Add mobile layout testing and accessibility audit.

## License

MIT. See `LICENSE`.
