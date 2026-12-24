#if PACKAGED
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

partial class Echo {
  static string importFile,installer;
  static readonly string Feed=Path.Combine(Data,"update-source.txt");
  static readonly string VersionText=File.ReadAllText(Path.Combine(Base,"desktop","version.txt")).Trim();
  readonly Timer updates=new Timer{Interval=6*60*60*1000};
  readonly ToolStripMenuItem checkUpdate=new ToolStripMenuItem("检查更新 · "+VersionText);
  bool busy;

  static string RunMaintenance(string action,string source,string expected){
    var info=new ProcessStartInfo(Path.Combine(Base,"node.exe"),"desktop/maintenance.mjs"){
      UseShellExecute=false,WorkingDirectory=Base,CreateNoWindow=true,
      RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
      StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
    };
    info.EnvironmentVariables.Remove("NODE_OPTIONS");
    info.EnvironmentVariables.Remove("NODE_PATH");
    using(var p=Process.Start(info)){
      var output=p.StandardOutput.ReadToEndAsync();
      var error=p.StandardError.ReadToEndAsync();
      var input=Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new {action,source,expected,folder=Data}));
      p.StandardInput.BaseStream.Write(input,0,input.Length);
      p.StandardInput.Close();
      p.WaitForExit();
      if(p.ExitCode!=0)throw new Exception(error.Result.Trim());
      return output.Result.Trim();
    }
  }
  void MaintenanceMenu(ContextMenuStrip menu){
    menu.Items.Add(new ToolStripSeparator());
    menu.Items.Add("导入数据或恢复备份…",null,(o,e)=>{
      if(server!=""){MessageBox.Show("导入只替换这台电脑上的数据。请先在托盘菜单「服务器」里切换到“本机”。","Echo");return;}
      if(inRoom||busy){MessageBox.Show("请先退出语音并等待更新检查结束。");return;}
      using(var picker=new OpenFileDialog{Title="选择可信的 Echo 数据库或备份",Filter="Echo 数据库|*.sqlite;*.db"}){
        if(picker.ShowDialog()!=DialogResult.OK||quitting)return;
        if(MessageBox.Show("将用以下数据库替换本机账号、频道、聊天和附件，不合并记录。\n\n"+picker.FileName+
          "\n\n现有数据库会先备份，原文件不变。导入后将重启并需要重新登录。继续吗？","导入 Echo 数据",
          MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes||inRoom||quitting)return;
        importFile=picker.FileName;
        quitting=true;
        Close();
      }
    });
    menu.Items.Add("打开数据目录",null,(o,e)=>Process.Start("explorer.exe","\""+Data+"\""));
    checkUpdate.Click+=(o,e)=>CheckUpdates(true);
    menu.Items.Add(checkUpdate);
    menu.Items.Add("自动更新设置…",null,(o,e)=>ConfigureFeed());
  }
  void ConfigureFeed(){
    if(busy)return;
    using(var box=new Form{Text="Echo · 自动更新",Width=500,Height=208,StartPosition=FormStartPosition.CenterScreen,
      FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}){
      var path=new TextBox{Left=16,Top=53,Width=350};
      var browse=new Button{Text="选择文件夹",Left=374,Top=50,Width=92,Height=28};
      var save=new Button{Text="保存",Left=286,Top=122,Width=84,DialogResult=DialogResult.OK};
      var cancel=new Button{Text="取消",Left=382,Top=122,Width=84,DialogResult=DialogResult.Cancel};
      box.Controls.Add(new Label{Left=16,Top=16,Width=450,Height=34,Text="输入 HTTPS 更新目录或选择包含 latest.json 的本地文件夹。\n留空关闭自动更新。"});
      box.Controls.Add(new Label{Left=16,Top=88,Width=450,Text="启动时和每 6 小时自动检查，安装前询问。"});
      box.Controls.AddRange(new Control[]{path,browse,save,cancel});
      box.AcceptButton=save;box.CancelButton=cancel;
      browse.Click+=(o,e)=>{using(var dir=new FolderBrowserDialog{ShowNewFolderButton=false}){
        if(dir.ShowDialog()==DialogResult.OK)path.Text=dir.SelectedPath;
      }};
      try{
        if(File.Exists(Feed))path.Text=File.ReadAllText(Feed);
        if(box.ShowDialog()!=DialogResult.OK)return;
        var value=path.Text.Trim();
        if(value==""){File.Delete(Feed);return;}
        Uri uri;
        if(!Uri.TryCreate(value,UriKind.Absolute,out uri)||uri.IsUnc||
          !(uri.Scheme=="https"&&uri.UserInfo==""&&uri.Query==""&&uri.Fragment==""||uri.IsFile&&Directory.Exists(value))){
          MessageBox.Show("请选择本地文件夹或填写 HTTPS 目录地址。");return;
        }
        File.WriteAllText(Feed,value);
      }catch(Exception ex){MessageBox.Show(ex.Message);return;}
    }
    CheckUpdates(true);
  }
  void StartUpdates(){
    // Remove only completed, older downloads made by this updater.
    try{
      var folder=Path.Combine(Data,"Updates");
      if(Directory.Exists(folder))foreach(var file in Directory.GetFiles(folder,"Echo-*.exe")){
        if(System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(file),@"^Echo-\d+\.\d+\.\d+-[a-f0-9-]{36}\.exe$")&&
           File.GetLastWriteTimeUtc(file)<DateTime.UtcNow.AddDays(-1))File.Delete(file);
      }
    }catch(IOException){}catch(UnauthorizedAccessException){}
    updates.Tick+=(o,e)=>CheckUpdates(false);
    updates.Start();
    FormClosed+=(o,e)=>updates.Dispose();
    CheckUpdates(false);
  }
  async void CheckUpdates(bool manual){
    if(busy||quitting)return;
    if(!File.Exists(Feed)){if(manual)ConfigureFeed();return;}
    if(inRoom){if(manual)MessageBox.Show("请先退出语音再更新。");return;}
    busy=true;
    checkUpdate.Enabled=false;
    try{
      checkUpdate.Text="正在检查更新…";
      var source=File.ReadAllText(Feed);
      var next=await Task.Run(()=>RunMaintenance("update",source,null));
      if(quitting||inRoom)return;
      if(next==""){if(manual)MessageBox.Show("已是最新版本 "+VersionText);return;}
      if(MessageBox.Show("发现 Echo "+next+"，现在下载并重启安装吗？","Echo 更新",
        MessageBoxButtons.YesNo,MessageBoxIcon.Information)!=DialogResult.Yes||quitting||inRoom)return;
      checkUpdate.Text="正在下载并校验 "+next;
      var file=await Task.Run(()=>RunMaintenance("update",source,next));
      if(file=="")throw new Exception("更新源已变化，请重试");
      if(quitting||inRoom){File.Delete(file);return;}
      installer=file;
      quitting=true;Close();
    }catch(Exception ex){if(!quitting&&(manual||checkUpdate.Text.StartsWith("正在下载")))MessageBox.Show(ex.Message,"更新未完成");}
    finally{busy=false;if(!quitting){checkUpdate.Enabled=true;checkUpdate.Text="检查更新 · "+VersionText;}}
  }
  static void FinishImport(){
    try{
      var saved=RunMaintenance("import",importFile,null);
      MessageBox.Show("数据已导入。"+(saved!=""?"\n原数据库备份位于\n"+saved:""),"Echo");
    }catch(Exception ex){MessageBox.Show("未完成导入。\n"+ex.Message,"Echo");}
  }
  static void LaunchNext(){
    try{
      if(importFile!=null)Process.Start(Application.ExecutablePath);
      else if(installer!=null)Process.Start(new ProcessStartInfo(installer,"/SILENT /NORESTART /ECHOUPDATE=1"){UseShellExecute=false});
    }catch(Exception e){MessageBox.Show(e.Message,"请手动启动 Echo");}
  }
}
#endif
