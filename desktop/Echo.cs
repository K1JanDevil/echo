using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Threading.Tasks;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Floating : Form {
  readonly Label title=new Label(),detail=new Label();
  public Floating(){
    Text="Echo 悬浮窗"; ShowInTaskbar=false; FormBorderStyle=FormBorderStyle.None;
    BackColor=Color.FromArgb(25,33,50); ForeColor=Color.White; TopMost=true; Opacity=.94;
    StartPosition=FormStartPosition.Manual;
    var area=Screen.PrimaryScreen.WorkingArea;
    Bounds=new Rectangle(area.Right-306,area.Top+48,282,78);
    title.SetBounds(13,9,228,28); detail.SetBounds(13,39,258,26);
    detail.ForeColor=Color.FromArgb(148,223,202);
    title.Font=new Font("Microsoft YaHei UI",10,FontStyle.Bold);
    detail.Font=new Font("Microsoft YaHei UI",9);
    var hide=new Button{Text="×",FlatStyle=FlatStyle.Flat,ForeColor=Color.White,TabStop=false};
    hide.FlatAppearance.BorderSize=0; hide.SetBounds(242,8,32,28);
    hide.Click+=(o,e)=>Hide();
    Controls.AddRange(new Control[]{title,detail,hide});
    foreach(var label in new[]{title,detail}){
      label.AutoEllipsis=true;label.UseMnemonic=false;label.Cursor=Cursors.SizeAll;
      label.MouseDown+=(o,e)=>{if(e.Button==MouseButtons.Left){ReleaseCapture();SendMessage(Handle,161,(IntPtr)2,IntPtr.Zero);}};
    }
  }
  public void UpdateState(string room,string voice,string speakers,bool sharing){
    title.Text=(sharing?"共享中 · ":"")+room;
    detail.Text=voice+(speakers.Length>0?"  /  "+speakers:"");
  }
  protected override bool ShowWithoutActivation {get{return true;}}
  [DllImport("user32.dll")] static extern bool ReleaseCapture();
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h,int m,IntPtr w,IntPtr l);
}

partial class Echo : Form {
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h,int id,uint mods,uint key);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h,int id);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  const string AutoKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
  const string AutoName="EchoSpeakingDesktop";
  static readonly string Base=AppDomain.CurrentDomain.BaseDirectory;
#if PACKAGED
  static readonly string Root=Base;
  static readonly string Data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"EchoSpeaking","Installed");
#else
  static readonly string Root=Path.GetFullPath(Path.Combine(Base,@"..\.."));
  static readonly string Data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"EchoSpeaking");
