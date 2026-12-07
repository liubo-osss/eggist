using System;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;
namespace EggistWindow {
 [ComImport,Guid("2e941141-7f97-4756-ba1d-9decde894a3d"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface AppActivation {void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)]string app,[MarshalAs(UnmanagedType.LPWStr)]string args,int options,out uint pid);}
 public static class WindowActivation {
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]static extern int GetApplicationUserModelId(IntPtr process,ref uint length,StringBuilder value);
  public static void OpenThread(int pid,string threadId){
   if(!System.Text.RegularExpressions.Regex.IsMatch(threadId??"","^[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}$"))throw new InvalidOperationException("INVALID_THREAD|聊天标识无效");
   uint length=1024;var app=new StringBuilder((int)length);
   if(GetApplicationUserModelId(Process.GetProcessById(pid).Handle,ref length,app)!=0)throw new InvalidOperationException("APP_ACTIVATION_UNAVAILABLE|无法确认官方应用身份，请使用官方安装版客户端");
   var api=(AppActivation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c")));
   try{uint launched;api.ActivateApplication(app.ToString(),"codex://threads/"+threadId,6,out launched);}finally{Marshal.ReleaseComObject(api);}
  }
 }
}
