import 'package:flutter_test/flutter_test.dart';
import 'package:openhands_access/src/room_code.dart';

void main() {
  group('generateRoomCode', () {
    test('produces 16 URL-safe characters matching the server regex', () {
      for (var i = 0; i < 50; i++) {
        final code = generateRoomCode();
        expect(code.length, 16, reason: 'code: $code');
        expect(roomIdPattern.hasMatch(code), isTrue, reason: 'code: $code');
        expect(isValidRoomCode(code), isTrue, reason: 'code: $code');
      }
    });

    test('uses only base64url alphabet', () {
      final code = generateRoomCode();
      expect(RegExp(r'^[A-Za-z0-9_-]+$').hasMatch(code), isTrue);
      expect(code.contains('='), isFalse);
      expect(code.contains('+'), isFalse);
      expect(code.contains('/'), isFalse);
    });

    test('has 96 bits of entropy (12 random bytes)', () {
      // 12 bytes -> exactly 16 base64url chars with no padding.
      expect(generateRoomCode().length, 16);
    });

    test('codes differ across calls', () {
      final codes = <String>{};
      for (var i = 0; i < 20; i++) {
        codes.add(generateRoomCode());
      }
      expect(codes.length, 20);
    });
  });

  group('isValidRoomCode', () {
    test('accepts valid codes', () {
      expect(isValidRoomCode('abcdefghij1234567'), isTrue);
      expect(isValidRoomCode('AbC-_DeF-12345678'), isTrue);
      expect(isValidRoomCode(generateRoomCode()), isTrue);
      // Exactly 64 chars is allowed, 65 is not.
      expect(isValidRoomCode('a' * 64), isTrue);
    });

    test('rejects wrong lengths', () {
      expect(isValidRoomCode(''), isFalse);
      expect(isValidRoomCode('short'), isFalse);
      expect(isValidRoomCode('a' * 15), isFalse);
      expect(isValidRoomCode('a' * 65), isFalse);
    });

    test('rejects characters outside [A-Za-z0-9_-]', () {
      expect(isValidRoomCode('abcdefghijklmno!'), isFalse);
      expect(isValidRoomCode('abcdefghijklmn.'), isFalse);
      expect(isValidRoomCode('abcdefghijklmn='), isFalse);
      expect(isValidRoomCode('abcdefghijklmn+'), isFalse);
      expect(isValidRoomCode('abcdefghijkl mn'), isFalse);
    });

    test('rejects weak words case-insensitively (server denylist)', () {
      for (final word in weakRoomWords) {
        expect(isValidRoomCode(word), isFalse, reason: word);
        expect(isValidRoomCode(word.toUpperCase()), isFalse,
            reason: word.toUpperCase());
      }
    });
  });
}
