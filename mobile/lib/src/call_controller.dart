import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'protocol.dart';
import 'room_code.dart';
import 'signaling_client.dart';

/// Which screen the app is on: lobby (configure/join) or call.
enum AppScreen { lobby, call }

/// One chat line in the relay transcript.
class ChatMessage {
  const ChatMessage({required this.text, required this.from, required this.isMe});

  final String text;
  final String from;
  final bool isMe;
}

/// Owns the whole call lifecycle: camera, peer connection, the HTTP
/// signaling poll loops (600 ms signaling / 500 ms events, with `since`
/// cursors exactly like `public/app.js`), the text relay and recovery.
class CallController extends ChangeNotifier {
  CallController();

  // UI state ------------------------------------------------------------
  AppScreen screen = AppScreen.lobby;
  String status = 'Ready.';
  String? error;

  // Call state ----------------------------------------------------------
  String role = '';
  String roomId = '';
  RTCPeerConnectionState? connectionState;
  MediaStream? localStream;
  MediaStream? remoteStream;
  final List<ChatMessage> messages = <ChatMessage>[];

  /// Latest incoming caption, shown verbatim above the transcript.
  String caption = '';

  /// Text driving the fingerspelling display — updated on every incoming
  /// caption or message.
  String fingerspellingText = '';

  // Internals -----------------------------------------------------------
  SignalingClient? _signaling;
  RTCPeerConnection? _pc;
  Timer? _signalTimer;
  Timer? _eventTimer;
  int _candidateSince = 0;
  int _eventSince = 0;
  bool _joining = false;
  bool _signalInFlight = false;
  bool _eventsInFlight = false;
  bool _remoteDescriptionSet = false;
  final List<Map<String, dynamic>> _pendingCandidates = <Map<String, dynamic>>[];

  /// Local messages waiting to be confirmed by the events poll, so an own
  /// message is never shown twice (once locally, once when polled back).
  final List<String> _unconfirmedLocal = <String>[];

  bool get inCall => screen == AppScreen.call;

  void clearError() {
    if (error != null) {
      error = null;
      notifyListeners();
    }
  }

  /// Set the visible status line (used by the lobby for feedback too).
  void announce(String text) {
    status = text;
    notifyListeners();
  }

  /// Join (or create) a room as [role] (`deaf`/`hearing`) via the relay at
  /// [serverUrl]. On success the screen switches to [AppScreen.call].
  Future<void> join({
    required String serverUrl,
    required String role,
    required String room,
  }) async {
    if (_joining || inCall) return;
    final trimmedRoom = room.trim();
    clearError();

    if (!peerRoles.contains(role)) {
      error = 'Role must be "deaf" or "hearing".';
      status = 'Join blocked.';
      notifyListeners();
      return;
    }
    if (!isValidRoomCode(trimmedRoom)) {
      error =
          'Room code must be 16-64 letters, numbers, - or _, and not a common word.';
      status = 'Join blocked.';
      notifyListeners();
      return;
    }

    _joining = true;
    this.role = role;
    roomId = trimmedRoom;
    status = 'Requesting camera…';
    notifyListeners();

    final client = SignalingClient(baseUrl: serverUrl);
    _signaling = client;
    try {
      final iceServers = await client.fetchIceServers(trimmedRoom);
      final local = await navigator.mediaDevices.getUserMedia(<String, dynamic>{
        'audio': role == 'hearing',
        'video': <String, dynamic>{
          'facingMode': 'user',
          'width': 640,
          'height': 480,
        },
      });
      localStream = local;

      final pc = await createPeerConnection(<String, dynamic>{
        'iceServers': iceServers,
      });
      _pc = pc;

      pc.onIceCandidate = (candidate) {
        final active = _signaling;
        if (active == null) return;
        active
            .postCandidate(
              roomId,
              candidate: candidate.toMap(),
              from: role,
            )
            .catchError((Object e) {
          status = _messageOf(e);
          notifyListeners();
        });
      };

      pc.onTrack = (event) {
        if (event.streams.isNotEmpty) {
          remoteStream = event.streams.first;
        }
        notifyListeners();
      };

      pc.onConnectionState = (state) {
        connectionState = state;
        if (state == RTCPeerConnectionState.RTCPeerConnectionStateConnected) {
          status = 'Connected.';
        } else if (state ==
            RTCPeerConnectionState.RTCPeerConnectionStateDisconnected) {
          status = 'Peer disconnected. Trying to recover…';
        } else if (state ==
            RTCPeerConnectionState.RTCPeerConnectionStateFailed) {
          unawaited(_connectionFailed());
        }
        notifyListeners();
      };

      for (final track in local.getTracks()) {
        await pc.addTrack(track, local);
      }

      // Camera is live: show the call screen, then start signaling.
      screen = AppScreen.call;
      notifyListeners();

      if (role == 'deaf') {
        final offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await client.postOffer(trimmedRoom, offer.sdp ?? '');
        status = 'Invite sent. Waiting for the hearing speaker…';
      } else {
        status = 'Waiting for the deaf signer…';
      }

      _startTimers();
    } catch (e) {
      error = _messageOf(e);
      status = 'Join failed.';
      await _reset();
      screen = AppScreen.lobby;
    } finally {
      _joining = false;
      notifyListeners();
    }
  }

