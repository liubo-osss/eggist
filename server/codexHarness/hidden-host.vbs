Option Explicit
If WScript.Arguments.Count <> 4 Then WScript.Quit 1
Dim shell, command, i
Set shell = CreateObject("WScript.Shell")
command = ""
For i = 0 To 3
  If InStr(WScript.Arguments(i), Chr(34)) > 0 Then WScript.Quit 1
Next
command = Chr(34) & WScript.Arguments(0) & Chr(34) & " " & Chr(34) & WScript.Arguments(1) & Chr(34)
command = command & " --helper " & Chr(34) & WScript.Arguments(2) & Chr(34) & " " & Chr(34) & WScript.Arguments(3) & Chr(34)
shell.Run command, 0, False
