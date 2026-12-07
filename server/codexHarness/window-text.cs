namespace EggistWindow {
  public static class EditorText {
    public static string NormalizeLineEndings(string text) {
      return (text ?? "").Replace("\r\n", "\n");
    }
    public static string NormalizeReported(string raw, bool hasTrailingPlaceholder) {
      var value=NormalizeLineEndings(raw);
      return hasTrailingPlaceholder && value.EndsWith("\n") ? value.Substring(0,value.Length-1) : value;
    }
    public static string PrepareSetValue(string requested) {
      var value=NormalizeLineEndings(requested);
      // Chromium creates a final BR that ProseMirror reserves for its placeholder.
      return value.EndsWith("\n") ? value+"\n" : value;
    }
  }
}
