import 'dart:convert';
import 'dart:io';

import 'protocol.dart';

/// Thrown when the relay answers with a non-2xx status. [message] is the
/// server's `error` field when present (same behaviour as the web client).
class SignalingException implements Exception {
  SignalingException(this.message);

  final String message;

  @override
  String toString() => message;
}

typedef Json = Map<String, dynamic>;

/// HTTP signaling client for the relay — plain `dart:io` [HttpClient]
/// against the exact endpoints implemented in `server.js`. No WebSocket:
/// offer/answer/ICE/events are all polled with `since` cursors, exactly
/// like `public/app.js`.
class SignalingClient {
  SignalingClient({required this.baseUrl, HttpClient? httpClient})
      : _http = httpClient ?? HttpClient() {
    _http.connectionTimeout = const Duration(seconds: 10);
    _http.idleTimeout = const Duration(seconds: 30);
  }

  /// Base URL of the relay, e.g. `http://10.0.2.2:3000`.
  final String baseUrl;
  final HttpClient _http;

  Uri _uri(String path) {
    final base = baseUrl.replaceFirst(RegExp(r'/+$'), '');
    return Uri.parse('$base$path');
  }

  static String _roomPath(String room, String action) =>
      '/api/rooms/${Uri.encodeComponent(room)}/$action';

  Future<Json> _send(String method, String path, {Object? body}) async {
    final request = await _http.openUrl(method, _uri(path));
    request.headers.contentType = ContentType.json;
    if (body != null) {
      request.write(jsonEncode(body));
    }
    final response = await request.close();
    final raw = await response.transform(utf8.decoder).join();
    Json payload = const <String, dynamic>{};
    if (raw.isNotEmpty) {
      try {
        final decoded = jsonDecode(raw);
        if (decoded is Json) payload = decoded;
      } catch (_) {
        // Non-JSON body: keep the empty payload and report the status below.
      }
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw SignalingException(
        payload['error']?.toString() ?? 'request failed: ${response.statusCode}',
      );
    }
    return payload;
  }

  /// `GET /api/config?room=<code>` → ICE servers, with the same fallback to
  /// the default STUN server the web client uses when the call fails.
  Future<List<dynamic>> fetchIceServers(String room) async {
    try {
      final payload = await _send(
        'GET',
        '/api/config?room=${Uri.encodeComponent(room)}',
      );
      final servers = payload['iceServers'];
      if (servers is List && servers.isNotEmpty) {
        return servers;
      }
    } catch (_) {
      // Fall through to the default, mirroring `loadConfig()` in app.js.
    }
    return defaultIceServers;
  }

  /// `POST /api/rooms/<id>/offer` `{sdp}` → 201.
  Future<void> postOffer(String room, String sdp) => _send(
        'POST',
        _roomPath(room, 'offer'),
        body: <String, dynamic>{'sdp': sdp},
      );

  /// `GET /api/rooms/<id>/offer` → `{sdp}` (null before the offer exists).
  Future<String?> fetchOffer(String room) async =>
      _fetchSdp(await _send('GET', _roomPath(room, 'offer')));

  /// `POST /api/rooms/<id>/answer` `{sdp}` → 201.
  Future<void> postAnswer(String room, String sdp) => _send(
        'POST',
        _roomPath(room, 'answer'),
        body: <String, dynamic>{'sdp': sdp},
      );

  /// `GET /api/rooms/<id>/answer` → `{sdp}` (null before the answer exists).
  Future<String?> fetchAnswer(String room) async =>
      _fetchSdp(await _send('GET', _roomPath(room, 'answer')));

  static String? _fetchSdp(Json payload) {
    final sdp = payload['sdp'];
    return sdp is String && sdp.isNotEmpty ? sdp : null;
  }

  /// `POST /api/rooms/<id>/candidates` `{candidate, from}` → 201.
  Future<void> postCandidate(
    String room, {
    required Object candidate,
    required String from,
  }) =>
      _send(
        'POST',
        _roomPath(room, 'candidates'),
        body: <String, dynamic>{'candidate': candidate, 'from': from},
      );

  /// `GET /api/rooms/<id>/candidates?since=n` → `{candidates:[...]}`.
  Future<List<RelayCandidate>> fetchCandidates(String room, int since) async {
    final payload =
        await _send('GET', '${_roomPath(room, 'candidates')}?since=$since');
    return parseCandidates(payload);
  }

  /// `POST /api/rooms/<id>/events` `{type, text, from}` → 201 `{seq}`.
  Future<int> postEvent(
    String room, {
    required String type,
    required String text,
    required String from,
  }) async {
    final payload = await _send(
      'POST',
      _roomPath(room, 'events'),
      body: <String, dynamic>{'type': type, 'text': text, 'from': from},
    );
    final seq = payload['seq'];
    return seq is int ? seq : 0;
  }

  /// `GET /api/rooms/<id>/events?since=n` → `{events:[...]}`.
  Future<List<RelayEvent>> fetchEvents(String room, int since) async {
    final payload =
        await _send('GET', '${_roomPath(room, 'events')}?since=$since');
    return parseEvents(payload);
  }

  void close() => _http.close(force: true);
}
