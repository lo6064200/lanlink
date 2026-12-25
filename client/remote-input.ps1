$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class LanLinkInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extraInfo);
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] p, int cb);
  public static uint TypeUnicode(char ch) {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].u.ki.wScan = ch; a[0].u.ki.dwFlags = 0x0004;
    a[1].type = 1; a[1].u.ki.wScan = ch; a[1].u.ki.dwFlags = 0x0004 | 0x0002;
    return SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void KeyDown(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); }
  public static void KeyUp(byte vk) { keybd_event(vk, 0, 2, UIntPtr.Zero); }
  public static void Mouse(uint flags) { mouse_event(flags, 0, 0, 0, UIntPtr.Zero); }
  public static void Wheel(int delta) { mouse_event(0x0800, 0, 0, delta, UIntPtr.Zero); }
}
"@
[void][LanLinkInput]::SetProcessDPIAware()
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()
$down = @{ left = [uint32]2; right = [uint32]8; middle = [uint32]32 }
$up = @{ left = [uint32]4; right = [uint32]16; middle = [uint32]64 }
while (($line = [Console]::In.ReadLine()) -ne $null) {
  if (-not $line.Trim()) { continue }
  try {
    $msg = ConvertFrom-Json -InputObject $line
    switch ([string]$msg.op) {
      'move' { [void][LanLinkInput]::SetCursorPos([int]$msg.x, [int]$msg.y) }
      'down' { if ($null -ne $msg.x) { [void][LanLinkInput]::SetCursorPos([int]$msg.x, [int]$msg.y) }; $f = $down[[string]$msg.button]; if ($null -ne $f) { [LanLinkInput]::Mouse([uint32]$f) } }
      'up' { if ($null -ne $msg.x) { [void][LanLinkInput]::SetCursorPos([int]$msg.x, [int]$msg.y) }; $f = $up[[string]$msg.button]; if ($null -ne $f) { [LanLinkInput]::Mouse([uint32]$f) } }
      'wheel' { if ($null -ne $msg.x) { [void][LanLinkInput]::SetCursorPos([int]$msg.x, [int]$msg.y) }; [LanLinkInput]::Wheel([int]$msg.deltaY) }
      'keydown' { [LanLinkInput]::KeyDown([byte]$msg.vk) }
      'keyup' { [LanLinkInput]::KeyUp([byte]$msg.vk) }
      'text' { foreach ($ch in ([string]$msg.text).ToCharArray()) { [void][LanLinkInput]::TypeUnicode($ch); Start-Sleep -Milliseconds 1 } }
    }
  } catch { [Console]::Error.WriteLine($_.Exception.Message) }
}