  Future<void> _connectionFailed() async {
    await leave();
    error = 'The peer connection failed. Try a new room code or check your network.';
    status = 'Call ended.';
    notifyListeners();
  }

  void _startTimers() {
    _signalTimer ??= Timer.periodic(
      const Duration(milliseconds: 600),
      (_) => _pollSignaling(),
    );
    _eventTimer ??= Timer.periodic(
      const Duration(milliseconds: 500),
      (_) => _pollEvents(),
    );
  }

  /// Offer/answer/ICE poll loop — same cadence and cursor semantics as
  /// `pollSignaling()` in `public/app.js`.
  Future<void> _pollSignaling() async {
    final client = _signaling;
    final pc = _pc;
    if (client == null || pc == null || _signalInFlight) return;
    _signalInFlight = true;
    try {
      if (role == 'deaf' && (await pc.getRemoteDescription()) == null) {
        final sdp = await client.fetchAnswer(roomId);
        if (sdp != null) {
          await pc.setRemoteDescription(RTCSessionDescription(sdp, 'answer'));
          _remoteDescriptionSet = true;
          await _flushPendingCandidates();
          status = 'Answer received. Connecting…';
        }
      }

      if (role == 'hearing' && (await pc.getLocalDescription()) == null) {
        final sdp = await client.fetchOffer(roomId);
        if (sdp != null) {
          await pc.setRemoteDescription(RTCSessionDescription(sdp, 'offer'));
          _remoteDescriptionSet = true;
          await _flushPendingCandidates();
          final answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await client.postAnswer(roomId, answer.sdp ?? '');
          status = 'Answer sent. Connecting…';
        }
      }

      final items = await client.fetchCandidates(roomId, _candidateSince);
      for (final item in items) {
        _candidateSince = advanceCursor(_candidateSince, <int>[item.id]);
        if (item.from == role) continue;
        if (!_remoteDescriptionSet) {
          _pendingCandidates.add(item.candidate);
          continue;
        }
        await _addRemoteCandidate(item.candidate);
      }
    } catch (e) {
      status = _messageOf(e);
    } finally {
      _signalInFlight = false;
      notifyListeners();
    }
  }

  Future<void> _addRemoteCandidate(Map<String, dynamic> data) async {
    final pc = _pc;
    if (pc == null) return;
    final candidate = data['candidate'];
    if (candidate is! String || candidate.isEmpty) return;
    final mid = data['sdpMid'];
    final mLineIndex = data['sdpMLineIndex'];
    await pc.addCandidate(RTCIceCandidate(
      candidate,
      mid is String ? mid : null,
      mLineIndex is int ? mLineIndex : null,
    ));
  }

  Future<void> _flushPendingCandidates() async {
    final pending = List<Map<String, dynamic>>.of(_pendingCandidates);
    _pendingCandidates.clear();
    for (final candidate in pending) {
      await _addRemoteCandidate(candidate);
    }
  }

