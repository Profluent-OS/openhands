import 'package:flutter_test/flutter_test.dart';
import 'package:openhands_access/src/protocol.dart';

void main() {
  group('parseCandidates', () {
    test('parses well-formed candidates', () {
      final payload = <String, dynamic>{
        'candidates': [
          {
            'id': 1,
            'from': 'deaf',
            'candidate': {
              'candidate': 'candidate:0 1 UDP 2122252543 192.168.1.5 54400 typ host',
              'sdpMid': '0',
              'sdpMLineIndex': 0,
            },
            'at': '2026-12-29T10:00:00.000Z',
          },
          {
            'id': 2,
            'from': 'hearing',
            'candidate': 'candidate:1 1 UDP 1686052607 0.0.0.0 0 typ relay',
            'at': '2026-12-29T10:00:01.000Z',
          },
        ],
      };
      final items = parseCandidates(payload);
      expect(items, hasLength(2));
      expect(items[0].id, 1);
      expect(items[0].from, 'deaf');
      expect(items[0].candidate['sdpMid'], '0');
      expect(items[0].candidate['sdpMLineIndex'], 0);
      expect(items[0].at, '2026-12-29T10:00:00.000Z');
      expect(items[1].id, 2);
      expect(items[1].from, 'hearing');
      expect(items[1].candidate['candidate'], startsWith('candidate:'));
    });

    test('skips malformed entries and non-list payloads', () {
      expect(parseCandidates(const <String, dynamic>{}), isEmpty);
      expect(
        parseCandidates(<String, dynamic>{'candidates': 'nope'}),
        isEmpty,
      );
      final payload = <String, dynamic>{
        'candidates': [
          {'id': 'not-an-int', 'from': 'deaf', 'candidate': 'x'},
          {'id': 3, 'from': 'nope', 'candidate': 'x'},
          {'id': 4, 'from': 'deaf', 'candidate': null},
          {'id': 5, 'from': 'deaf', 'candidate': ''},
          'not a map',
          {
            'id': 6,
            'from': 'hearing',
            'candidate': {'candidate': 'ok'},
          },
        ],
      };
      final items = parseCandidates(payload);
      expect(items, hasLength(1));
      expect(items.single.id, 6);
    });
  });

  group('parseEvents', () {
    test('parses well-formed events', () {
      final payload = <String, dynamic>{
        'events': [
          {
            'seq': 1,
            'type': 'caption',
            'text': 'hello world',
            'from': 'hearing',
            'at': '2026-12-29T10:00:00.000Z',
          },
          {'seq': 2, 'type': 'message', 'text': 'hi', 'from': 'deaf'},
          {'seq': 3, 'type': 'status', 'text': 'Connected.', 'from': 'deaf'},
        ],
      };
      final events = parseEvents(payload);
      expect(events, hasLength(3));
      expect(events[0].seq, 1);
      expect(events[0].type, 'caption');
      expect(events[0].text, 'hello world');
      expect(events[0].from, 'hearing');
      expect(events[1].type, 'message');
      expect(events[2].type, 'status');
      expect(events[2].at, isNull);
    });

    test('skips malformed entries', () {
      final payload = <String, dynamic>{
        'events': [
          {'seq': 'x', 'type': 'caption', 'text': 't', 'from': 'deaf'},
          {'seq': 1, 'type': 'bogus', 'text': 't', 'from': 'deaf'},
          {'seq': 2, 'type': 'caption', 'text': 5, 'from': 'deaf'},
          {'seq': 3, 'type': 'caption', 'text': 't'},
          {'seq': 4, 'type': 'message', 'text': 'ok', 'from': 'deaf'},
        ],
      };
      final events = parseEvents(payload);
      expect(events, hasLength(1));
      expect(events.single.seq, 4);
    });

    test('empty and missing payloads parse to empty lists', () {
      expect(parseEvents(const <String, dynamic>{}), isEmpty);
      expect(parseEvents(<String, dynamic>{'events': null}), isEmpty);
    });
  });

  group('advanceCursor', () {
    test('never regresses and takes the max id/seq', () {
      expect(advanceCursor(0, const []), 0);
      expect(advanceCursor(0, const [1, 5, 3]), 5);
      expect(advanceCursor(5, const [1, 2]), 5);
      expect(advanceCursor(10, const [10]), 10);
      expect(advanceCursor(2, const [7]), 7);
    });

    test('simulates the server "since" filter (id > since)', () {
      // Server returns only items with id > since; cursor must cover all.
      const all = [1, 2, 3, 4];
      var since = 0;
      for (final item in all.where((id) => id > since)) {
        since = advanceCursor(since, [item]);
        expect(item, greaterThan(0));
      }
      expect(since, 4);
      // A second pass with since=4 yields nothing new.
      final next = all.where((id) => id > since).toList();
      expect(next, isEmpty);
    });
  });

  group('role and event type constants', () {
    test('match the server exactly', () {
      expect(peerRoles, containsAll(<String>['deaf', 'hearing']));
      expect(peerRoles, hasLength(2));
      expect(eventTypes, containsAll(<String>['caption', 'message', 'status']));
      expect(eventTypes, hasLength(3));
      expect(isValidPeerRole('deaf'), isTrue);
      expect(isValidPeerRole('hearing'), isTrue);
      expect(isValidPeerRole('signer'), isFalse);
      expect(isValidEventType('caption'), isTrue);
      expect(isValidEventType('translation'), isFalse);
      expect(maxTextChars, 1000);
    });
  });
}
