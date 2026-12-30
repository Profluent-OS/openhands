// Constants and payload parsing for the relay's HTTP signaling protocol.
// Mirrors `server.js`: roles, event types, size limits and the exact JSON
// shapes returned by `GET /api/rooms/<id>/candidates` and `.../events`.

const Set<String> peerRoles = {'deaf', 'hearing'};
const Set<String> eventTypes = {'caption', 'message', 'status'};

/// `MAX_TEXT_CHARS` in server.js — events longer than this are rejected.
const int maxTextChars = 1000;

/// Fallback ICE configuration used when `/api/config` is unreachable,
/// matching the web client's behaviour.
const List<dynamic> defaultIceServers = <dynamic>[
  <String, dynamic>{'urls': 'stun:stun.l.google.com:19302'},
];

bool isValidPeerRole(String value) => peerRoles.contains(value);
bool isValidEventType(String value) => eventTypes.contains(value);

/// One relayed ICE candidate: `{id, from, candidate, at}`.
class RelayCandidate {
  const RelayCandidate({
    required this.id,
    required this.from,
    required this.candidate,
    this.at,
  });

  final int id;
  final String from;

  /// Normalized candidate payload (`{candidate, sdpMid, sdpMLineIndex}`).
  final Map<String, dynamic> candidate;
  final String? at;
}

/// One relayed event: `{seq, type, text, from, at}`.
class RelayEvent {
  const RelayEvent({
    required this.seq,
    required this.type,
    required this.text,
    required this.from,
    this.at,
  });

  final int seq;
  final String type;
  final String text;
  final String from;
  final String? at;
}

/// Parse the `{candidates: [...]}` payload from
/// `GET /api/rooms/<id>/candidates?since=n`. Malformed entries are skipped.
List<RelayCandidate> parseCandidates(Map<String, dynamic> payload) {
  final raw = payload['candidates'];
  if (raw is! List) return const <RelayCandidate>[];
  final out = <RelayCandidate>[];
  for (final item in raw) {
    if (item is! Map) continue;
    final map = Map<String, dynamic>.from(item);
    final id = map['id'];
    final from = map['from'];
    if (id is! int || from is! String || !peerRoles.contains(from)) continue;
    final candidate = _normalizeCandidate(map['candidate']);
    if (candidate == null) continue;
    final at = map['at'];
    out.add(RelayCandidate(
      id: id,
      from: from,
      candidate: candidate,
      at: at is String ? at : null,
    ));
  }
  return out;
}

/// Parse the `{events: [...]}` payload from
/// `GET /api/rooms/<id>/events?since=n`. Malformed entries are skipped.
List<RelayEvent> parseEvents(Map<String, dynamic> payload) {
  final raw = payload['events'];
  if (raw is! List) return const <RelayEvent>[];
  final out = <RelayEvent>[];
  for (final item in raw) {
    if (item is! Map) continue;
    final map = Map<String, dynamic>.from(item);
    final seq = map['seq'];
    final type = map['type'];
    final text = map['text'];
    final from = map['from'];
    if (seq is! int ||
        type is! String ||
        !eventTypes.contains(type) ||
        text is! String ||
        from is! String ||
        !peerRoles.contains(from)) {
      continue;
    }
    final at = map['at'];
    out.add(RelayEvent(
      seq: seq,
      type: type,
      text: text,
      from: from,
      at: at is String ? at : null,
    ));
  }
  return out;
}

/// Advance a `since` cursor to the highest id/seq seen so far. The server
/// returns only items with `id > since`, so the cursor must never regress.
int advanceCursor(int current, Iterable<int> seen) {
  var next = current;
  for (final id in seen) {
    if (id > next) next = id;
  }
  return next;
}

/// The server accepts a candidate as either a raw SDP string or an object;
/// normalize both into the object shape `flutter_webrtc` consumes.
Map<String, dynamic>? _normalizeCandidate(Object? raw) {
  if (raw is String) {
    return raw.isEmpty ? null : <String, dynamic>{'candidate': raw};
  }
  if (raw is Map) {
    final map = Map<String, dynamic>.from(raw);
    final candidate = map['candidate'];
    if (candidate is! String || candidate.isEmpty) return null;
    return map;
  }
  return null;
}
