# OpenHands Access

English-first accessibility relay MVP. It gives a deaf signer and a hearing speaker a shared browser room with:

- WebRTC video
- live speech captions on the hearing side using the browser Web Speech API
- text relay in both directions
- spoken output of typed messages on the hearing side using browser TTS
- simple HTTP signaling with no external dependencies or API keys

> **Scope honesty:** this MVP does **not** recognize sign language. The camera is live, but sign input is not implemented. Do not use it as a substitute for an interpreter.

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

## Test

```bash
npm test
```

## How it works

- `server.js` serves the static browser app and stores short-lived room state in memory.
- `public/app.js` handles `getUserMedia`, peer connection, signaling, captions, chat, and TTS.
- Signaling endpoints:
  - `POST/GET /api/rooms/:id/offer`
  - `POST/GET /api/rooms/:id/answer`
  - `POST/GET /api/rooms/:id/candidates?since=n`
  - `POST/GET /api/rooms/:id/events?since=n`
  - `GET /api/health`

Room state is intentionally in memory. Restarting the server clears rooms.

## Roadmap

1. Add constrained sign recognition with confidence display.
2. Add speech → text → signing avatar output.
3. Persist rooms and captions in a database.
4. Add authentication and room expiry.
5. Add mobile layout testing and accessibility audit.

## License

MIT. See `LICENSE`.
