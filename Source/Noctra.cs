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
  hint.Text="Открываю окно просмотра…"; Send("open "+chosen);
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
 Noctra(){
  Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  Text="NOCTRA  •  Управление";ClientSize=new Size(466,375);BackColor=bg;StartPosition=FormStartPosition.CenterScreen;
  FormBorderStyle=FormBorderStyle.FixedSingle;MaximizeBox=false;DoubleBuffered=true;AutoScaleMode=AutoScaleMode.None;
  TextAt("NOCTRA",66,9,175,40,18,Color.White,true);
  TextAt("Different places. Same movie.",68,44,220,24,9,gold,false);
  TextAt("УПРАВЛЕНИЕ СЕАНСОМ",246,20,196,40,9,gold,true).TextAlign=ContentAlignment.MiddleRight;
  state=TextAt("Запускаю кинотеатр…",26,92,414,36,16,mint,true);
  hint=TextAt("Выбери браузер и нажми «Открыть зал».",27,132,410,48,10,dim,false);
  count=TextAt("",27,177,414,24,10,Color.White,true);
  TextAt("Браузер",27,209,94,34,10,dim,false);
  browsers=new ComboBox{Location=new Point(122,210),Size=new Size(318,34),Font=new Font("Segoe UI",11),DropDownStyle=ComboBoxStyle.DropDownList,FlatStyle=FlatStyle.Flat,BackColor=tile,ForeColor=Color.White};
  browsers.Items.AddRange(new object[]{"Автоматически","Google Chrome","Microsoft Edge","Mozilla Firefox"});
  browsers.SelectedIndex=0;
  try{browsers.SelectedIndex=Math.Max(0,Array.IndexOf(codes,File.ReadAllText(preference).Trim()=="firefox"?"nativefirefox":File.ReadAllText(preference).Trim()));}catch{}
  Controls.Add(browsers);
  open=ActionAt("Открыть зал",26,270,248,gold,bg,(o,e)=>OpenCinema());open.Enabled=false;
  ActionAt("Завершить",284,270,156,tile,Color.White,(o,e)=>Close());
  var help=ActionAt("Инструкция",18,322,112,bg,dim,(o,e)=>Process.Start(Path.Combine(root,"README.txt")));
  help.Font=new Font("Segoe UI",9);
  TextAt("created by semka with AI",213,330,226,28,9,dim,false).TextAlign=ContentAlignment.MiddleRight;
  Shown+=(o,e)=>Start();
  FormClosing+=(o,e)=>{
   if(confirmFx&&!stopped&&e.CloseReason==CloseReason.UserClosing&&server!=null&&!server.HasExited){
    var answer=MessageBox.Show(this,"Завершить сеанс и закрыть fxTunnel?\n\nЕсли выбрать «Нет», зал и туннель продолжат работать.","NOCTRA · fxTunnel",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2);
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
  error=true;state.Text="Зал не запущен";state.ForeColor=gold;hint.Text=detail;count.Text="";open.Enabled=false;
 }
 void UpdateState(string text){
  if(stopped)return;
  if(text=="!occupied"){Fail("Порт 8787 уже занят. Закрой предыдущий NOCTRA и запусти приложение ещё раз.");return;}
  if(text=="!browser"){hint.Text="Не удалось открыть выбранный браузер. Попробуй другой или проверь распаковку архива.";return;}
  if(text=="!opened"){opened=true;hint.Text="Окно просмотра открыто. Выбери сеть и войди в зал.";return;}
  if(text=="!exit"&&!error){Fail("Сервер остановлен. Проверь распаковку архива и перезапусти приложение.");return;}
  if(!text.StartsWith("!state "))return;
  string[] parts=text.Split(' ');string m=parts[1];open.Enabled=true;
  confirmFx=m=="fx"&&parts.Length>3&&parts[3]=="ask";
  state.Text=m=="ready"?"Зал готов":m=="waiting"?"Подключаю сеть…":m=="fx"?"В эфире   /   fxTunnel":m=="funnel"?"В эфире   /   Funnel":"В эфире   /   Radmin VPN";
  hint.Text=m=="ready"?(opened?"Выбери сеть в браузере.":"Выбери браузер и нажми «Открыть зал»."):m=="waiting"?"Если потребуется разрешение, подтверди его в браузере.":m=="fx"?"Скопируй приглашение. Если задан пароль, передай его отдельно.":m=="funnel"?"Скопируй ссылку в браузере. При выходе туннель закроется.":"Друзья могут войти по ссылке из браузера через общую сеть Radmin VPN.";
  count.Text=(m=="ready"||m=="waiting")?"":"Участников в зале  ·  "+parts[2];
 }
 void Notify(string msg){try{if(!stopped)BeginInvoke(new Action(()=>UpdateState(msg)));}catch{}}
 void Start(){
  try{
   string rt=Path.Combine(root,"runtime"),node=Path.Combine(rt,"node.exe");

   if(!File.Exists(node)||!File.Exists(Path.Combine(root,"server.mjs"))){Fail("Распакуй архив целиком. В папке приложения не найдены файлы запуска.");return;}
   var p=new ProcessStartInfo(node,"server.mjs"){WorkingDirectory=root,CreateNoWindow=true,UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
   var env=p.EnvironmentVariables;env["PATH"]=rt+";"+env["PATH"];env["ZAL_GUI"]="1";env["OPEN_ZAL"]="0";env["PORT"]="8787";env["BIND"]="127.0.0.1";env.Remove("HOST_KEY");env.Remove("NODE_OPTIONS");env.Remove("NODE_PATH");
   server=new Process{StartInfo=p,EnableRaisingEvents=true};
   server.OutputDataReceived+=(o,e)=>{if(e.Data!=null)Notify(e.Data);};
   server.ErrorDataReceived+=(o,e)=>{};
   server.Exited+=(o,e)=>Notify("!exit");
   server.Start();server.BeginOutputReadLine();server.BeginErrorReadLine();
  }catch{Fail("Не удалось запустить сервер. Проверь, что архив распакован полностью.");}
 }
 [STAThread] static void Main(){SetProcessDPIAware();Application.EnableVisualStyles();Application.Run(new Noctra());}
}
