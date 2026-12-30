import 'dart:convert';
import 'dart:math';

/// Room-id rules mirrored exactly from `server.js` (`ROOM_ID_RE` and
/// `WEAK_ROOM_IDS`) so a code the app generates is always accepted by the
/// relay and vice versa.
final RegExp roomIdPattern = RegExp(r'^[A-Za-z0-9_-]{16,64}$');

const Set<String> weakRoomWords = {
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
};

/// Generate a 96-bit random, URL-safe room code (16 base64url characters),
/// matching `generateRoomId()` in `public/app.js`.
String generateRoomCode({Random? random}) {
  final rng = random ?? Random.secure();
  final bytes = List<int>.generate(12, (_) => rng.nextInt(256));
  return base64Url.encode(bytes).replaceAll('=', '');
}

/// A room code is valid when it matches [roomIdPattern] and is not one of
/// the weak, guessable words (checked case-insensitively).
bool isValidRoomCode(String id) {
  if (!roomIdPattern.hasMatch(id)) return false;
  if (weakRoomWords.contains(id.toLowerCase())) return false;
  return true;
}
