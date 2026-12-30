import 'package:material_ui/material_ui.dart';

import 'screens/call_screen.dart';
import 'screens/lobby_screen.dart';
import 'src/call_controller.dart';

void main() {
  runApp(const OpenHandsAccessApp());
}

class OpenHandsAccessApp extends StatefulWidget {
  const OpenHandsAccessApp({super.key});

  @override
  State<OpenHandsAccessApp> createState() => _OpenHandsAccessAppState();
}

class _OpenHandsAccessAppState extends State<OpenHandsAccessApp> {
  final CallController _controller = CallController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'OpenHands Access',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: Colors.indigo),
        useMaterial3: true,
      ),
      home: AnimatedBuilder(
        animation: _controller,
        builder: (context, _) {
          return _controller.screen == AppScreen.call
              ? CallScreen(controller: _controller)
              : LobbyScreen(controller: _controller);
        },
      ),
    );
  }
}