  /// Event (caption/message/status) poll loop — same cadence and cursor
  /// semantics as `pollEvents()` in `public/app.js`.
  Future<void> _pollEvents() async {
    final client = _signaling;
    if (client == null || _eventsInFlight) return;
    _eventsInFlight = true;
    try {
      final events = await client.fetchEvents(roomId, _eventSince);
      for (final event in events) {
        _eventSince = advanceCursor(_eventSince, <int>[event.seq]);
        switch (event.type) {
          case 'caption':
            caption = event.text;
            if (event.from != role) fingerspellingText = event.text;
          case 'message':
            if (event.from == role && _unconfirmedLocal.remove(event.text)) {
              // Already rendered locally when the user pressed Send.
              break;
            }
            messages.add(ChatMessage(
              text: event.text,
              from: event.from,
              isMe: event.from == role,
            ));
            if (event.from != role) fingerspellingText = event.text;
          case 'status':
            status = event.text;
          default:
            break;
        }
      }
      if (events.isNotEmpty) notifyListeners();
    } catch (e) {
      status = _messageOf(e);
    } finally {
      _eventsInFlight = false;
    }
  }

  /// Send a `message` event over the relay (text capped at
  /// [maxTextChars], matching the server's limit).
  Future<void> sendMessage(String text) async {
    final client = _signaling;
    final trimmed = text.trim();
    if (trimmed.isEmpty || client == null || !inCall) return;
    if (trimmed.length > maxTextChars) {
      error = 'Message too long: maximum $maxTextChars characters.';
      notifyListeners();
      return;
    }

    messages.add(ChatMessage(text: trimmed, from: role, isMe: true));
    _unconfirmedLocal.add(trimmed);
    notifyListeners();

    try {
      await client.postEvent(
        roomId,
        type: 'message',
        text: trimmed,
        from: role,
      );
    } catch (e) {
      // Roll back the optimistic line so a failed send is not shown as sent.
      _unconfirmedLocal.remove(trimmed);
      if (messages.isNotEmpty) messages.removeLast();
      status = _messageOf(e);
      notifyListeners();
    }
  }

  /// Send a `caption` event (speech-to-text output, if available upstream).
  Future<void> sendCaption(String text) async {
    final client = _signaling;
    final trimmed = text.trim();
    if (trimmed.isEmpty || client == null || !inCall) return;
    if (trimmed.length > maxTextChars) {
      error = 'Caption too long: maximum $maxTextChars characters.';
      notifyListeners();
      return;
    }
    try {
      await client.postEvent(
        roomId,
        type: 'caption',
        text: trimmed,
        from: role,
      );
      caption = trimmed;
      notifyListeners();
    } catch (e) {
      status = _messageOf(e);
      notifyListeners();
    }
  }

  /// Leave the call: stop timers, close the peer connection, release the
  /// camera/microphone and return to the lobby. Safe to call at any time.
  Future<void> leave() async {
    await _reset();
    screen = AppScreen.lobby;
    status = 'Call ended.';
    notifyListeners();
  }

  Future<void> _reset() async {
    _signalTimer?.cancel();
    _signalTimer = null;
    _eventTimer?.cancel();
    _eventTimer = null;

    final pc = _pc;
    _pc = null;
    if (pc != null) {
      pc.onConnectionState = null;
      pc.onIceCandidate = null;
      pc.onTrack = null;
      try {
        await pc.close();
      } catch (_) {
        // Closing a failed connection can throw; teardown continues anyway.
      }
    }

    final local = localStream;
    localStream = null;
    if (local != null) {
      for (final track in local.getTracks()) {
        try {
          await track.stop();
        } catch (_) {
          // Track may already be stopped by the platform.
        }
      }
    }
    remoteStream = null;

    _signaling?.close();
    _signaling = null;

    role = '';
    roomId = '';
    caption = '';
    fingerspellingText = '';
    messages.clear();
    _unconfirmedLocal.clear();
    _pendingCandidates.clear();
    _candidateSince = 0;
    _eventSince = 0;
    _remoteDescriptionSet = false;
    connectionState = null;
    _joining = false;
    _signalInFlight = false;
    _eventsInFlight = false;
  }

  static String _messageOf(Object error) =>
      error is SignalingException ? error.message : error.toString();
}
