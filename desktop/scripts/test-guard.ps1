<#
  Runs beside an automated launch of the app (HL_TEST_WINDOW=minimized), until -StopFile exists or -MaxSeconds pass:
  - mutes the app's audio sessions in the Windows Volume Mixer (Core Audio ISimpleAudioVolume.SetMute), by process;
  - watches whether any window of the app comes to the front (the foreground window) or is shown un-minimized.
  The app's processes are -RootPid and all its descendants (refreshed every second); with no -RootPid, every process
  named in -ProcessName. Writes a JSON summary to -OutFile at the end. No third-party tools.
  Windows remembers a mute per program path (the Volume Mixer's PropertyStore), so a mute must be undone while the
  session still exists, or the program stays muted later (from source that is desktop/node_modules/electron, which
  npm start uses too). Create -ReleaseFile before the app quits: the guard unmutes every session it muted, mutes no
  more, and writes <ReleaseFile>.done. -StopFile does the same before it ends.

  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-guard.ps1 -RootPid 1234 -StopFile x.stop -OutFile x.json
#>
param(
  [int[]]$RootPid = @(),
  [string[]]$ProcessName = @('Hollow Lantern'),
  [string]$StopFile = '',
  [string]$OutFile = '',
  [string]$ReadyFile = '',
  [string]$ReleaseFile = '',
  [int]$IntervalMs = 100,
  [int]$MaxSeconds = 1800
)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace HlGuard {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int Item(int index, out IMMDevice device);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr guid, int flags, out IntPtr control);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr guid, int flags, out IntPtr volume);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
  }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
  }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid ctx);
    [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
    [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid ctx);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(ref Guid g, ref Guid ctx);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetProcessId(out uint pid);
  }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
    [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute(bool mute, ref Guid ctx);
    [PreserveSig] int GetMute(out bool mute);
  }

  public static class Audio {
    /// Mutes every audio session (all active output devices) whose process id is in pids.
    /// Returns "pid:sessionInstanceId" for each session that was muted now (it was not muted before).
    public static List<string> MuteProcesses(HashSet<uint> pids) { return Visit(pids, null); }

    /// Unmutes the sessions in keys ("pid:sessionInstanceId", as MuteProcesses returned them) that still exist.
    public static List<string> Unmute(HashSet<string> keys) { return Visit(null, keys); }

    static List<string> Visit(HashSet<uint> pids, HashSet<string> unmute) {
      var muted = new List<string>();
      var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
      IMMDeviceCollection devs;
      if (en.EnumAudioEndpoints(0 /* eRender */, 1 /* ACTIVE */, out devs) != 0) return muted;
      int n; devs.GetCount(out n);
      var iid = typeof(IAudioSessionManager2).GUID;
      for (int i = 0; i < n; i++) {
        IMMDevice dev; if (devs.Item(i, out dev) != 0) continue;
        object o; if (dev.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out o) != 0) continue;
        var mgr = (IAudioSessionManager2)o;
        IAudioSessionEnumerator sessions; if (mgr.GetSessionEnumerator(out sessions) != 0) continue;
        int c; sessions.GetCount(out c);
        for (int j = 0; j < c; j++) {
          IAudioSessionControl2 s; if (sessions.GetSession(j, out s) != 0) continue;
          uint pid; s.GetProcessId(out pid);
          string sid; s.GetSessionInstanceIdentifier(out sid);
          string key = pid + ":" + sid;
          var vol = (ISimpleAudioVolume)s;
          var ctx = Guid.Empty;
          bool was; vol.GetMute(out was);
          if (unmute != null) {
            if (unmute.Contains(key) && was) { vol.SetMute(false, ref ctx); muted.Add(key); }
            continue;
          }
          if (!pids.Contains(pid) || was) continue;
          vol.SetMute(true, ref ctx);
          muted.Add(key);
        }
      }
      return muted;
    }
  }

  public static class Win {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    struct RECT { public int L, T, R, B; }

    static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }

    /// "pid|hwnd|title" of the foreground window, or "" when it is not one of pids.
    public static string Foreground(HashSet<uint> pids) {
      var h = GetForegroundWindow();
      if (h == IntPtr.Zero) return "";
      uint pid; GetWindowThreadProcessId(h, out pid);
      return pids.Contains(pid) ? pid + "|" + h.ToInt64() + "|" + Title(h) : "";
    }

    /// "pid|hwnd|title|WxH@X,Y" of each visible, not minimized, top-level window (no owner) of pids that has a size.
    public static List<string> Shown(HashSet<uint> pids) {
      var list = new List<string>();
      EnumWindows((h, l) => {
        uint pid; GetWindowThreadProcessId(h, out pid);
        if (!pids.Contains(pid) || !IsWindowVisible(h) || IsIconic(h)) return true;
        RECT r; GetWindowRect(h, out r);
        int w = r.R - r.L, hh = r.B - r.T;
        if (w <= 1 || hh <= 1) return true;
        list.Add(pid + "|" + h.ToInt64() + "|" + Title(h) + "|" + w + "x" + hh + "@" + r.L + "," + r.T);
        return true;
      }, IntPtr.Zero);
      return list;
    }
  }
}
'@

