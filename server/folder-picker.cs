using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Text;
using System.IO;
using System.Windows.Forms;
using System.Drawing;
using System.Web.Script.Serialization;
public static class EggistFolderPicker {
 delegate bool WindowCallback(IntPtr window,IntPtr parameter);
 [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback,IntPtr parameter);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window,StringBuilder text,int length);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint process);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
 [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window,uint command);
 [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread,WindowCallback callback,IntPtr parameter);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window,out RECT rect);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
 struct RECT {public int Left,Top,Right,Bottom;}
 static IntPtr BrowserOwner(string token){
  if(String.IsNullOrEmpty(token))return IntPtr.Zero;
  IntPtr result=IntPtr.Zero;
  EnumWindows(delegate(IntPtr window,IntPtr parameter){
   if(!IsWindowVisible(window))return true;
   var title=new StringBuilder(1024);GetWindowText(window,title,title.Capacity);
   if(title.ToString().IndexOf("Eggist-Picker-"+token,StringComparison.Ordinal)<0)return true;
   uint pid;GetWindowThreadProcessId(window,out pid);
   try{
    var name=Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
    if(name=="chrome"||name=="msedge"||name=="firefox"||name=="brave"||name=="vivaldi"||name=="opera"){result=window;return false;}
   }catch{}
   return true;
  },IntPtr.Zero);
  return result;
 }
 [STAThread]
 public static int Main(){
  try{
   var initial=Environment.GetEnvironmentVariable("EGGIST_PICKER_INITIAL");
   var token=Environment.GetEnvironmentVariable("EGGIST_PICKER_OWNER_TOKEN");
   var owner=BrowserOwner(token);
   if(!String.IsNullOrEmpty(token)&&owner==IntPtr.Zero)throw new Exception("找不到发起选择的浏览器窗口，请返回 Eggist 重试");
   using(var fallback=new Form()){
    fallback.ShowInTaskbar=false;fallback.Text="Eggist";
    var resource=typeof(EggistFolderPicker).Assembly.GetManifestResourceStream("EggistLogo.png");
    if(resource!=null)using(resource)using(var image=new Bitmap(resource))using(var resized=new Bitmap(image,32,32))fallback.Icon=Icon.FromHandle(resized.GetHicon());
    var stateText=Environment.GetEnvironmentVariable("EGGIST_PICKER_STATE_ID");
    var state=String.IsNullOrEmpty(stateText)?new Guid("8AA0E148-9D01-4E45-B9E4-00623D5FB75A"):new Guid(stateText);
    var selected=Pick(initial,owner,state);
    File.WriteAllText(Environment.GetEnvironmentVariable("EGGIST_PICKER_RESULT"),new JavaScriptSerializer().Serialize(selected),new UTF8Encoding(false));
   }
   return 0;
  }catch(Exception e){
   try{File.WriteAllText(Environment.GetEnvironmentVariable("EGGIST_PICKER_RESULT"),new JavaScriptSerializer().Serialize(new {error=e.Message}),new UTF8Encoding(false));}catch{}
   return 1;
  }
 }
 [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class FileOpenDialog {}
 [ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IFileOpenDialog {
  [PreserveSig] int Show(IntPtr owner);
  void SetFileTypes(uint count,IntPtr filters); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i);
  void Advise(IntPtr events,out uint cookie); void Unadvise(uint cookie);
  void SetOptions(uint options); void GetOptions(out uint options);
  void SetDefaultFolder(IShellItem item); void SetFolder(IShellItem item); void GetFolder(out IShellItem item);
  void GetCurrentSelection(out IShellItem item);
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)]string name);
  void GetFileName([MarshalAs(UnmanagedType.LPWStr)]out string name);
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)]string title);
  void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)]string text);
  void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)]string text);
  void GetResult(out IShellItem item); void AddPlace(IShellItem item,uint location);
  void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)]string ext);
  void Close(int result); void SetClientGuid(ref Guid guid); void ClearClientData(); void SetFilter(IntPtr filter);
  void GetResults(out IShellItemArray items); void GetSelectedItems(out IShellItemArray items);
 }
 [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IShellItem {
  void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,out IntPtr result);
  void GetParent(out IShellItem parent);
  void GetDisplayName(uint kind,[MarshalAs(UnmanagedType.LPWStr)]out string name);
  void GetAttributes(uint mask,out uint attributes); void Compare(IShellItem other,uint hint,out int order);
 }
 [ComImport, Guid("B63EA76D-1F85-456F-A19C-48159EFA858B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IShellItemArray {
  void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,out IntPtr result);
  void GetPropertyStore(int flags,ref Guid iid,out IntPtr result);
  void GetPropertyDescriptionList(IntPtr key,ref Guid iid,out IntPtr result);
  void GetAttributes(uint flags,uint mask,out uint attributes);
  void GetCount(out uint count); void GetItemAt(uint index,out IShellItem item); void EnumItems(out IntPtr items);
 }
 [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]
 static extern void SHCreateItemFromParsingName(string name,IntPtr context,ref Guid iid,out IShellItem item);
 public static string[] Pick(string initial,IntPtr owner,Guid state){
  var dialog=(IFileOpenDialog)new FileOpenDialog();
  try{
   dialog.SetClientGuid(ref state);
   uint options;dialog.GetOptions(out options);
   dialog.SetOptions(options|0x20u|0x40u|0x200u|0x800u|0x8u);
   dialog.SetTitle("选择 WORK 项目文件夹");dialog.SetOkButtonLabel("选择文件夹");
   if(!String.IsNullOrEmpty(initial)&&System.IO.Directory.Exists(initial)){
    IShellItem folder;var iid=typeof(IShellItem).GUID;
    SHCreateItemFromParsingName(initial,IntPtr.Zero,ref iid,out folder);
    try{dialog.SetFolder(folder);}finally{Marshal.ReleaseComObject(folder);}
   }
   var thread=GetCurrentThreadId();
   using(var timer=new Timer()){
    bool positioned=false;
    timer.Interval=50;
    timer.Tick+=delegate{
     if(positioned||!IsWindow(owner))return;
     EnumThreadWindows(thread,delegate(IntPtr window,IntPtr parameter){
      if(!IsWindowVisible(window)||GetWindow(window,4)!=owner)return true;
      var title=new StringBuilder(128);GetWindowText(window,title,title.Capacity);
      if(title.ToString()!="选择 WORK 项目文件夹")return true;
      RECT parent,rect;GetWindowRect(owner,out parent);GetWindowRect(window,out rect);
      var area=Screen.FromHandle(owner).WorkingArea;
      int x=Math.Max(area.Left,Math.Min(parent.Left+(parent.Right-parent.Left-(rect.Right-rect.Left))/2,area.Right-(rect.Right-rect.Left)));
      int y=Math.Max(area.Top,Math.Min(parent.Top+(parent.Bottom-parent.Top-(rect.Bottom-rect.Top))/2,area.Bottom-(rect.Bottom-rect.Top)));
      SetWindowPos(window,IntPtr.Zero,x,y,0,0,0x15);SetForegroundWindow(window);positioned=true;
      return false;
     },IntPtr.Zero);
    };
    timer.Start();
    int hr=dialog.Show(owner);
    timer.Stop();
   if(hr==unchecked((int)0x800704C7))return new string[0];
   Marshal.ThrowExceptionForHR(hr);
   IShellItemArray items;dialog.GetResults(out items);
   try{
    uint count;items.GetCount(out count);var paths=new List<string>();
    for(uint i=0;i<count;i++){
     IShellItem item;items.GetItemAt(i,out item);
     try{string value;item.GetDisplayName(0x80058000,out value);paths.Add(value);}
     finally{Marshal.ReleaseComObject(item);}
    }
    return paths.ToArray();
   }finally{Marshal.ReleaseComObject(items);}
   }
  }finally{Marshal.ReleaseComObject(dialog);}
 }
}
