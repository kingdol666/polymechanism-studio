Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
  [Win]::ShowWindow($_.MainWindowHandle, 9) | Out-Null
  [Win]::SetForegroundWindow($_.MainWindowHandle) | Out-Null
  Write-Output ("restored " + $_.Id)
}
