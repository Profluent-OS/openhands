# OpenHands Access — Mobile

Flutter client for the [OpenHands Access](../README.md) HTTP/WebRTC accessibility relay. It talks to the existing `server.js` signaling endpoints unchanged — no WebSocket, no server modifications.

## Scope

Relay aid, not a substitute for an interpreter. The app provides:
- two-screen lobby → call flow with role selection (`deaf` / `hearing`),
- 96-bit random room code with weak-code rejection and share-link copy,
- WebRTC video/audio via `flutter_webrtc`,
- bidirectional text relay and caption/event display,
- A–Z fingerspelling visual output with replay and speed control.

It does **not** implement on-device ASL handshape recognition (that currently lives in the web app's `public/sign-classifier.js`) or full ASL grammar.

## Run

Requirements: Flutter 3.50+ / Dart 3.14+, Android SDK 34+, JDK 17.

```bash
cd mobile
flutter pub get
flutter run
```

Default relay URL is `http://10.0.2.2:3000` (Android emulator host loopback). Change it in the lobby to point at your relay, e.g. `https://relay.example.com`. Browsers require `https://` or `localhost` for camera/mic; on Android, cleartext HTTP to `10.0.2.2` is permitted in the debug manifest only.

Start the relay in another terminal:

```bash
cd ..
npm start
```

## Test

```bash
flutter analyze
flutter test
flutter build apk --debug
```

`flutter test` covers room-code generation/validation, protocol parsing of events and ICE candidates, signaling request shapes against the exact `server.js` endpoints, fingerspelling conversion, and the fingerspelling widget.

## Signaling protocol

All requests are polled over HTTP with `since` cursors, matching `public/app.js`:

- `GET /api/config?room=<code>` → `iceServers`
- `POST/GET /api/rooms/<id>/offer` (`{sdp}`)
- `POST/GET /api/rooms/<id>/answer` (`{sdp}`)
- `POST/GET /api/rooms/<id>/candidates?since=n` (`{candidate, from}`)
- `POST/GET /api/rooms/<id>/events?since=n` (`{type, text, from}`; `type` ∈ `caption`, `message`, `status`; `from` ∈ `deaf`, `hearing`)

The room code is the bearer credential — share it only with the person you intend to talk to. See the root [Security model](../README.md#security-model).
