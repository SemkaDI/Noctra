// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;
using System.Drawing.Drawing2D;

class Noctra : Form {
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 readonly string root=AppDomain.CurrentDomain.BaseDirectory;
 readonly Color gold=Color.FromArgb(246,210,156),mint=Color.FromArgb(145,223,191),dim=Color.FromArgb(170,193,190);
 readonly Color bg=Color.FromArgb(11,26,29),tile=Color.FromArgb(22,44,46);
 Process server;
 Label state,hint,count;
 Button open;
 ComboBox browsers;
 bool opened;
 string preference=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Noctra","browser.txt");
 string[] codes={"auto","chrome","msedge","nativefirefox"};
 void OpenCinema(){
  string chosen=codes[browsers.SelectedIndex];
  try{Directory.CreateDirectory(Path.GetDirectoryName(preference));File.WriteAllText(preference,chosen);}catch{}
  hint.Text=L("Открываю окно просмотра…","Opening the room…"); Send("open "+chosen);
 }
 bool stopped,error,confirmFx;
 Label TextAt(string t,int x,int y,int w,int h,float sz,Color c,bool bold){
  var l=new Label{Text=t,Location=new Point(x,y),Size=new Size(w,h),Font=new Font("Segoe UI",sz,bold?FontStyle.Bold:FontStyle.Regular),ForeColor=c,BackColor=Color.Transparent,TextAlign=ContentAlignment.MiddleLeft};
  Controls.Add(l);return l;
 }
 Button ActionAt(string t,int x,int y,int w,Color back,Color fore,EventHandler click){
  var b=new Button{Text=t,Location=new Point(x,y),Size=new Size(w,44),Font=new Font("Segoe UI",10,FontStyle.Bold),BackColor=back,ForeColor=fore,FlatStyle=FlatStyle.Flat,Cursor=Cursors.Hand};
  b.FlatAppearance.BorderSize=0;b.Click+=click;Controls.Add(b);return b;
 }
 protected override void OnPaint(PaintEventArgs e){
  base.OnPaint(e);
  var g=e.Graphics;g.SmoothingMode=SmoothingMode.AntiAlias;
  using(var brush=new SolidBrush(gold)){
   g.FillEllipse(brush,24,23,32,32);
   using(var cut=new SolidBrush(bg))g.FillEllipse(cut,35,17,28,28);
   g.FillPolygon(brush,new Point[]{new Point(52,21),new Point(54,28),new Point(61,30),new Point(54,32),new Point(52,39),new Point(50,32),new Point(43,30),new Point(50,28)});
  }
  using(var pen=new Pen(tile))g.DrawLine(pen,26,80,440,80);
 }
 static bool english;
 static string L(string ru,string en){return english?en:ru;}
 void PickLanguage(){
  Text="NOCTRA  •  Русский / English";
  ClientSize=new Size(466,254);
  TextAt("NOCTRA",66,9,175,40,18,Color.White,true);
  TextAt("Different places. Same movie.",68,44,260,24,9,gold,false);
  TextAt("Выбери язык",26,94,400,34,16,Color.White,true);
  TextAt("Choose your language",28,127,400,26,10,dim,false);
  var ru=ActionAt("Русский",26,176,198,gold,bg,(o,e)=>{english=false;DialogResult=DialogResult.OK;});
  var en=ActionAt("English",242,176,198,mint,bg,(o,e)=>{english=true;DialogResult=DialogResult.OK;});
  Shown+=(o,e)=>{
   try{english=File.ReadAllText(Path.Combine(Path.GetDirectoryName(preference),"language.txt")).Trim()=="en";}catch{}
   (english?en:ru).Focus();
  };
 }
 Noctra(bool selecting=false){
  Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  Text=L("NOCTRA  •  Управление","NOCTRA  •  Host controls");ClientSize=new Size(466,375);BackColor=bg;StartPosition=FormStartPosition.CenterScreen;
  FormBorderStyle=FormBorderStyle.FixedSingle;MaximizeBox=false;DoubleBuffered=true;AutoScaleMode=AutoScaleMode.None;
  if(selecting){PickLanguage();return;}
  TextAt("NOCTRA",66,9,175,40,18,Color.White,true);
  TextAt("Different places. Same movie.",68,44,220,24,9,gold,false);
  TextAt(L("УПРАВЛЕНИЕ СЕАНСОМ","HOST CONTROLS"),246,20,196,40,9,gold,true).TextAlign=ContentAlignment.MiddleRight;
  state=TextAt(L("Запускаю кинотеатр…","Starting Noctra…"),26,92,414,36,16,mint,true);
  hint=TextAt(L("Выбери браузер и нажми «Открыть зал».","Choose a browser and click Open room."),27,132,410,48,10,dim,false);
  count=TextAt("",27,177,414,24,10,Color.White,true);
  TextAt(L("Браузер","Browser"),27,209,94,34,10,dim,false);
  browsers=new ComboBox{Location=new Point(122,210),Size=new Size(318,34),Font=new Font("Segoe UI",11),DropDownStyle=ComboBoxStyle.DropDownList,FlatStyle=FlatStyle.Flat,BackColor=tile,ForeColor=Color.White};
  browsers.Items.AddRange(new object[]{L("Автоматически","Automatic"),"Google Chrome","Microsoft Edge","Mozilla Firefox"});
  browsers.SelectedIndex=0;
  try{browsers.SelectedIndex=Math.Max(0,Array.IndexOf(codes,File.ReadAllText(preference).Trim()=="firefox"?"nativefirefox":File.ReadAllText(preference).Trim()));}catch{}
  Controls.Add(browsers);
  open=ActionAt(L("Открыть зал","Open room"),26,270,248,gold,bg,(o,e)=>OpenCinema());open.Enabled=false;
  ActionAt(L("Завершить","End session"),284,270,156,tile,Color.White,(o,e)=>Close());
  var help=ActionAt(L("Инструкция","User guide"),18,322,112,bg,dim,(o,e)=>Process.Start(Path.Combine(root,english?"README.en.txt":"README.txt")));
  help.Font=new Font("Segoe UI",9);
  TextAt("created by semka with AI",213,330,226,28,9,dim,false).TextAlign=ContentAlignment.MiddleRight;
  Shown+=(o,e)=>Start();
  FormClosing+=(o,e)=>{
   if(confirmFx&&!stopped&&e.CloseReason==CloseReason.UserClosing&&server!=null&&!server.HasExited){
    var answer=MessageBox.Show(this,L("Завершить сеанс и закрыть fxTunnel?\n\nЕсли выбрать «Нет», зал и туннель продолжат работать.","End the session and close fxTunnel?\n\nChoose No to keep the room and tunnel running."),"NOCTRA · fxTunnel",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2);
    if(answer!=DialogResult.Yes){e.Cancel=true;return;}
   }
   Stop();
  };
 }
 void Send(string cmd){try{if(server!=null&&!server.HasExited){server.StandardInput.WriteLine(cmd);server.StandardInput.Flush();}}catch{}}
 void Stop(){
  stopped=true;Send("stop");
  try{if(server!=null&&!server.WaitForExit(2200))server.Kill();}catch{}
 }
 void Fail(string detail){
  error=true;state.Text=L("Зал не запущен","Room unavailable");state.ForeColor=gold;hint.Text=detail;count.Text="";open.Enabled=false;
 }
 void UpdateState(string text){
  if(stopped)return;
  if(text=="!occupied"){Fail(L("Порт 8787 уже занят. Закрой предыдущий NOCTRA и запусти приложение ещё раз.","Port 8787 is in use. Close the other Noctra window and try again."));return;}
  if(text=="!browser"){hint.Text=L("Не удалось открыть выбранный браузер. Попробуй другой или проверь распаковку архива.","Couldn't start the selected browser. Try another or check the extracted files.");return;}
  if(text=="!opened"){opened=true;hint.Text=L("Окно просмотра открыто. Выбери сеть и войди в зал.","Browser opened. Choose a network and join the room.");return;}
  if(text=="!exit"&&!error){Fail(L("Сервер остановлен. Проверь распаковку архива и перезапусти приложение.","The server stopped. Check the extracted files and restart Noctra."));return;}
  if(!text.StartsWith("!state "))return;
  string[] parts=text.Split(' ');string m=parts[1];open.Enabled=true;
  confirmFx=m=="fx"&&parts.Length>3&&parts[3]=="ask";
  state.Text=m=="ready"?L("Зал готов","Room ready"):m=="waiting"?L("Подключаю сеть…","Connecting…"):m=="fx"?L("В эфире   /   fxTunnel","Live   /   fxTunnel"):m=="funnel"?L("В эфире   /   Funnel","Live   /   Funnel"):L("В эфире   /   Radmin VPN","Live   /   Radmin VPN");
  hint.Text=m=="ready"?(opened?L("Выбери сеть в браузере.","Select a network in your browser."):L("Выбери браузер и нажми «Открыть зал».","Choose a browser and click Open room.")):m=="waiting"?L("Если потребуется разрешение, подтверди его в браузере.","If prompted, approve access in your browser."):m=="fx"?L("Скопируй приглашение. Если задан пароль, передай его отдельно.","Copy the invitation. Send the password separately if you set one."):m=="funnel"?L("Скопируй ссылку в браузере. При выходе туннель закроется.","Copy the link in your browser. The tunnel closes when you exit."):L("Друзья могут войти по ссылке из браузера через общую сеть Radmin VPN.","Friends on your Radmin VPN network can open the link in their browsers.");
  count.Text=(m=="ready"||m=="waiting")?"":L("Участников в зале  ·  ","People in the room  ·  ")+parts[2];
 }
 void Notify(string msg){try{if(!stopped)BeginInvoke(new Action(()=>UpdateState(msg)));}catch{}}
 void Start(){
  try{
   string rt=Path.Combine(root,"runtime"),node=Path.Combine(rt,"node.exe");

   if(!File.Exists(node)||!File.Exists(Path.Combine(root,"server.mjs"))){Fail(L("Распакуй архив целиком. В папке приложения не найдены файлы запуска.","Extract the entire archive. Some startup files are missing."));return;}
   var p=new ProcessStartInfo(node,"server.mjs"){WorkingDirectory=root,CreateNoWindow=true,UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
   var env=p.EnvironmentVariables;env["NOCTRA_LANG"]=english?"en":"ru";env["PATH"]=rt+";"+env["PATH"];env["ZAL_GUI"]="1";env["OPEN_ZAL"]="0";env["PORT"]="8787";env["BIND"]="127.0.0.1";env.Remove("HOST_KEY");env.Remove("NODE_OPTIONS");env.Remove("NODE_PATH");
   server=new Process{StartInfo=p,EnableRaisingEvents=true};
   server.OutputDataReceived+=(o,e)=>{if(e.Data!=null)Notify(e.Data);};
   server.ErrorDataReceived+=(o,e)=>{};
   server.Exited+=(o,e)=>Notify("!exit");
   server.Start();server.BeginOutputReadLine();server.BeginErrorReadLine();
  }catch{Fail(L("Не удалось запустить сервер. Проверь, что архив распакован полностью.","Can't start the server. Make sure the archive is fully extracted."));}
 }
 [STAThread] static void Main(){SetProcessDPIAware();Application.EnableVisualStyles();
  using(var selector=new Noctra(true)){
   if(selector.ShowDialog()!=DialogResult.OK)return;
   try{
    string dir=Path.GetDirectoryName(selector.preference);
    Directory.CreateDirectory(dir);
    File.WriteAllText(Path.Combine(dir,"language.txt"),english?"en":"ru");
   }catch{}
  }
  Application.Run(new Noctra());
 }
}