function Get-Targets {
  $set = New-Object 'System.Collections.Generic.HashSet[uint32]'
  if ($RootPid.Count -gt 0) {
    $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
    $queue = New-Object System.Collections.Queue
    foreach ($p in $RootPid) { [void]$set.Add([uint32]$p); $queue.Enqueue([uint32]$p) }
    while ($queue.Count -gt 0) {
      $parent = $queue.Dequeue()
      foreach ($c in $all) {
        if ($c.ParentProcessId -eq $parent -and $set.Add([uint32]$c.ProcessId)) { $queue.Enqueue([uint32]$c.ProcessId) }
      }
    }
  } else {
    foreach ($p in (Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)) { [void]$set.Add([uint32]$p.Id) }
  }
  return , $set
}

$start = Get-Date
$foreground = New-Object System.Collections.ArrayList
$shown = New-Object System.Collections.ArrayList
$muted = New-Object System.Collections.ArrayList
$seenPids = New-Object 'System.Collections.Generic.HashSet[uint32]'
$lastFg = ''
$shownKeys = @{}
$unmuted = New-Object System.Collections.ArrayList
$mutedKeys = New-Object 'System.Collections.Generic.HashSet[string]'
$released = $false
function Release-Mutes([double]$t) {
  if ($script:released) { return }
  $script:released = $true
  if ($script:mutedKeys.Count -gt 0) {
    try { foreach ($k in [HlGuard.Audio]::Unmute($script:mutedKeys)) { [void]$script:unmuted.Add([ordered]@{ t = $t; session = $k }) } } catch { }
  }
  if ($ReleaseFile) { Set-Content -LiteralPath "$ReleaseFile.done" -Value 'released' }
}
$targets = Get-Targets
$lastRefresh = Get-Date
$ticks = 0
if ($ReadyFile) { Set-Content -LiteralPath $ReadyFile -Value 'ready' }

while ($true) {
  $now = Get-Date
  $t = [math]::Round(($now - $start).TotalSeconds, 2)
  if (($now - $lastRefresh).TotalMilliseconds -ge 1000) { $targets = Get-Targets; $lastRefresh = $now }
  foreach ($p in $targets) { [void]$seenPids.Add($p) }
  if ($ReleaseFile -and -not $released -and (Test-Path -LiteralPath $ReleaseFile)) { Release-Mutes $t }
  if ($targets.Count -gt 0) {
    if (-not $released) {
      try {
        foreach ($m in [HlGuard.Audio]::MuteProcesses($targets)) { [void]$muted.Add([ordered]@{ t = $t; session = $m }); [void]$mutedKeys.Add($m) }
      } catch { }
    }
    $fg = [HlGuard.Win]::Foreground($targets)
    if ($fg -and $fg -ne $lastFg) { [void]$foreground.Add([ordered]@{ t = $t; window = $fg }) }
    $lastFg = $fg
    foreach ($w in [HlGuard.Win]::Shown($targets)) {
      $key = ($w -split '\|')[1]
      if (-not $shownKeys.ContainsKey($key)) { $e = [ordered]@{ t = $t; until = $t; window = $w }; $shownKeys[$key] = $e; [void]$shown.Add($e) } else { $shownKeys[$key].until = $t }
    }
  }
  $ticks++
  if (($StopFile -and (Test-Path -LiteralPath $StopFile)) -or (($now - $start).TotalSeconds -ge $MaxSeconds)) { Release-Mutes $t; break }
  Start-Sleep -Milliseconds $IntervalMs
}

$summary = [ordered]@{
  seconds = [math]::Round(((Get-Date) - $start).TotalSeconds, 1)
  ticks = $ticks
  processesSeen = $seenPids.Count
  foregroundEvents = @($foreground)
  shownUnminimized = @($shown)
  audioSessionsMuted = @($muted)
  audioSessionsUnmuted = @($unmuted)
}
$json = $summary | ConvertTo-Json -Depth 5
if ($OutFile) { Set-Content -LiteralPath $OutFile -Value $json -Encoding UTF8 } else { $json }
