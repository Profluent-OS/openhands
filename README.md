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
3. Share the generated room code (or press **Copy link**) so both tabs use the same room.

Captions work best in Chromium-based browsers with Web Speech API support.

For reliable calls across restrictive networks, set TURN variables before starting:

```bash
TURN_URL=turn:turn.example.com:3478
TURN_USERNAME=user
TURN_CREDENTIAL=secret
npm start
```

The browser receives ICE servers from `GET /api/config?room=<code>` so the server can scope ephemeral TURN credentials to the room. Credentials are never logged. Rooms expire after two hours of inactivity.

Room codes are generated in the browser: a 96-bit random code (16 base64url characters) is created on every visit unless a `?room=` link or a saved code supplies a valid one — the app never falls back to a shared `demo` room. Signaling is plain HTTP by default; for anything beyond localhost set `HOST` and terminate TLS with `TLS_CERT`/`TLS_KEY`, or run behind a TLS reverse proxy with `TRUST_PROXY=1`. See [Security model](#security-model).

## Docker

Build and run locally:

```bash
docker compose up --build
```

Or copy `.env.example` to `.env`, set your TURN values, then run `docker compose up --build`. The app listens on `${PORT:-3000}` and exposes a Docker health check on `/api/health`.

## Mobile app (Android)

A Flutter client lives in [`mobile/`](mobile/README.md). It talks to the same HTTP signaling endpoints and WebRTC relay — no server changes. Run `npm start` first, then:

```bash
cd mobile
flutter pub get
flutter run
```

The lobby defaults to `http://10.0.2.2:3000` (Android emulator → host loopback) and lets you set another relay URL. It supports role selection, random room codes, WebRTC video/audio, bidirectional text relay, captions/events, and A–Z fingerspelling output. On-device ASL handshape recognition remains in the web app (`public/sign-classifier.js`).

```bash
cd mobile
flutter analyze && flutter test && flutter build apk --debug
```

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

## Security model

- **The room code is the credential.** It is a 96-bit random bearer capability, generated in the browser with `crypto.getRandomValues` (16 base64url characters, `^[A-Za-z0-9_-]{16,64}$`). Anyone who has the code can join that room, so share it only with the person you intend to talk to. Common words (`demo`, `default`, `test`, `admin`, `guest`, …) are rejected, and an invalid `?room=` link produces a fresh code instead of joining.
- **Signaling is cleartext HTTP by default.** Set `TLS_CERT` and `TLS_KEY` to terminate TLS inside the process, or put the app behind a TLS reverse proxy and set `TRUST_PROXY=1` so forwarded headers are honored. Browsers only expose camera/microphone on `https://` or `localhost`.
- **Media is DTLS-SRTP between the two peers.** WebRTC encrypts audio/video browser-to-browser; the server relays SDP, ICE candidates, captions and chat, so it can read signaling and relayed text. This is not end-to-end encryption of the session.
- **TURN credentials are static by default** (`TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`). Setting `TURN_SECRET` switches to ephemeral HMAC-derived credentials valid for 10 minutes and scoped to the room.
- **Baseline hardening:** security headers, per-IP rate limiting (180 requests/min), bounded room state (`MAX_TEXT_CHARS`, `MAX_SDP_CHARS`, `MAX_CANDIDATES`, `MAX_EVENTS`), two-hour room expiry, and loopback-by-default binding (`HOST=127.0.0.1`) — Docker sets `HOST=0.0.0.0` only because the container must accept forwarded port traffic.

This is **not a production E2EE product**. Do not use it for regulated or sensitive communication without further work: per-peer authentication, encryption of relayed text and captions end to end, and an audited deployment.

## Roadmap

1. Expand input handshapes beyond A/B/D/I/L/U/W.
2. Add word-level prediction instead of letter-by-letter emission.
3. Replace fingerspelling-style output with a grammar-aware ASL avatar.
4. Persist rooms and captions in a database.
5. Add per-peer authentication and end-to-end encryption.
6. Add mobile layout testing and accessibility audit.

## License

MIT. See `LICENSE`.
