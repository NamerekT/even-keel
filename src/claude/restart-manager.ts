/**
 * Restart Manager names every process that has a file open (its own program and loaded libraries too), which no other
 * call of Windows does without elevation. The C# of `[Holders]::Of(file)`, for `Add-Type` in a PowerShell script.
 */
export const HOLDERS = `using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Holders {
  [StructLayout(LayoutKind.Sequential)] struct Unique { public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info {
    public Unique Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session;
    [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint handle, uint files, string[] names, uint apps, IntPtr a, uint services, IntPtr s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] Info[] infos, ref uint reasons);
  public static int[] Of(string file) {
    uint handle;
    Check(RmStartSession(out handle, 0, new StringBuilder(64)));
    try {
      Check(RmRegisterResources(handle, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero));
      for (uint size = 32; ; size *= 4) {
        uint needed, count = size, reasons = 0;
        var infos = new Info[size];
        int code = RmGetList(handle, out needed, ref count, infos, ref reasons);
        if (code == 234 && size < 8192) continue;
        Check(code);
        var pids = new List<int>();
        for (int i = 0; i < count; i++) pids.Add(infos[i].Process.Pid);
        return pids.ToArray();
      }
    } finally { RmEndSession(handle); }
  }
  static void Check(int code) { if (code != 0) throw new Exception("Restart Manager error " + code); }
}`
