using System;
using Microsoft.Win32.SafeHandles;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class EggistThreadLink {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr last, string name, string title);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetWindowText(IntPtr h, StringBuilder title, int length);
    [DllImport("kernel32.dll")]
    static extern SafeProcessHandle OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(SafeProcessHandle process, uint flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern int GetPackageFamilyName(SafeProcessHandle process, ref int length, StringBuilder family);
    [DllImport("user32.dll", SetLastError=true)]
    static extern IntPtr SendMessageTimeoutW(IntPtr h, uint msg, IntPtr sender, ref CopyData data,
        uint flags, uint timeout, out IntPtr result);
    [StructLayout(LayoutKind.Sequential)]
    struct CopyData { public IntPtr tag; public int size; public IntPtr bytes; }
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(uint processId);
    [DllImport("user32.dll")]
    static extern bool FlashWindowEx(ref FlashInfo info);
    [StructLayout(LayoutKind.Sequential)]
    struct FlashInfo { public uint size; public IntPtr window; public uint flags, count, timeout; }
    static int navigation;

    static uint ForegroundPid() {
        uint pid;
        return GetWindowThreadProcessId(GetForegroundWindow(),out pid)==0 ? 0 : pid;
    }

    // Only a user-initiated jump from Eggist may clear a target's delayed
    // taskbar attention request. Never activate a window on a background poll.
    static void ClearJumpFlash(uint from, uint pid, int ticket) {
        ThreadPool.QueueUserWorkItem(delegate {
            try {
                using(var app=System.Diagnostics.Process.GetProcessById((int)pid)) {
                    foreach(int delay in new int[]{60,180,320}) {
                        Thread.Sleep(delay);
                        uint current=ForegroundPid(),owner;
                        if(ticket!=Volatile.Read(ref navigation) || (current!=from && current!=pid) || app.HasExited)return;
                        app.Refresh();
                        var window=app.MainWindowHandle;
                        if(window==IntPtr.Zero || GetWindowThreadProcessId(window,out owner)==0 || owner!=pid)continue;
                        var info=new FlashInfo {size=(uint)Marshal.SizeOf(typeof(FlashInfo)),window=window,flags=0}; // FLASHW_STOP
                        FlashWindowEx(ref info);
                    }
                }
            } catch { /* The destination may close immediately after navigation. */ }
        });
    }

    public static bool Navigate(string family, string url) {
        const string prefix = "codex://threads/";
        Guid id;
        if ((family != "OpenAI.Codex_2p2nqsd0c76g0" && family != "OpenAI.CodexBeta_2p2nqsd0c76g0") ||
            !url.StartsWith(prefix, StringComparison.Ordinal) ||
            !Guid.TryParseExact(url.Substring(prefix.Length), "D", out id)) return false;
        var hwnd = IntPtr.Zero;
        while ((hwnd=FindWindowEx(new IntPtr(-3), hwnd, "Chrome_MessageWindow", null)) != IntPtr.Zero) {
            var title=new StringBuilder(512);
            if(GetWindowText(hwnd,title,title.Capacity)==0 || !Matches(title.ToString())) continue;
            uint pid;
            if(GetWindowThreadProcessId(hwnd,out pid)==0) continue;
            using(var proc=OpenProcess(0x1000, false, pid)) { // PROCESS_QUERY_LIMITED_INFORMATION
                if(proc.IsInvalid)continue;
                var name=new StringBuilder(128);
                int length=name.Capacity;
                if(GetPackageFamilyName(proc,ref length,name)!=0 || name.ToString()!=family)continue;
                var image=new StringBuilder(1024);
                length=image.Capacity;
                if(!QueryFullProcessImageName(proc,0,image,ref length))continue;
                string exe=image.ToString();
                if(!Path.GetFileName(exe).Equals("ChatGPT.exe",StringComparison.OrdinalIgnoreCase))continue;
                // Electron ProcessSingleton, UTF-16, no additional data. Only a
                // canonical thread UUID is forwarded, never a path or prompt.
                string request="START\0"+Path.GetDirectoryName(exe)+"\0\""+exe+"\" "+prefix+id.ToString("D")+"\0";
                var data=new CopyData {size=request.Length*2, bytes=Marshal.StringToHGlobalUni(request)};
                try {
                    IntPtr accepted;
                    uint current;
                    if(GetWindowThreadProcessId(hwnd,out current)==0 || current!=pid)return false;
                    uint from;
                    bool userJump=UInt32.TryParse(Environment.GetEnvironmentVariable("EGGIST_UI_PID"),out from)
                        && from!=0 && ForegroundPid()==from;
                    int ticket=Interlocked.Increment(ref navigation);
                    if(userJump)AllowSetForegroundWindow(pid);
                    if(SendMessageTimeoutW(hwnd,0x004A,IntPtr.Zero,ref data,2,350,out accepted)==IntPtr.Zero)
                        throw new TimeoutException();
                    if(userJump && accepted!=IntPtr.Zero)ClearJumpFlash(from,pid,ticket);
                    return accepted!=IntPtr.Zero;
                } finally { Marshal.FreeHGlobal(data.bytes); }
            }
        }
        return false;
    }
    static bool Matches(string title) {
        var baseDir=Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        return title.Equals(Path.Combine(baseDir,@"Codex\web\Codex"),StringComparison.OrdinalIgnoreCase)
            || title.Equals(Path.Combine(baseDir,@"Codex Beta\web\Codex Beta"),StringComparison.OrdinalIgnoreCase);
    }
}