#endif
  readonly WebView2 web=new WebView2{Dock=DockStyle.Fill};
  readonly NotifyIcon tray=new NotifyIcon();
  readonly Floating overlay=new Floating();
  readonly Timer release=new Timer{Interval=40};
  readonly bool test;
  string shortcuts="MDOV";
  readonly ToolStripMenuItem micItem=new ToolStripMenuItem();
  readonly ToolStripMenuItem deafItem=new ToolStripMenuItem();
  readonly string KeyFile;
  char simulatedConflict;
  readonly bool[] bound=new bool[4];
  readonly ToolStripMenuItem keys=new ToolStripMenuItem("全局快捷键");
  readonly ToolStripMenuItem floating=new ToolStripMenuItem("通话悬浮窗    Ctrl+Alt+O");
  readonly ToolStripMenuItem startup=new ToolStripMenuItem("登录 Windows 后启动");
  Process host;
  string origin;
  bool quitting,armed,tip,ready,inRoom;
  bool fullscreen;
  Rectangle beforeFullscreen;
  FormWindowState previousState;
  string state="未加入语音";
  string ringing="";
  public Echo(bool selfTest){
    test=selfTest;
    KeyFile=test?Path.Combine(Path.GetTempPath(),"echo-keys-"+Guid.NewGuid()+".txt"):Path.Combine(Data,"hotkeys.txt");
    Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    Text="Echo · 语音空间"; StartPosition=FormStartPosition.CenterScreen; MinimumSize=new Size(390,620);
    Size=new Size(1170,820); BackColor=Color.FromArgb(236,242,252);
    Controls.Add(web);
    if(test){ShowInTaskbar=false;Opacity=0;overlay.Opacity=0;}
    var menu=new ContextMenuStrip();
    menu.Items.Add("打开 Echo",null,(o,e)=>Restore());
    menu.Items.Add(new ToolStripSeparator());
    if(!test&&File.Exists(KeyFile)){
      var saved=File.ReadAllText(KeyFile).Trim();
      if(ValidKeys(saved))shortcuts=saved;
    }
    micItem.Click+=(o,e)=>Command("mic");
    deafItem.Click+=(o,e)=>Command("deaf");
    menu.Items.Add(micItem);menu.Items.Add(deafItem);
    menu.Items.Add("停止共享",null,(o,e)=>Command("stop"));
    menu.Items.Add(floating);menu.Items.Add(keys);menu.Items.Add(startup);
#if PACKAGED
    if(!test)MaintenanceMenu(menu);
#endif
    menu.Items.Add(new ToolStripSeparator());
    menu.Items.Add("退出 Echo",null,(o,e)=>{quitting=true;Close();});
    floating.Click+=(o,e)=>ToggleOverlay();
    overlay.VisibleChanged+=(o,e)=>floating.Checked=overlay.Visible;
    keys.Checked=!File.Exists(Path.Combine(Data,"no-keys"));
    keys.Click+=(o,e)=>{
      keys.Checked=!keys.Checked;
      Bind();
      var file=Path.Combine(Data,"no-keys");
      if(keys.Checked)File.Delete(file);else File.WriteAllText(file,"disabled");
    };
    startup.Checked=IsStartup();
    startup.Click+=(o,e)=>ChangeStartup();
    tray.Icon=Icon;tray.Text="Echo · 未加入语音";tray.ContextMenuStrip=menu;
    tray.DoubleClick+=(o,e)=>Restore();
    tray.BalloonTipClicked+=(o,e)=>Restore();
    release.Tick+=(o,e)=>{
      if(GetAsyncKeyState(shortcuts[3])>=0||GetAsyncKeyState(0x11)>=0||GetAsyncKeyState(0x12)>=0)EndPush();
    };
    overlay.UpdateState("Echo",state,"",false);
    Shown+=Start;
    Resize+=(o,e)=>{if(ready&&WindowState==FormWindowState.Minimized)ToTray();};
  }
  string StartupCommand {get{return "\""+Application.ExecutablePath+"\" --tray";}}
  bool IsStartup(){
    using(var k=Registry.CurrentUser.OpenSubKey(AutoKey))return k!=null&&StartupCommand.Equals(k.GetValue(AutoName));
  }
  void ChangeStartup(){
    try{
      using(var k=Registry.CurrentUser.CreateSubKey(AutoKey)){
        if(IsStartup())k.DeleteValue(AutoName,false);
        else if(k.GetValue(AutoName)==null)k.SetValue(AutoName,StartupCommand);
        else throw new Exception("启动项名称已占用");
      }
      startup.Checked=IsStartup();
    }catch(Exception e){MessageBox.Show(e.Message,"无法调整启动项");}
  }
  void EndPush(){if(release.Enabled){release.Stop();Command("up");}}
  static bool ValidKeys(string value){
    if(value==null||value.Length!=4)return false;
    for(int i=0;i<4;i++){
      char c=value[i];
      if(!(c>='A'&&c<='Z'||c>='0'&&c<='9')||value.IndexOf(c)!=i)return false;
    }
    return true;
  }
  void SaveKeys(string value){
    if(!ValidKeys(value)){Command("error:按键必须是四个不同的字母或数字");return;}
    var old=shortcuts;
    try{
      shortcuts=value;
      var conflict=Bind(true);
      if(conflict.Length>0)throw new InvalidOperationException("系统已占用 Ctrl + Alt +"+conflict);
      var tmp=KeyFile+".tmp";
      File.WriteAllText(tmp,value);
      if(File.Exists(KeyFile))File.Replace(tmp,KeyFile,null);else File.Move(tmp,KeyFile);
      Bind();
      Command("saved:"+value);
    }catch(Exception e){
      shortcuts=old;Bind();Command("error:"+e.Message);
    }
  }
  string Bind(bool trial=false){
    EndPush();
    string failures="";
    for(int i=0;i<4;i++)if(bound[i])UnregisterHotKey(Handle,100+i);
    for(int i=0;i<4;i++){
      bool wanted=!test&&(trial||keys.Checked&&(inRoom||i==2)&&(i!=3||armed));
      bound[i]=wanted&&RegisterHotKey(Handle,100+i,0x4003,shortcuts[i]);
      if((wanted&&!bound[i])||(test&&trial&&simulatedConflict==shortcuts[i]))failures+=" "+shortcuts[i];
    }
    micItem.Text="切换麦克风    Ctrl+Alt+"+shortcuts[0];
    deafItem.Text="切换收听        Ctrl+Alt+"+shortcuts[1];
    floating.Text="通话悬浮窗    Ctrl+Alt+"+shortcuts[2];
    keys.Text="全局快捷键"+(failures.Length>0?"（占用"+failures+"）":"");
    return failures;
  }
  protected override void WndProc(ref Message m){
    if(m.Msg==0x312){
      int i=m.WParam.ToInt32()-100;
      if(i==0)Command("mic");
      if(i==1)Command("deaf");
      if(i==2)ToggleOverlay();
      if(i==3&&armed){Command("down");release.Start();}
      return;
    }
    base.WndProc(ref m);
  }
  void Command(string command){
    if(!ready||web.CoreWebView2==null)return;
    web.CoreWebView2.PostWebMessageAsString(command);
  }
  void ToggleOverlay(){if(overlay.Visible)overlay.Hide();else overlay.Show();}
  void SetFullscreen(bool enabled){
    if(quitting||fullscreen==enabled)return;
    fullscreen=enabled;
    if(enabled){
      previousState=WindowState;
      beforeFullscreen=previousState==FormWindowState.Normal?Bounds:RestoreBounds;
      var monitor=Screen.FromControl(this);
      WindowState=FormWindowState.Normal;
      FormBorderStyle=FormBorderStyle.None;
      Bounds=monitor.Bounds;
    }else{
      FormBorderStyle=FormBorderStyle.Sizable;
      Bounds=beforeFullscreen;
      WindowState=previousState;
    }
  }
  void Restore(){Show();WindowState=FormWindowState.Normal;Activate();}
  void ToTray(){
    Hide();
    if(!tip&&!test){tip=true;tray.ShowBalloonTip(3000,"Echo 已最小化到托盘","通话与屏幕共享仍在继续。双击恢复，右键退出。",ToolTipIcon.Info);}
  }
  void StateMessage(object sender,CoreWebView2WebMessageReceivedEventArgs e){
    if(e.Source!=origin&&!e.Source.StartsWith(origin+"#"))return;
    try{
      var message=e.TryGetWebMessageAsString();
      if(message=="bindings"){Command("bindings:"+shortcuts);return;}
      if(message.StartsWith("saveKeys:")){SaveKeys(message.Substring(9));return;}
      if(message=="newMessage"){
        if(!test&&(!Visible||!ContainsFocus))tray.ShowBalloonTip(4000,"Echo · 新消息","点击打开 Echo 查看消息。",ToolTipIcon.Info);
        return;
      }
      var v=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(message);
      string room=(string)v["room"],voice=(string)v["label"],speakers=(string)v["speakers"];
      bool next=(bool)v["armed"],sharing=(bool)v["sharing"],joined=(bool)v["joined"];
      if(armed!=next||inRoom!=joined){armed=next;inRoom=joined;Bind();}
      state=voice;
      string incoming=(string)v["ringing"];
      if(!test&&incoming.Length>0&&incoming!=ringing&&(!Visible||!ContainsFocus))
        tray.ShowBalloonTip(6000,"Echo · 好友来电","点击打开 Echo，选择接听或拒接。",ToolTipIcon.Info);
      ringing=incoming;
      overlay.UpdateState(room,voice,speakers,sharing);
      tray.Text="Echo · "+(ringing.Length>0?"好友来电":voice)+(sharing?" · 共享中":"");
    }catch(ArgumentException){}catch(InvalidOperationException){}catch(System.Collections.Generic.KeyNotFoundException){}catch(InvalidCastException){}
  }
  async void Start(object sender,EventArgs args){
    try{
#if PACKAGED
      var node=Path.Combine(Base,"node.exe");
      if(!File.Exists(node))throw new Exception("缺少内置运行环境，请重新安装 Echo。");
#else
      var node=File.ReadAllText(Path.Combine(Base,"node-path.txt")).Trim();
      if(!File.Exists(node))node="node.exe";
#endif
      var psi=new ProcessStartInfo(node,"desktop/host.mjs"+(test?" --self-test":"")){
        WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true,
        RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
      };
#if PACKAGED
      psi.EnvironmentVariables["ECHO_DESKTOP_DB"]=Path.Combine(Data,"echo.sqlite");
      psi.EnvironmentVariables.Remove("NODE_OPTIONS");
      psi.EnvironmentVariables.Remove("NODE_PATH");
#endif
      host=Process.Start(psi);
      host.ErrorDataReceived+=(o,e)=>{if(test&&e.Data!=null)Log(e.Data);};
      host.BeginErrorReadLine();
      var line=host.StandardOutput.ReadLineAsync();
      if(await Task.WhenAny(line,Task.Delay(12000))!=line)throw new Exception("服务启动超时");
      int port;
      if(!int.TryParse(await line,out port))throw new Exception("无法启动本地服务。请检查数据目录是否可写、端口 8792 是否被占用。");
      origin="http://127.0.0.1:"+port+"/";
      var folder=test?Path.Combine(Path.GetTempPath(),"echo-webview-"+Guid.NewGuid()):Path.Combine(Data,"WebView");
      var env=await CoreWebView2Environment.CreateAsync(null,folder);
      if(quitting)return;
      await web.EnsureCoreWebView2Async(env);
      var core=web.CoreWebView2;
      core.Settings.UserAgent+=" EchoDesktop/1";
      core.Settings.AreDefaultContextMenusEnabled=false;
      core.Settings.IsStatusBarEnabled=false;
      core.ContainsFullScreenElementChanged+=(o,e)=>SetFullscreen(core.ContainsFullScreenElement);
      core.NavigationStarting+=(o,e)=>{if(e.Uri!=origin&&!e.Uri.StartsWith(origin+"#"))e.Cancel=true;};
      core.NewWindowRequested+=(o,e)=>e.Handled=true;
      core.WebMessageReceived+=StateMessage;
      await core.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText(Path.Combine(Root,"desktop","bridge.js")));
      ready=true;tray.Visible=!test;Bind();
      core.Navigate(origin);
#if PACKAGED
      if(!test)StartUpdates();
#endif
      if(test)await Smoke();
      else if(Array.IndexOf(Environment.GetCommandLineArgs(),"--tray")>=0)ToTray();
    }catch(Exception e){
      if(test){Log(e.ToString());Environment.ExitCode=1;}
      else MessageBox.Show(e.Message,"Echo 启动失败");
      quitting=true;Close();
    }
  }
  void Log(string line){File.AppendAllText(Path.Combine(Base,"test.log"),line+Environment.NewLine);}
  async Task Wait(string expr){
    for(int i=0;i<90;i++){
      if(await web.CoreWebView2.ExecuteScriptAsync(expr)=="true")return;
      await Task.Delay(120);
    }
    throw new Exception("Timeout: "+expr);
  }
  async Task Smoke(){
#if PACKAGED
    var feed=Environment.GetEnvironmentVariable("ECHO_TEST_FEED");
    if(!String.IsNullOrEmpty(feed)){
      var newer=await Task.Run(()=>RunMaintenance("update",feed,null));
      if(newer!="")throw new Exception("Unexpected update for current build");
      Log("PASS: native updater, signed current release");
    }
#endif
    await Wait("!!document.querySelector('.lobby') && window.echoDesktop?.keys==='MDOV'");
    await web.CoreWebView2.ExecuteScriptAsync("showSettings();document.querySelector('.binding').value='D';document.querySelector('#preferences').requestSubmit()");
    await Wait("document.querySelector('#prefStatus').textContent.includes('重复')");
    await web.CoreWebView2.ExecuteScriptAsync("document.querySelector('.binding').value='K';document.querySelector('#preferences').requestSubmit()");
    await Wait("!dlg.open&&window.echoDesktop.keys==='KDOV'");
    if(shortcuts!="KDOV"||File.ReadAllText(KeyFile)!="KDOV")throw new Exception("key update failed");
    simulatedConflict='Z';
    await web.CoreWebView2.ExecuteScriptAsync("showSettings();document.querySelector('.binding').value='Z';document.querySelector('#preferences').requestSubmit()");
    await Wait("document.querySelector('#prefStatus').textContent.includes('占用')");
    if(shortcuts!="KDOV"||File.ReadAllText(KeyFile)!="KDOV")throw new Exception("key rollback failed");
    await web.CoreWebView2.ExecuteScriptAsync("document.querySelector('#resetPrefs').click();document.querySelector('#preferences').requestSubmit()");
    await Wait("!dlg.open&&window.echoDesktop.keys==='MDOV'");
    if(File.ReadAllText(KeyFile)!="MDOV")throw new Exception("key defaults failed");
    Log("PASS: key validation, persistence, simulated conflict rollback, defaults");
    await web.CoreWebView2.ExecuteScriptAsync("document.querySelector('.lobby').nickname.value='EchoTest';document.querySelector('.lobby').requestSubmit()");
    await Wait("!!current?.key");
    Command("deaf");await Wait("current.deaf===true");
    for(int i=0;i<20&&state!="已关闭收听";i++)await Task.Delay(150);
    if(state!="已关闭收听")throw new Exception("status bridge: "+state);
    ToggleOverlay();if(!overlay.Visible)throw new Exception("overlay");
    ToggleOverlay();ToTray();if(Visible)throw new Exception("tray");
    await web.CoreWebView2.ExecuteScriptAsync("showCall({id:'smoke',incoming:true,other:{nick:'Test',login:'test',color:0}})");
    for(int i=0;i<25&&ringing!="smoke";i++)await Task.Delay(150);
    if(ringing!="smoke")throw new Exception("Incoming call notification");
    await web.CoreWebView2.ExecuteScriptAsync("clearCallBox()");
    Command("deaf");await Wait("current.deaf===false");
    await web.CoreWebView2.ExecuteScriptAsync("window.ctx=new AudioContext();current.track=ctx.createMediaStreamDestination().stream.getAudioTracks()[0];sound.ptt=true;current.muted=false;syncMic(current)");
    await Wait("current.track.enabled===false");
    Command("down");await Wait("current.track.enabled===true");
    Command("up");await Wait("current.track.enabled===false");
    Restore();await Wait("!!current?.key");
    Command("mic");await Wait("current.muted===true");
    await web.CoreWebView2.ExecuteScriptAsync("leave(current);ctx.close()");
    await Wait("!current");
    Log("PASS: WebView2 room, native commands, status, overlay, hide, background push-to-talk, mute, restore, leave");
    quitting=true;Close();
  }
  protected override void OnFormClosing(FormClosingEventArgs e){
    if(!quitting&&ready&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;ToTray();return;}
    quitting=true;
    keys.Checked=false;Bind();release.Dispose();
    tray.Visible=false;tray.Dispose();overlay.Dispose();web.Dispose();
    if(test&&File.Exists(KeyFile))File.Delete(KeyFile);
    if(host!=null&&!host.HasExited){
      host.StandardInput.Close();
      if(!host.WaitForExit(2000))host.Kill();
    }
    base.OnFormClosing(e);
  }
  [STAThread] static void Main(string[] args){
    bool test=Array.IndexOf(args,"--self-test")>=0;
    bool first;
#if PACKAGED
    using(var installed=new System.Threading.Mutex(false,@"Local\EchoSpeakingInstalled"))
#endif
    using(var guard=new System.Threading.Mutex(true,test?null:@"Local\EchoSpeakingDesktop",out first)){
      if(!first){MessageBox.Show("Echo 已在运行，请双击系统托盘图标恢复窗口。");return;}
      SetProcessDPIAware();
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Directory.CreateDirectory(Data);
      Application.Run(new Echo(test));
#if PACKAGED
      if(!test&&importFile!=null)FinishImport();
#endif
    }
#if PACKAGED
    if(!test)LaunchNext();
#endif
  }
}
