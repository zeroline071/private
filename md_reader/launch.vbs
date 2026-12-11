' md-reader launcher: kill any previous server, start a fresh one (hidden),
' then it opens an Edge/Chrome app window. Accepts an optional .md path arg.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = appDir

' Kill any previous md-reader server.js node process so the latest code runs.
ps = "Get-CimInstance Win32_Process -Filter ""Name='node.exe'"" | Where-Object { $_.CommandLine -like '*md_reader*server.js*' -or $_.CommandLine -like '*md-reader*server.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
sh.Run "powershell -NoProfile -WindowStyle Hidden -Command """ & ps & """", 0, True

' Give the port a moment to free up.
WScript.Sleep 400

If WScript.Arguments.Count > 0 Then
  cmd = "node """ & appDir & "\server.js"" """ & WScript.Arguments(0) & """"
Else
  cmd = "node """ & appDir & "\server.js"""
End If

sh.Run cmd, 0, False
