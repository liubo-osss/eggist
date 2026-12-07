using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
namespace EggistWindow {
  // Standard Windows UIA COM interfaces expose ARIA properties omitted by the
  // .NET Framework UIAutomationClient facade. Only cached read operations here.
  [ComImport,Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface NativeAutomation {
    void CompareElements(IntPtr a,IntPtr b,out bool same);void CompareRuntimeIds(IntPtr a,IntPtr b,out bool same);
    void GetRootElement(out NativeElement e);void ElementFromHandle(IntPtr h,out NativeElement e);void ElementFromPoint(long p,out NativeElement e);void GetFocusedElement(out NativeElement e);
    void RootBuild(IntPtr c,out NativeElement e);void HandleBuild(IntPtr h,IntPtr c,out NativeElement e);void PointBuild(long p,IntPtr c,out NativeElement e);void FocusBuild(IntPtr c,out NativeElement e);
    void CreateWalker(IntPtr c,out IntPtr w);void ControlWalker(out IntPtr w);void ContentWalker(out IntPtr w);void RawWalker(out IntPtr w);
    void RawCondition(out object c);void ControlCondition(out object c);void ContentCondition(out object c);
    void CreateCacheRequest(out NativeCache c);void CreateTrueCondition([MarshalAs(UnmanagedType.Interface)]out object c);
    void CreateFalseCondition([MarshalAs(UnmanagedType.Interface)]out object c);void CreatePropertyCondition(int id,[MarshalAs(UnmanagedType.Struct)]object value,[MarshalAs(UnmanagedType.Interface)]out object c);
  }
  [ComImport,Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface NativeElement {
    void SetFocus();void GetRuntimeId([MarshalAs(UnmanagedType.SafeArray,SafeArraySubType=VarEnum.VT_I4)]out int[] id);
    void FindFirst(int s,[MarshalAs(UnmanagedType.Interface)]object c,out NativeElement e);void FindAll(int s,[MarshalAs(UnmanagedType.Interface)]object c,out NativeArray a);
    void FirstCache(int s,[MarshalAs(UnmanagedType.Interface)]object c,NativeCache cache,out NativeElement e);void AllCache(int s,[MarshalAs(UnmanagedType.Interface)]object c,NativeCache cache,out NativeArray a);void UpdatedCache(NativeCache c,out NativeElement e);
    void CurrentProperty(int id,[MarshalAs(UnmanagedType.Struct)]out object v);void CurrentPropertyEx(int id,bool ignoreDefault,[MarshalAs(UnmanagedType.Struct)]out object v);
    void CachedProperty(int id,[MarshalAs(UnmanagedType.Struct)]out object v);
  }
  [ComImport,Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface NativeCache {void AddProperty(int id);void AddPattern(int id);void Clone(out NativeCache c);void GetScope(out int s);void SetScope(int s);}
  [ComImport,Guid("14314595-b4bc-4055-95f2-58f2e42c9855"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface NativeArray {void Length(out int length);void Element(int index,out NativeElement e);}
  public class SelectedRow {public string runtimeId;public string name;}
  public static class WindowSidebar {
    static NativeAutomation api;
    static object Get(NativeElement e,int id){object v;e.CachedProperty(id,out v);return v;}
    static void Release(object v){if(v!=null&&Marshal.IsComObject(v))Marshal.ReleaseComObject(v);}
    public static List<SelectedRow> Selected(long handle,string[] classes){
      if(api==null)api=(NativeAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("ff48dba4-60ef-4201-aa87-54103eef594e")));
      NativeElement root=null;NativeCache cache=null;NativeArray items=null;object condition=null;
      var result=new List<SelectedRow>();
      try {
        api.ElementFromHandle(new IntPtr(handle),out root);api.CreateCacheRequest(out cache);cache.SetScope(1);
        foreach(int id in new int[]{30000,30003,30005,30012,30022,30102})cache.AddProperty(id);
        foreach(var className in classes){
        api.CreatePropertyCondition(30012,className,out condition);root.AllCache(4,condition,cache,out items);int count;items.Length(out count);
        for(int i=0;i<count;i++){NativeElement e=null;try{
          items.Element(i,out e);var cls=Get(e,30012)as string??"";if(!cls.Contains("sidebar-item"))continue;
          int kind=Convert.ToInt32(Get(e,30003));if(kind!=50026 && !cls.Contains("group/folder-row"))continue;
          if(Convert.ToBoolean(Get(e,30022)))continue;
          var aria=Get(e,30102)as string??"";if(Array.IndexOf(aria.Split(';'),"current=page")<0)continue;
          var ids=Get(e,30000)as int[];if(ids==null)continue;
          result.Add(new SelectedRow{runtimeId=string.Join(":",Array.ConvertAll(ids,x=>x.ToString())),name=Get(e,30005)as string??""});
        }finally{Release(e);}}
        Release(items);items=null;Release(condition);condition=null;
        }
      }finally{Release(items);Release(condition);Release(cache);Release(root);}
      return result;
    }
  }
}
