import 'package:material_ui/material_ui.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../src/call_controller.dart';
import '../src/fingerspelling_display.dart';

/// Call screen: local/remote video, live caption, fingerspelling output,
/// bidirectional text relay, and Leave/error recovery back to the lobby.
class CallScreen extends StatefulWidget {
  const CallScreen({super.key, required this.controller});

  final CallController controller;

  @override
  State<CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends State<CallScreen> {
  final RTCVideoRenderer _localRenderer = RTCVideoRenderer();
  final RTCVideoRenderer _remoteRenderer = RTCVideoRenderer();
  final TextEditingController _messageController = TextEditingController();
  final ScrollController _messagesScroll = ScrollController();
  bool _renderersReady = false;

  @override
  void initState() {
    super.initState();
    Future.wait([
      _localRenderer.initialize(),
      _remoteRenderer.initialize(),
    ]).then((_) {
      if (mounted) setState(() => _renderersReady = true);
    });
    widget.controller.addListener(_onControllerChanged);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onControllerChanged);
    _messageController.dispose();
    _messagesScroll.dispose();
    _localRenderer.srcObject = null;
    _remoteRenderer.srcObject = null;
    _localRenderer.dispose();
    _remoteRenderer.dispose();
    super.dispose();
  }

  void _onControllerChanged() {
    _bindStreams();
    _scrollToBottom();
    setState(() {});
  }

  void _bindStreams() {
    if (!_renderersReady) return;
    final controller = widget.controller;
    final local = controller.localStream;
    if (local != null && !identical(_localRenderer.srcObject, local)) {
      _localRenderer.srcObject = local;
    }
    final remote = controller.remoteStream;
    if (remote != null && !identical(_remoteRenderer.srcObject, remote)) {
      _remoteRenderer.srcObject = remote;
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_messagesScroll.hasClients) return;
      _messagesScroll.jumpTo(_messagesScroll.position.maxScrollExtent);
    });
  }

  Future<void> _send() async {
    final text = _messageController.text;
    _messageController.clear();
    await widget.controller.sendMessage(text);
  }

  Future<void> _leave() async {
    await widget.controller.leave();
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          'Room ${controller.roomId}',
          key: const Key('callRoomLabel'),
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          TextButton.icon(
            key: const Key('leaveButton'),
            onPressed: _leave,
            icon: const Icon(Icons.call_end),
            label: const Text('Leave'),
          ),
        ],
      ),
      body: AnimatedBuilder(
        animation: controller,
        builder: (context, _) {
          _bindStreams();
          final connectionLabel =
              controller.connectionState?.name ?? 'new';
          return Column(
            children: [
              if (controller.error != null)
                Material(
                  color: Theme.of(context).colorScheme.errorContainer,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            controller.error!,
                            style: TextStyle(
                              color: Theme.of(context)
                                  .colorScheme
                                  .onErrorContainer,
                            ),
                          ),
                        ),
                        TextButton(
                          onPressed: controller.clearError,
                          child: const Text('Dismiss'),
                        ),
                      ],
                    ),
                  ),
                ),
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 6,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        controller.status,
                        key: const Key('callStatus'),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                    Text(
                      connectionLabel,
                      key: const Key('connectionState'),
                      style: Theme.of(context).textTheme.labelSmall,
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: AspectRatio(
                  aspectRatio: 4 / 3,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: _renderersReady
                            ? RTCVideoView(
                                _remoteRenderer,
                                objectFit: RTCVideoViewObjectFit
                                    .RTCVideoViewObjectFitCover,
                                placeholderBuilder: (context) => const Center(
                                  child: Text(
                                    'Waiting for peer video…',
                                    key: Key('remotePlaceholder'),
                                  ),
                                ),
                              )
                            : const SizedBox.shrink(),
                      ),
                      Positioned(
                        right: 8,
                        top: 8,
                        width: 96,
                        height: 128,
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: _renderersReady
                              ? RTCVideoView(
                                  _localRenderer,
                                  mirror: true,
                                  objectFit: RTCVideoViewObjectFit
                                      .RTCVideoViewObjectFitCover,
                                )
                              : Container(color: Colors.black12),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (controller.caption.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                  child: Container(
                    key: const Key('captionBox'),
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: Theme.of(context).colorScheme.surfaceContainerHighest,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      controller.caption,
                      style: Theme.of(context).textTheme.bodyLarge,
                    ),
                  ),
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                child: FingerspellingDisplay(
                  text: controller.fingerspellingText,
                ),
              ),
              Expanded(
                child: ListView.builder(
                  key: const Key('messageList'),
                  controller: _messagesScroll,
                  padding: const EdgeInsets.all(12),
                  itemCount: controller.messages.length,
                  itemBuilder: (context, index) {
                    final message = controller.messages[index];
                    final who = message.isMe ? 'you' : message.from;
                    return Align(
                      alignment: message.isMe
                          ? Alignment.centerRight
                          : Alignment.centerLeft,
                      child: Container(
                        margin: const EdgeInsets.symmetric(vertical: 2),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: message.isMe
                              ? Theme.of(context).colorScheme.primaryContainer
                              : Theme.of(context)
                                  .colorScheme
                                  .surfaceContainerHighest,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text('$who: ${message.text}'),
                      ),
                    );
                  },
                ),
              ),
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const Key('messageInput'),
                          controller: _messageController,
                          maxLength: 1000,
                          decoration: const InputDecoration(
                            counterText: '',
                            hintText: 'Type a message…',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                          onSubmitted: (_) => _send(),
                        ),
                      ),
                      const SizedBox(width: 8),
                      IconButton.filled(
                        key: const Key('sendButton'),
                        onPressed: _send,
                        icon: const Icon(Icons.send),
                        tooltip: 'Send',
                      ),
                    ],
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}
