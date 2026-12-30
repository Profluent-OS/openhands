import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../src/call_controller.dart';
import '../src/room_code.dart';

/// Default base URL of the relay: `10.0.2.2` is the Android emulator's
/// alias for the host loopback, where `server.js` listens on port 3000.
const String defaultServerUrl = 'http://10.0.2.2:3000';

/// Lobby: server URL, room code, share link and role selection — plus the
/// same privacy/scope honesty statement as the web app.
class LobbyScreen extends StatefulWidget {
  const LobbyScreen({super.key, required this.controller});

  final CallController controller;

  @override
  State<LobbyScreen> createState() => _LobbyScreenState();
}

class _LobbyScreenState extends State<LobbyScreen> {
  late final TextEditingController _serverController;
  late final TextEditingController _roomController;
  bool _joining = false;

  @override
  void initState() {
    super.initState();
    _serverController = TextEditingController(text: defaultServerUrl);
    _roomController = TextEditingController(text: generateRoomCode());
  }

  @override
  void dispose() {
    _serverController.dispose();
    _roomController.dispose();
    super.dispose();
  }

  Future<void> _join(String role) async {
    if (_joining) return;
    setState(() => _joining = true);
    await widget.controller.join(
      serverUrl: _serverController.text.trim(),
      role: role,
      room: _roomController.text,
    );
    if (mounted) setState(() => _joining = false);
  }

  void _newRoomCode() {
    _roomController.text = generateRoomCode();
    widget.controller.clearError();
    widget.controller.announce('New room code generated.');
  }

  Future<void> _copyShareLink() async {
    final room = _roomController.text.trim();
    final base = _serverController.text.trim().replaceFirst(RegExp(r'/+$'), '');
    final link = '$base/?room=${Uri.encodeComponent(room)}';
    await Clipboard.setData(ClipboardData(text: link));
    if (!mounted) return;
    widget.controller.announce('Room link copied.');
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Room link copied to clipboard.')),
    );
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    return Scaffold(
      appBar: AppBar(title: const Text('OpenHands Access')),
      body: AnimatedBuilder(
        animation: controller,
        builder: (context, _) {
          return SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (controller.error != null)
                  _ErrorBanner(
                    message: controller.error!,
                    onDismiss: controller.clearError,
                  ),
                const SizedBox(height: 16),
                TextField(
                  key: const Key('serverUrlField'),
                  controller: _serverController,
                  decoration: const InputDecoration(
                    labelText: 'Server URL',
                    helperText: 'Default http://10.0.2.2:3000 (Android '
                        'emulator → host machine)',
                    border: OutlineInputBorder(),
                  ),
                  keyboardType: TextInputType.url,
                ),
                const SizedBox(height: 16),
                TextField(
                  key: const Key('roomField'),
                  controller: _roomController,
                  decoration: const InputDecoration(
                    labelText: 'Room code',
                    helperText: '16-64 letters, numbers, - or _',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        key: const Key('newRoomButton'),
                        onPressed: _newRoomCode,
                        icon: const Icon(Icons.casino_outlined),
                        label: const Text('New code'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        key: const Key('copyLinkButton'),
                        onPressed: _copyShareLink,
                        icon: const Icon(Icons.link),
                        label: const Text('Copy share link'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 24),
                Text(
                  'Choose your role',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 8),
                FilledButton.icon(
                  key: const Key('joinDeafButton'),
                  onPressed: _joining ? null : () => _join('deaf'),
                  icon: const Icon(Icons.sign_language),
                  label: const Text('Join as deaf signer'),
                ),
                const SizedBox(height: 8),
                FilledButton.tonalIcon(
                  key: const Key('joinHearingButton'),
                  onPressed: _joining ? null : () => _join('hearing'),
                  icon: const Icon(Icons.hearing),
                  label: const Text('Join as hearing speaker'),
                ),
                const SizedBox(height: 24),
                Text(
                  controller.status,
                  key: const Key('lobbyStatus'),
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                const SizedBox(height: 24),
                const Card(
                  child: Padding(
                    padding: EdgeInsets.all(12),
                    child: Text(
                      'Privacy & scope: this app is a relay aid for English '
                      'text captions, chat and fingerspelling output during a '
                      'video call — not a substitute for a qualified '
                      'interpreter. Media flows peer-to-peer over WebRTC; the '
                      'server only relays signaling, text and captions.',
                    ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.message, required this.onDismiss});

  final String message;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const Key('errorBanner'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.errorContainer,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              message,
              style: TextStyle(
                color: Theme.of(context).colorScheme.onErrorContainer,
              ),
            ),
          ),
          IconButton(
            onPressed: onDismiss,
            icon: const Icon(Icons.close),
            tooltip: 'Dismiss',
          ),
        ],
      ),
    );
  }
}
