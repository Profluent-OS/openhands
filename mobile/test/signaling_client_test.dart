import 'dart:collection';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:openhands_access/src/protocol.dart';
import 'package:openhands_access/src/room_code.dart';
import 'package:openhands_access/src/signaling_client.dart';

/// Verifies the exact request shapes (method, path, query, JSON body) the
/// mobile client sends to the unchanged Node.js relay, using a local
/// `HttpServer` as a stand-in for `server.js`.
void main() {
  late HttpServer server;
  late SignalingClient client;
  late String room;
  final script = Queue<({int status, Map<String, dynamic> json})>();
  final recorded = <RecordedRequest>[];

  setUp(() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    client = SignalingClient(baseUrl: 'http://127.0.0.1:${server.port}');
    room = generateRoomCode();
    script.clear();
    recorded.clear();
    server.listen((request) async {
      final body = await utf8.decoder.bind(request).join();
      recorded.add(RecordedRequest(
        method: request.method,
        path: request.uri.path,
        query: request.uri.queryParameters,
        contentType: request.headers.contentType?.mimeType,
        body: body.isEmpty ? null : jsonDecode(body),
      ));
      final next = script.removeFirst();
      final payload = utf8.encode(jsonEncode(next.json));
      request.response.statusCode = next.status;
      request.response.headers.contentType = ContentType.json;
      request.response.headers.contentLength = payload.length;
      request.response.add(payload);
      await request.response.close();
    });
  });

  tearDown(() async {
    client.close();
    await server.close(force: true);
  });

  group('GET /api/config', () {
    test('requests with ?room= and returns iceServers', () async {
      script.add((
        status: 200,
        json: <String, dynamic>{
          'iceServers': [
            {'urls': 'stun:stun.example.test:3478'},
          ],
        },
      ));
      final servers = await client.fetchIceServers(room);
      final request = recorded.single;
      expect(request.method, 'GET');
      expect(request.path, '/api/config');
      expect(request.query['room'], room);
      expect(servers, hasLength(1));
      expect((servers.first as Map)['urls'], 'stun:stun.example.test:3478');
    });

    test('falls back to the default STUN server on network failure', () async {
      await server.close(force: true);
      final dead = SignalingClient(baseUrl: 'http://127.0.0.1:1');
      final servers = await dead.fetchIceServers(room);
      dead.close();
      expect(servers, defaultIceServers);
    });
  });

  group('offer/answer', () {
    test('POST offer sends {sdp} to /api/rooms/<id>/offer', () async {
      script.add((status: 201, json: <String, dynamic>{'ok': true}));
      await client.postOffer(room, 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n');
      final request = recorded.single;
      expect(request.method, 'POST');
      expect(request.path, '/api/rooms/$room/offer');
      expect(request.contentType, 'application/json');
      expect(request.body, <String, dynamic>{
        'sdp': 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n',
      });
    });

    test('GET offer returns the sdp', () async {
      script.add((status: 200, json: <String, dynamic>{'sdp': 'OFFER-SDP'}));
      expect(await client.fetchOffer(room), 'OFFER-SDP');
      final request = recorded.single;
      expect(request.method, 'GET');
      expect(request.path, '/api/rooms/$room/offer');
      expect(request.query, isEmpty);
    });

    test('GET offer returns null before an offer exists', () async {
      script.add((status: 200, json: <String, dynamic>{'sdp': null}));
      expect(await client.fetchOffer(room), isNull);
      expect(recorded.single.method, 'GET');
    });

    test('POST answer sends {sdp} to /api/rooms/<id>/answer', () async {
      script.add((status: 201, json: <String, dynamic>{'ok': true}));
      await client.postAnswer(room, 'ANSWER-SDP');
      final request = recorded.single;
      expect(request.method, 'POST');
      expect(request.path, '/api/rooms/$room/answer');
      expect(request.body, <String, dynamic>{'sdp': 'ANSWER-SDP'});
    });

    test('GET answer returns the sdp', () async {
      script.add((status: 200, json: <String, dynamic>{'sdp': 'ANSWER-SDP'}));
      expect(await client.fetchAnswer(room), 'ANSWER-SDP');
      final request = recorded.single;
      expect(request.method, 'GET');
      expect(request.path, '/api/rooms/$room/answer');
    });
  });

  group('candidates', () {
    test('POST sends {candidate, from} with a valid peer role', () async {
      script.add((status: 201, json: <String, dynamic>{'ok': true}));
      await client.postCandidate(
        room,
        candidate: <String, dynamic>{
          'candidate': 'candidate:0 1 UDP 1 127.0.0.1 9 typ host',
          'sdpMid': '0',
          'sdpMLineIndex': 0,
        },
        from: 'deaf',
      );
      final request = recorded.single;
      expect(request.method, 'POST');
      expect(request.path, '/api/rooms/$room/candidates');
      final body = request.body as Map<String, dynamic>;
      expect(body.keys, unorderedEquals(<String>['candidate', 'from']));
      expect(body['from'], 'deaf');
      expect((body['candidate'] as Map)['sdpMid'], '0');
    });

    test('GET ?since=n returns parsed candidates and advances the cursor',
        () async {
      script.add((
        status: 200,
        json: <String, dynamic>{
          'candidates': [
            {
              'id': 4,
              'from': 'hearing',
              'candidate': <String, dynamic>{
                'candidate': 'candidate:1 1 UDP 2 127.0.0.1 9 typ host',
                'sdpMid': '0',
                'sdpMLineIndex': 0,
              },
              'at': '2026-12-29T10:00:00.000Z',
            },
          ],
        },
      ));
      final items = await client.fetchCandidates(room, 3);
      final request = recorded.single;
      expect(request.method, 'GET');
      expect(request.path, '/api/rooms/$room/candidates');
      expect(request.query['since'], '3');
      expect(items, hasLength(1));
      expect(items.single.id, 4);
      expect(items.single.from, 'hearing');
      expect(advanceCursor(3, [items.single.id]), 4);
    });
  });

  group('events', () {
    test('POST sends {type, text, from} and returns the seq', () async {
      script.add((status: 201, json: <String, dynamic>{'seq': 7}));
      final seq = await client.postEvent(
        room,
        type: 'caption',
        text: 'hello from speech',
        from: 'hearing',
      );
      final request = recorded.single;
      expect(request.method, 'POST');
      expect(request.path, '/api/rooms/$room/events');
      expect(request.contentType, 'application/json');
      expect(request.body, <String, dynamic>{
        'type': 'caption',
        'text': 'hello from speech',
        'from': 'hearing',
      });
      expect(seq, 7);
    });

    test('GET ?since=n returns parsed events and advances the cursor',
        () async {
      script.add((
        status: 200,
        json: <String, dynamic>{
          'events': [
            {'seq': 5, 'type': 'message', 'text': 'hi there', 'from': 'deaf'},
            {'seq': 6, 'type': 'status', 'text': 'Connected.', 'from': 'deaf'},
          ],
        },
      ));
      final events = await client.fetchEvents(room, 4);
      final request = recorded.single;
      expect(request.path, '/api/rooms/$room/events');
      expect(request.query['since'], '4');
      expect(events, hasLength(2));
      expect(events.first.type, 'message');
      expect(events.last.text, 'Connected.');
      expect(advanceCursor(4, events.map((e) => e.seq)), 6);
    });

    test('propagates the server error message on non-2xx', () async {
      script.add((
        status: 400,
        json: <String, dynamic>{'error': 'text too long'},
      ));
      await expectLater(
        client.postEvent(
          room,
          type: 'message',
          text: 'x' * 1001,
          from: 'deaf',
        ),
        throwsA(
          isA<SignalingException>().having((e) => e.message, 'message',
              'text too long'),
        ),
      );
      expect((recorded.single.body as Map)['text'], hasLength(1001));
    });

    test('propagates rate-limit errors', () async {
      script.add((
        status: 429,
        json: <String, dynamic>{'error': 'too many requests'},
      ));
      await expectLater(
        client.fetchEvents(room, 0),
        throwsA(
          isA<SignalingException>().having(
              (e) => e.message, 'message', 'too many requests'),
        ),
      );
      expect(recorded, hasLength(1));
    });
  });

  test('room id is carried unchanged into the path', () async {
    final weird = 'ab-cd_ef-12345678';
    script.add((status: 201, json: <String, dynamic>{'ok': true}));
    await client.postOffer(weird, 'sdp');
    expect(recorded.single.path, '/api/rooms/$weird/offer');
    expect(isValidRoomCode(weird), isTrue);
  });
}

class RecordedRequest {
  const RecordedRequest({
    required this.method,
    required this.path,
    required this.query,
    required this.contentType,
    required this.body,
  });

  final String method;
  final String path;
  final Map<String, String> query;
  final String? contentType;
  final Object? body;
}
