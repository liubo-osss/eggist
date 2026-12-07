using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Automation;

namespace EggistWindow {
  public class Block { public string id; public string type; public string text; public string[][] rows; }
  public class Message { public string id; public string role; public List<Block> blocks = new List<Block>(); }
  public class Snapshot {
    public string identity; public string windowId; public string title; public string draft;
    public bool running; public bool canSend; public long captureMs;
    public bool partial; public bool confirmedSend; public string sentFromIdentity;
    public bool requiresCanonicalConfirmation;
    public string submittedUserId;
    public bool stopRequested;
    public bool canWrite; public string readOnlyReason;
    public string anchor; public string documentKey;
    public string projectName; public string chatTitle; public string targetKind;
    public string selectedRowId;
    public string verifiedThreadId;
    public bool atBottom;
    public List<Message> messages = new List<Message>();
  }
  public static class Uia {
    static AutomationElement root, editor, transcript, document, sendButton, stopButton;
    static string projectContext,threadContext,threadContextIdentity,followIdentity;
    static bool followingCapture,followSawRunning;
    delegate bool EnumWindowCallback(IntPtr hwnd,IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowCallback callback,IntPtr param);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    static List<long> Windows() {
      var ids=new HashSet<int>(Process.GetProcessesByName("ChatGPT").Select(p=>p.Id));var result=new List<long>();
      EnumWindows(delegate(IntPtr hwnd,IntPtr param){uint pid;GetWindowThreadProcessId(hwnd,out pid);if(IsWindowVisible(hwnd)&&ids.Contains((int)pid))result.Add(hwnd.ToInt64());return true;},IntPtr.Zero);return result;
    }
    static readonly Dictionary<string,Tuple<string,string[][]>> tables=new Dictionary<string,Tuple<string,string[][]>>();
    static CacheRequest Cache() {
      var c = new CacheRequest(); c.TreeScope = TreeScope.Subtree; c.TreeFilter = Automation.RawViewCondition;
      c.Add(AutomationElement.NameProperty); c.Add(AutomationElement.ClassNameProperty);
      c.Add(AutomationElement.ControlTypeProperty); c.Add(AutomationElement.RuntimeIdProperty);
      c.Add(AutomationElement.IsEnabledProperty); c.Add(AutomationElement.AutomationIdProperty);
      c.Add(AutomationElement.IsOffscreenProperty);
      return c;
    }
    static string Id(AutomationElement e) { return e == null ? "" : string.Join(":", ((int[])e.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty)).Select(x=>x.ToString()).ToArray()); }
    static string Class(AutomationElement e) { return e.Cached.ClassName ?? ""; }
    static IEnumerable<AutomationElement> Children(AutomationElement e) {
      AutomationElementCollection a; try { a = e.CachedChildren; } catch { yield break; }
      foreach (AutomationElement x in a) yield return x;
    }
    static IEnumerable<AutomationElement> Walk(AutomationElement e) {
      yield return e; foreach(var child in Children(e)) foreach(var x in Walk(child)) yield return x;
    }
    static Exception Error(string code, string message) { return new InvalidOperationException(code + "|" + message); }
    static string Draft() {
      var request=Cache();request.Add(ValuePattern.Pattern);request.Add(ValuePattern.ValueProperty);
      var fresh=editor.GetUpdatedCache(request);
      var value=((ValuePattern)fresh.GetCachedPattern(ValuePattern.Pattern)).Cached.Value;
      var last=Walk(fresh).LastOrDefault(x=>x.Cached.ControlType==ControlType.Text && x.Cached.Name.Length>0 && !Children(x).Any());
      return EditorText.NormalizeReported(value,last!=null && Class(last).Contains("ProseMirror-trailingBreak"));
    }
    static string Text(AutomationElement e) {
      var kind=e.Cached.ControlType;
      if(kind == ControlType.Button || kind == ControlType.MenuItem || Class(e).Contains("sr-only")) return "";
      var children=Children(e).ToList();
      if(children.Count==0) return e.Cached.Name ?? "";
      var pieces=children.Select(Text).Where(x=>x.Length>0).ToArray();
      string separator=(kind==ControlType.List || kind==ControlType.Table || Class(e).Contains("CodeBlock")) ? "\n" : "";
      return string.Join(separator,pieces);
    }
    static string Content(AutomationElement e) {
      var text=Text(e);
      if(text.Length==0 && Class(e).Contains("CodeBlock")) {
        try { return ((TextPattern)document.GetCurrentPattern(TextPattern.Pattern)).RangeFromChild(e).GetText(-1); } catch {}
      }
      return text;
    }
    static string[][] Rows(AutomationElement e) {
      var key=Id(e);var fingerprint=Text(e);Tuple<string,string[][]> cached;
      if(tables.TryGetValue(key,out cached)&&cached.Item1==fingerprint)return cached.Item2;
      var table=Walk(e).FirstOrDefault(x=>x.Cached.ControlType==ControlType.Table);
      if(table==null) return null;
      try {
        var grid=(GridPattern)table.GetCurrentPattern(GridPattern.Pattern);
        int n=grid.Current.RowCount,m=grid.Current.ColumnCount;
        if(n>200 || m>30 || n*m>1000) return null;
        var rows=new List<string[]>();
        for(int i=0;i<n;i++){var row=new string[m];for(int j=0;j<m;j++){
          var cell=grid.GetItem(i,j).GetUpdatedCache(Cache());row[j]=Text(cell);
        }rows.Add(row);}var result=rows.ToArray();if(tables.Count>64)tables.Clear();tables[key]=Tuple.Create(fingerprint,result);return result;
      } catch { return null; }
    }
    static void Parse(AutomationElement e, List<Message> messages, ref Message current) {
      var cls=Class(e);var name=e.Cached.Name ?? "";var kind=e.Cached.ControlType;
      if(cls.Contains("sr-only")) {
        string role=null;
        if(name.StartsWith("你说") || name.StartsWith("You said")) role="user";
        else if(name.Contains("ChatGPT") || name.Contains("Codex") || name.StartsWith("Assistant") || name.StartsWith("助手")) role="assistant";
        if(role!=null){current=new Message{id=Id(e),role=role};messages.Add(current);}return;
      }
      if(kind==ControlType.Button || kind==ControlType.MenuItem || kind==ControlType.Separator) return;
      if(cls.Contains("bg-user-message")) {
        if(current==null || current.role!="user"){current=new Message{id=Id(e),role="user"};messages.Add(current);}
        current.blocks.Add(new Block{id=Id(e),type="paragraph",text=Content(e)});return;
      }
      string type=null;
      if(cls.Contains("Paragraph-"))type="paragraph";
      else if(cls.Contains("CodeBlock-"))type="code";
      else if(cls.Contains("TableContainer-"))type="table";
      else if(kind==ControlType.List)type="list";
      if(type!=null && current!=null){current.blocks.Add(new Block{id=Id(e),type=type,text=Content(e),rows=type=="table"?Rows(e):null});return;}
      if(kind==ControlType.Text && current!=null && !Children(e).Any()) {
        if(name.Length>0)current.blocks.Add(new Block{id=Id(e),type="text",text=name});return;
      }
      foreach(var child in Children(e))Parse(child,messages,ref current);
    }
    public static Snapshot Capture(string windowId, bool includeMessages) {
      var watch=Stopwatch.StartNew();long handle;var windows=Windows();
      if(!string.IsNullOrEmpty(windowId) && long.TryParse(windowId,out handle)) {
        var allowed=windows.Contains(handle);
        if(!allowed)throw Error("WINDOW_MISSING","官方窗口已关闭，请重新连接");
      } else {
        if(windows.Count!=1)throw Error("WINDOW_AMBIGUOUS",windows.Count==0?"未找到官方 ChatGPT / Codex 窗口":"存在多个官方窗口，请只保留目标窗口后连接");
        handle=windows[0];
      }
      var nativeRoot=AutomationElement.FromHandle(new IntPtr(handle));
      // Prime Chromium's lazily-created accessibility provider after navigation.
      nativeRoot.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit));
      root=nativeRoot.GetUpdatedCache(Cache());
      var all=Walk(root).ToList();
      document=all.FirstOrDefault(x=>x.Cached.ControlType==ControlType.Document);
      editor=all.FirstOrDefault(x=>x.Cached.ControlType==ControlType.Edit && Class(x).Contains("ProseMirror"));
      if(document==null || editor==null) {
        // A new UIA client may receive only Chromium's outer window until it has
        // traversed the live provider once. Do not issue writes against that view.
        nativeRoot.FindAll(TreeScope.Descendants,Condition.TrueCondition);
        root=nativeRoot.GetUpdatedCache(Cache());all=Walk(root).ToList();
        document=all.FirstOrDefault(x=>x.Cached.ControlType==ControlType.Document);
        editor=all.FirstOrDefault(x=>x.Cached.ControlType==ControlType.Edit && Class(x).Contains("ProseMirror"));
      }
      var candidates=new List<AutomationElement>();
      foreach(var doc in all.Where(x=>x.Cached.ControlType==ControlType.Document && !x.Cached.IsOffscreen)) {
        var editors=Walk(doc).Where(x=>x.Cached.ControlType==ControlType.Edit && !x.Cached.IsOffscreen && Class(x).Contains("ProseMirror")).ToList();
        if(editors.Count==1)candidates.Add(doc);
      }
      if(candidates.Count!=1)throw Error("CHAT_UNAVAILABLE",candidates.Count==0?"请在官方客户端打开一个聊天后重新连接":"无法唯一识别官方聊天，请关闭其他聊天面板后连接");
      document=candidates[0];var scoped=Walk(document).ToList();
      editor=scoped.Single(x=>x.Cached.ControlType==ControlType.Edit && !x.Cached.IsOffscreen && Class(x).Contains("ProseMirror"));
      var transcripts=scoped.Where(x=>Class(x).Contains("thread-scroll-container") && !x.Cached.IsOffscreen).ToList();
      if(transcripts.Count>1)throw Error("CHAT_UNAVAILABLE","存在多个聊天区域，请只保留目标聊天后连接");
      transcript=transcripts.FirstOrDefault();
      var first=transcript==null?null:Walk(transcript).FirstOrDefault(x=>Class(x).Contains("bg-user-message"));
      var snapshot=new Snapshot{windowId=handle.ToString(),title=document.Cached.Name,draft=Draft(),partial=!includeMessages,anchor=Id(first),documentKey=handle+"/"+Id(document),
        identity=handle+"/"+Id(document)+"/"+Id(transcript ?? editor)+"/"+Id(first)};
      var composer=editor.CachedParent;
      while(composer!=null && !Class(composer).Contains("ComposerLayoutBody"))composer=composer.CachedParent;
      if(composer==null)throw Error("CHAT_UNAVAILABLE","无法确认官方输入区，暂不允许操作");
      var buttons=Walk(composer).Where(x=>x.Cached.ControlType==ControlType.Button && x.Cached.IsEnabled && !x.Cached.IsOffscreen).ToList();
      stopButton=buttons.FirstOrDefault(x=>x.Cached.Name=="停止" || x.Cached.Name=="Stop" || x.Cached.Name=="Stop generating");
      sendButton=buttons.FirstOrDefault(x=>x.Cached.Name=="发送" || x.Cached.Name=="发送消息" || x.Cached.Name=="Send" || x.Cached.Name=="Send message" || x.Cached.Name=="Send prompt");
      snapshot.running=stopButton!=null;snapshot.canSend=sendButton!=null;
      if(transcript!=null){try{var scroll=((ScrollPattern)transcript.GetCurrentPattern(ScrollPattern.Pattern)).Current;snapshot.atBottom=!scroll.VerticallyScrollable||scroll.VerticalScrollPercent>=99.0;}catch{snapshot.atBottom=false;}}
      snapshot.canWrite=transcript!=null && snapshot.anchor.Length>0;
      snapshot.readOnlyReason=snapshot.canWrite?"":"请先在官方客户端打开已有消息的聊天，再连接输入同步";
      if(projectContext!=null){
        var selected=WindowSidebar.Selected(handle,scoped.Where(x=>Class(x).Contains("sidebar-item")&&(x.Cached.ControlType==ControlType.Group||Class(x).Contains("group/folder-row"))).Select(Class).Distinct().ToArray());var rows=selected.Select(x=>new{selection=x,node=scoped.FirstOrDefault(y=>Id(y)==x.runtimeId)}).Where(x=>x.node!=null).ToList();
        if(rows.Count!=1)throw Error("PROJECT_UNCONFIRMED","无法唯一确认官方侧栏当前聊天，请展开测试项目后重新连接");
        var row=rows[0];var parent=row.node;
        while(parent!=null&&!Class(parent).Contains("group/cwd"))parent=parent.CachedParent;
        if(parent==null)throw Error("PROJECT_UNCONFIRMED","无法确认官方聊天所属项目");
        var folder=Walk(parent).FirstOrDefault(x=>Class(x).Contains("group/folder-row"));
        snapshot.projectName=folder==null?null:folder.Cached.Name;
        snapshot.targetKind=Class(row.node).Contains("group/folder-row")?"new":"thread";
        snapshot.chatTitle=snapshot.targetKind=="thread"?row.selection.name:"";
        snapshot.selectedRowId=row.selection.runtimeId;
        if(snapshot.projectName!=projectContext)throw Error("TARGET_CHANGED","官方已切到其他项目，输入同步已停止");
        snapshot.identity=snapshot.targetKind=="thread"?snapshot.documentKey+"/sidebar/"+row.selection.runtimeId:snapshot.identity+"/"+row.selection.runtimeId;
        if(threadContextIdentity==snapshot.identity)snapshot.verifiedThreadId=threadContext;
        snapshot.canWrite=snapshot.targetKind=="new"?transcript==null:(transcript!=null&&(snapshot.anchor.Length>0||snapshot.verifiedThreadId!=null));
        snapshot.readOnlyReason=snapshot.canWrite?"":"官方聊天尚未加载完成，请重新连接";
      }
      if(snapshot.running&&followIdentity==snapshot.identity&&!followingCapture){
        followSawRunning=true;followingCapture=true;try{FollowLatest();return Capture(windowId,includeMessages);}finally{followingCapture=false;}
      }
      if(!snapshot.running&&followSawRunning&&followIdentity==snapshot.identity){followIdentity=null;followSawRunning=false;}
      if(includeMessages && transcript!=null){Message current=null;Parse(transcript,snapshot.messages,ref current);snapshot.messages.RemoveAll(x=>x.blocks.Count==0);}
      snapshot.captureMs=watch.ElapsedMilliseconds;return snapshot;
    }
    static Snapshot Check(string windowId,string identity) {
      var s=Capture(windowId,false);if(s.identity!=identity)throw Error("TARGET_CHANGED","官方聊天已切换，请重新连接");if(!s.canWrite)throw Error("READ_ONLY_TARGET",s.readOnlyReason);return s;
    }
    static void FollowLatest(){
      if(transcript==null)return;object pattern;
      if(!transcript.TryGetCurrentPattern(ScrollPattern.Pattern,out pattern))return;
      var scroll=(ScrollPattern)pattern;if(!scroll.Current.VerticallyScrollable)return;
      // Chromium lazily expands content-visibility sections as they enter view.
      // Reach the new real bottom after their heights settle, without focusing
      // the native composer or touching the clipboard.
      for(int i=0;i<8;i++){
        scroll.SetScrollPercent(ScrollPattern.NoScroll,100);Thread.Sleep(25);
        if(scroll.Current.VerticalScrollPercent>=99.5){Thread.Sleep(25);if(scroll.Current.VerticalScrollPercent>=99.5)break;}
      }
    }
    public static Snapshot Attach(string windowId){projectContext=null;threadContext=null;threadContextIdentity=null;followIdentity=null;followSawRunning=false;return Capture(windowId,true);}
    public static Snapshot OpenThread(string windowId,string name,string threadId,string chatTitle){
      if(!System.Text.RegularExpressions.Regex.IsMatch(threadId??"","^[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}$"))throw Error("INVALID_THREAD","聊天标识无效");
      var blank=OpenProject(windowId,name,"");
      uint pid;GetWindowThreadProcessId(new IntPtr(long.Parse(blank.windowId)),out pid);
      WindowActivation.OpenThread((int)pid,threadId);
      var watch=Stopwatch.StartNew();
      while(watch.ElapsedMilliseconds<6000){Thread.Sleep(70);try{
        var s=Capture(windowId,true);
        if(s.targetKind=="thread"&&s.canWrite&&s.anchor.Length>0&&s.projectName==name&&s.chatTitle==chatTitle&&s.selectedRowId!=blank.selectedRowId){FollowLatest();var loaded=Capture(windowId,true);threadContext=threadId;threadContextIdentity=loaded.identity;if(loaded.running){followIdentity=loaded.identity;followSawRunning=true;}return Capture(windowId,true);}
      }catch{}}
      threadContext=null;throw Error("NAVIGATION_UNCONFIRMED","官方尚未确认打开指定 ID 的聊天，请检查客户端后重连");
    }
    public static Snapshot VerifyThread(string windowId,string identity,string projectName,string threadId,string chatTitle){
      var s=Check(windowId,identity);
      var original=Walk(document).FirstOrDefault(x=>Id(x)==s.selectedRowId);
      try{
        var after=OpenThread(windowId,projectName,threadId,chatTitle);
        if(after.identity==identity&&after.documentKey==s.documentKey&&after.verifiedThreadId==threadId)return after;
      }catch{}
      threadContext=null;threadContextIdentity=null;projectContext=projectName;
      if(original!=null){try{((InvokePattern)original.GetCurrentPattern(InvokePattern.Pattern)).Invoke();var watch=Stopwatch.StartNew();while(watch.ElapsedMilliseconds<4000){Thread.Sleep(60);try{if(Capture(windowId,true).identity==identity)throw Error("PROJECT_UNCONFIRMED","候选聊天与实际发送窗口不一致，尚未关联记录");}catch(InvalidOperationException e){if(e.Message.StartsWith("PROJECT_UNCONFIRMED|"))throw;}}}catch(InvalidOperationException e){if(e.Message.StartsWith("PROJECT_UNCONFIRMED|"))throw;}catch{}}
      throw Error("TARGET_CHANGED","无法恢复原官方聊天，请检查后重新连接");
    }
    public static Snapshot OpenProject(string windowId,string name,string chatTitle){
      projectContext=null;threadContext=null;threadContextIdentity=null;followIdentity=null;followSawRunning=false;
      try{Capture(windowId,false);}catch(InvalidOperationException e){if(!e.Message.StartsWith("CHAT_UNAVAILABLE|")||document==null)throw;}
      var groups=Walk(document).Where(x=>Class(x).Contains("group/cwd") && Walk(x).Any(y=>Class(y).Contains("group/folder-row")&&y.Cached.Name==name)).ToList();
      if(groups.Count!=1)throw Error("PROJECT_UNAVAILABLE","请在官方客户端显示并展开该项目，再重新连接");
      var group=groups[0];AutomationElement target;
      if(string.IsNullOrEmpty(chatTitle))target=Walk(group).SingleOrDefault(x=>x.Cached.ControlType==ControlType.Button&&(x.Cached.Name=="在 "+name+" 中开始新聊天"||x.Cached.Name=="Start new chat in "+name));
      else {
        var choices=Walk(group).Where(x=>x.Cached.ControlType==ControlType.Group&&Class(x).Contains("sidebar-item")&&x.Cached.Name==chatTitle).ToList();
        if(choices.Count!=1)throw Error("CHAT_UNAVAILABLE","请在官方客户端展开项目并显示该聊天，再重新连接");target=choices[0];
      }
      if(target==null)throw Error("PROJECT_UNAVAILABLE","未找到官方项目的聊天入口");
      ((InvokePattern)target.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
      projectContext=name;var watch=Stopwatch.StartNew();
      while(watch.ElapsedMilliseconds<4000){Thread.Sleep(60);try{var s=Capture(windowId,true);if(s.projectName==name&&(string.IsNullOrEmpty(chatTitle)?s.targetKind=="new":s.targetKind=="thread"&&s.chatTitle==chatTitle))return s;}catch{}}
      projectContext=null;throw Error("NAVIGATION_UNCONFIRMED","官方窗口尚未确认切换，请检查后重新连接");
    }
    public static Snapshot SetDraft(string windowId,string identity,string expected,string text) {
      if(text==null || text.Length>60000)throw Error("INVALID_TEXT","草稿不能超过 60000 个字符");
      text=EditorText.NormalizeLineEndings(text);expected=EditorText.NormalizeLineEndings(expected);
      var before=Check(windowId,identity);
      if(before.draft!=expected)throw Error("DRAFT_CONFLICT","官方草稿已变化，请检查后重新同步");
      if(before.draft!=text) {
        ((ValuePattern)editor.GetCurrentPattern(ValuePattern.Pattern)).SetValue(EditorText.PrepareSetValue(text));
        var watch=Stopwatch.StartNew();
        while(Draft()!=text && watch.ElapsedMilliseconds<2000)Thread.Sleep(10);
        if(Draft()!=text)throw Error("WRITE_UNCONFIRMED","官方输入框尚未确认更新，请检查草稿");
      }
      return Capture(windowId,true);
    }
    public static Snapshot Send(string windowId,string identity,string expected) {
      var before=Check(windowId,identity);
      if(before.draft!=expected)throw Error("DRAFT_CONFLICT","官方草稿已变化，消息没有发送");
      if(string.IsNullOrWhiteSpace(expected))throw Error("EMPTY_DRAFT","请输入消息");
      if(before.running)throw Error("BUSY","官方正在生成，请等待或停止后再发送");
      if(sendButton==null)throw Error("SEND_UNAVAILABLE","官方发送按钮暂不可用");
      FollowLatest();
      before=Capture(windowId,true);
      if(before.identity!=identity || before.draft!=expected)throw Error("TARGET_CHANGED","发送前官方聊天或草稿发生变化");
      var previousUserIds=new HashSet<string>(before.messages.Where(x=>x.role=="user").Select(x=>x.id));
      // History (including tables) is captured before the last write boundary.
      // Re-resolve the target and buttons afterwards, then read the draft again.
      var finalCheck=Check(windowId,identity);
      if(finalCheck.running)throw Error("BUSY","官方正在生成，请等待或停止后再发送");
      if(sendButton==null)throw Error("SEND_UNAVAILABLE","官方发送按钮暂不可用");
      if(Draft()!=expected)throw Error("DRAFT_CONFLICT","官方草稿已变化，消息没有发送");
      try {
        var button=sendButton;((InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
        followIdentity=before.identity;followSawRunning=false;
        var watch=Stopwatch.StartNew();
        Snapshot candidate=null;
        while(watch.ElapsedMilliseconds<4000) {
          Thread.Sleep(30);Snapshot after;
          try{after=Capture(windowId,true);}catch{continue;}
          if(after.documentKey!=before.documentKey || (before.projectName==null && before.anchor.Length>0 && after.anchor!=before.anchor) || (before.projectName!=null && after.projectName!=before.projectName))break;
          if(before.verifiedThreadId!=null&&after.identity!=before.identity)break;
          if(after.draft.Length==0)candidate=after;
          var added=after.messages.Where(x=>x.role=="user" && !previousUserIds.Contains(x.id)).ToList();
          if(after.draft.Length==0 && added.Count==1){
            after.confirmedSend=added[0].blocks.Any(b=>b.text==expected)||(before.verifiedThreadId!=null&&after.verifiedThreadId==before.verifiedThreadId&&after.identity==before.identity);
            // The official composer serializes rich text to escaped Markdown.
            // A project send may therefore need an independent persisted-message
            // check. This is a candidate, not permission to retry or adopt it.
            if(after.confirmedSend || before.projectName!=null){after.submittedUserId=added[0].id;after.requiresCanonicalConfirmation=!after.confirmedSend;after.sentFromIdentity=before.identity;followIdentity=after.identity;return after;}
          }
          if(after.draft.Length==0)FollowLatest();
        }
        if(candidate!=null&&before.verifiedThreadId!=null&&candidate.identity==before.identity&&candidate.verifiedThreadId==before.verifiedThreadId){candidate.requiresCanonicalConfirmation=true;candidate.sentFromIdentity=before.identity;return candidate;}
      } catch { /* Invocation may have reached the application; never retry it. */ }
      throw Error("SEND_UNCERTAIN","发送结果待确认，请在官方窗口核实，不要重复发送");
    }
    public static Snapshot Stop(string windowId,string identity) {
      var s=Capture(windowId,false);if(s.identity!=identity)throw Error("TARGET_CHANGED","官方聊天已切换，未执行停止");followIdentity=null;followSawRunning=false;bool invoked=stopButton!=null;if(invoked)((InvokePattern)stopButton.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
      var after=Capture(windowId,true);after.stopRequested=invoked;return after;
    }
  }
}
