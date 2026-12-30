/// Fingerspelling conversion: turn arbitrary text into the A–Z letter
/// sequence a visual display animates through. Non-letter characters
/// (digits, punctuation, spaces) are dropped — the display conveys the
/// letter sequence only, matching the app's stated scope (English text
/// relay aid, not full ASL).
List<String> fingerspellingLetters(String text) {
  final out = <String>[];
  for (final rune in text.runes) {
    if (rune >= 0x41 && rune <= 0x5A) {
      out.add(String.fromCharCode(rune));
    } else if (rune >= 0x61 && rune <= 0x7A) {
      out.add(String.fromCharCode(rune - 0x20));
    }
  }
  return out;
}
