import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:openhands_access/src/fingerspelling.dart';
import 'package:openhands_access/src/fingerspelling_display.dart';

void main() {
  group('fingerspellingLetters', () {
    test('converts mixed-case text to an A–Z sequence', () {
      expect(fingerspellingLetters('Hello World!'), <String>[
        'H',
        'E',
        'L',
        'L',
        'O',
        'W',
        'O',
        'R',
        'L',
        'D',
      ]);
    });

    test('uppercases lowercase input', () {
      expect(fingerspellingLetters('abc'), <String>['A', 'B', 'C']);
      expect(fingerspellingLetters('aBc'), <String>['A', 'B', 'C']);
    });

    test('drops digits, punctuation and spaces', () {
      expect(fingerspellingLetters('123'), isEmpty);
      expect(fingerspellingLetters('!!!'), isEmpty);
      expect(fingerspellingLetters('hi 2 all!'), <String>[
        'H',
        'I',
        'A',
        'L',
        'L',
      ]);
      expect(fingerspellingLetters(''), isEmpty);
    });

    test('keeps letter order for longer captions', () {
      expect(
        fingerspellingLetters('The quick brown fox'),
        'THEQUICKBROWNFOX'.split(''),
      );
    });
  });

  group('FingerspellingDisplay widget', () {
    testWidgets('shows a placeholder when there is no text',
        (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: FingerspellingDisplay(text: '')),
        ),
      );
      expect(find.byType(Text), findsWidgets);
      expect(find.byKey(const Key('fingerspelling-letter')), findsNothing);
    });

    testWidgets('animates through the letters of the incoming text',
        (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: FingerspellingDisplay(text: 'Hi')),
        ),
      );
      final letter = find.byKey(const Key('fingerspelling-letter'));
      expect(letter, findsOneWidget);
      expect(tester.widget<Text>(letter).data, 'H');

      // Advance past the first letter's duration.
      await tester.pump(const Duration(milliseconds: 500));
      expect(tester.widget<Text>(letter).data, 'I');
      await tester.pumpAndSettle();
    });

    testWidgets('replay restarts the animation from the first letter',
        (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: FingerspellingDisplay(text: 'Hi')),
        ),
      );
      final letter = find.byKey(const Key('fingerspelling-letter'));
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      expect(tester.widget<Text>(letter).data, 'I');

      await tester.tap(find.byKey(const Key('fingerspelling-replay')));
      await tester.pump();
      expect(tester.widget<Text>(letter).data, 'H');
      await tester.pumpAndSettle();
    });

    testWidgets('new text restarts the animation', (tester) async {
      const key = Key('display');
      Widget build(String text) => MaterialApp(
            home: Scaffold(
              body: FingerspellingDisplay(key: key, text: text),
            ),
          );

      await tester.pumpWidget(build('Hi'));
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      final letter = find.byKey(const Key('fingerspelling-letter'));
      expect(tester.widget<Text>(letter).data, 'I');

      await tester.pumpWidget(build('Bye'));
      await tester.pump();
      expect(tester.widget<Text>(letter).data, 'B');
      await tester.pumpAndSettle();
      expect(tester.widget<Text>(letter).data, 'E');
    });
  });
}
