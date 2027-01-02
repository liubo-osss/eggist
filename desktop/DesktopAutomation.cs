using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public class DesktopAutomation : ITypeLibImporterNotifySink {
 [DllImport("oleaut32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]
 static extern void LoadTypeLibEx(string path,int flags,out ITypeLib lib);
 public void ReportEvent(ImporterEventKind kind,int code,string message){}
 public Assembly ResolveRef(object library){throw new NotSupportedException();}
 static Assembly assembly;
 public static void Load(){
  ITypeLib lib;
  LoadTypeLibEx(System.IO.Path.Combine(Environment.SystemDirectory,"UIAutomationCore.dll"),2,out lib);
  assembly=new TypeLibConverter().ConvertTypeLibToAssembly(lib,"EggistUIA.dll",TypeLibImporterFlags.None,new DesktopAutomation(),null,null,"EggistUIA",null);
 }
 public static Type Contract(string name){return assembly.GetType("EggistUIA."+name,true);}
 static object Create(){return Activator.CreateInstance(Contract("CUIAutomation8Class"));}
 static object Call(object o,string type,string method,params object[] args){
  var t=Contract(type);
  return t.GetMethod(method).Invoke(o,args);
 }
 // Use the installed Windows type library. No generated assembly is saved.
 readonly object client,walker;
 public DesktopAutomation(bool connect){
  if(!connect)return;
  Load();
  client=Create();
  Call(client,"IUIAutomation2","set_AutoSetFocus",0);
  if((int)Call(client,"IUIAutomation2","get_AutoSetFocus")!=0) throw new InvalidOperationException();
  walker=Call(client,"IUIAutomation2","get_ControlViewWalker");
 }
 public DesktopAutomation():this(false){}
 public Element Window(IntPtr hwnd){return new Element(Call(client,"IUIAutomation2","ElementFromHandle",hwnd));}
 public int FocusedProcess(){
  var focused=Call(client,"IUIAutomation2","GetFocusedElement");
  return focused==null?0:new Element(focused).ProcessId;
 }
 public Element Walk(Element from,bool first){
  object next=Call(walker,"IUIAutomationTreeWalker",first?"GetFirstChildElement":"GetNextSiblingElement",from.value);
  return next==null?null:new Element(next);
 }
 public class Element{
  internal readonly object value;
  internal Element(object element){value=element;}
  object Get(string name){return Call(value,"IUIAutomationElement","get_Current"+name);}
  public int ProcessId{get{return (int)Get("ProcessId");}}
  public string Name{get{return (string)Get("Name");}}
  public bool IsPassword{get{return (int)Get("IsPassword")!=0;}}
  public bool IsOffscreen{get{return (int)Get("IsOffscreen")!=0;}}
  public bool IsEnabled{get{return (int)Get("IsEnabled")!=0;}}
  public string Id{get{return String.Join(".", (int[])Call(value,"IUIAutomationElement","GetRuntimeId"));}}
  public int[] Bounds(){
   var b=Get("BoundingRectangle");
   return Array.ConvertAll(new[]{"left","top","right","bottom"},k=>(int)b.GetType().GetField(k).GetValue(b));
  }
  object Pattern(int id){return Call(value,"IUIAutomationElement","GetCurrentPattern",id);}
  object pattern;
  string kind;
  public string Identify(){
   // UIA_EditControlTypeId, ValuePattern, InvokePattern and SelectionItemPattern.
   if((int)Get("ControlType")==50004){
    pattern=Pattern(10002);
    if(pattern!=null&&(int)Call(pattern,"IUIAutomationValuePattern","get_CurrentIsReadOnly")==0)return kind="type";
   }else if((pattern=Pattern(10000))!=null)return kind="click";
   else if((pattern=Pattern(10010))!=null)return kind="select";
   return null;
  }
  public void Execute(string text){
   if(kind=="type")Call(pattern,"IUIAutomationValuePattern","SetValue",text);
   else if(kind=="click")Call(pattern,"IUIAutomationInvokePattern","Invoke");
   else if(kind=="select")Call(pattern,"IUIAutomationSelectionItemPattern","Select");
   else throw new InvalidOperationException();
  }
 }
}
