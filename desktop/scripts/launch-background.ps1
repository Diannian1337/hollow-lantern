<#
  Starts a program for an automated run without letting it come to the front, waits for it to end and exits with
  its exit code. Used by scripts/release-test.mjs for the portable exe, whose launcher (electron-builder's NSIS stub)
  cannot see HL_TEST_WINDOW: its installer window took the foreground at every launch (release test run 10).
  - The process starts with STARTUPINFO SW_SHOWMINNOACTIVE, so the stub's first windows (the splash and its hidden
    installer window) start minimized and inactive.
  - LockSetForegroundWindow(LSFW_LOCK) for -LockSeconds after the start (or until the program ends), so no process
    can take the foreground then; the user's own Alt or click still works (Windows unlocks it then). It is unlocked
    afterwards. Measured on the build PC: with both, no window of the launch came to the front or was drawn.
  The environment (HL_TEST_WINDOW, HL_USER_DATA, ...) is inherited from the caller.

  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-background.ps1 -Exe <exe> [-ArgList "<args>"]
#>
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$ArgList = '',
  [int]$LockSeconds = 20,
  [string]$PidFile = ''
)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace HlLaunch {
  public static class Native {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO {
      public int cb; public string lpReserved, lpDesktop, lpTitle;
      public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
      public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit, int flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("user32.dll")] public static extern bool LockSetForegroundWindow(uint code);

    const int STARTF_USESHOWWINDOW = 1;
    const short SW_SHOWMINNOACTIVE = 7;
    static IntPtr process;

    public static int Start(string exe, string args) {
      var si = new STARTUPINFO();
      si.cb = Marshal.SizeOf(si);
      si.dwFlags = STARTF_USESHOWWINDOW;
      si.wShowWindow = SW_SHOWMINNOACTIVE;
      PROCESS_INFORMATION pi;
      string cmd = "\"" + exe + "\"" + (string.IsNullOrEmpty(args) ? "" : " " + args);
      if (!CreateProcess(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref si, out pi))
        throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
      CloseHandle(pi.hThread);
      process = pi.hProcess;
      return pi.dwProcessId;
    }

    /// true when the process ended within ms
    public static bool Wait(uint ms) { return WaitForSingleObject(process, ms) == 0; }

    public static int ExitCode() { uint c; GetExitCodeProcess(process, out c); return (int)c; }
  }
}
'@

$locked = [HlLaunch.Native]::LockSetForegroundWindow(1) # LSFW_LOCK
$id = [HlLaunch.Native]::Start($Exe, $ArgList)
if ($PidFile) { Set-Content -LiteralPath $PidFile -Value $id }
[Console]::Out.WriteLine("launched pid $id (foreground lock: $locked)")
$ended = [HlLaunch.Native]::Wait([uint32]($LockSeconds * 1000))
if ($locked) { [void][HlLaunch.Native]::LockSetForegroundWindow(2) } # LSFW_UNLOCK
if (-not $ended) { [void][HlLaunch.Native]::Wait([uint32]::MaxValue) }
exit ([HlLaunch.Native]::ExitCode())
