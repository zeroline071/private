' md-reader launcher: start the local server hidden, then it opens an
' Edge/Chrome app window. Accepts an optional .md path as the first argument.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = appDir

If WScript.Arguments.Count > 0 Then
  cmd = "node """ & appDir & "\server.js"" """ & WScript.Arguments(0) & """"
Else
  cmd = "node """ & appDir & "\server.js"""
End If

' 0 = hidden window, False = don't wait for it to finish
sh.Run cmd, 0, False
