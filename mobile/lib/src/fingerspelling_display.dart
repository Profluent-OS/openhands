import 'package:material_ui/material_ui.dart';

import 'fingerspelling.dart';

/// Visual fingerspelling output: animates through the A–Z letters of
/// [text] one at a time, holds on the final letter, and offers a Replay
/// action. A new [text] (fresh incoming caption/message) restarts the
/// animation automatically.
class FingerspellingDisplay extends StatefulWidget {
  const FingerspellingDisplay({
    super.key,
    required this.text,
    this.letterDuration = const Duration(milliseconds: 450),
  });

  /// Incoming caption/message text to spell out.
  final String text;

  /// How long each letter stays on screen.
  final Duration letterDuration;

  @override
  State<FingerspellingDisplay> createState() => _FingerspellingDisplayState();
}

class _FingerspellingDisplayState extends State<FingerspellingDisplay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  List<String> _letters = const <String>[];

  @override
  void initState() {
    super.initState();
    _letters = fingerspellingLetters(widget.text);
    _controller = AnimationController(vsync: this, duration: _duration);
    _play();
  }

  Duration get _duration => widget.letterDuration * _letters.length;

  void _play() {
    if (_letters.isEmpty) return;
    _controller.forward(from: 0);
  }

  @override
  void didUpdateWidget(covariant FingerspellingDisplay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.text != widget.text) {
      _letters = fingerspellingLetters(widget.text);
      _controller.duration = _duration;
      _play();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_letters.isEmpty) {
      return const Card(
        child: Padding(
          padding: EdgeInsets.all(12),
          child: Text(
            'Fingerspelling output appears here for incoming captions '
            'and messages (A–Z letters).',
          ),
        ),
      );
    }
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Fingerspelling',
              style: Theme.of(context).textTheme.labelMedium,
            ),
            const SizedBox(height: 8),
            AnimatedBuilder(
              animation: _controller,
              builder: (context, _) {
                final count = _letters.length;
                var index = (_controller.value * count).floor();
                if (index >= count) index = count - 1;
                if (index < 0) index = 0;
                return Column(
                  children: [
                    Text(
                      _letters[index],
                      key: const Key('fingerspelling-letter'),
                      style: Theme.of(context)
                          .textTheme
                          .displayMedium
                          ?.copyWith(fontWeight: FontWeight.bold),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${index + 1} / $count',
                      style: Theme.of(context).textTheme.labelSmall,
                      textAlign: TextAlign.center,
                    ),
                  ],
                );
              },
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton.icon(
                  key: const Key('fingerspelling-replay'),
                  onPressed: _play,
                  icon: const Icon(Icons.replay),
                  label: const Text('Replay'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
