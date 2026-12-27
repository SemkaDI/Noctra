// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;
using System.Text.RegularExpressions;

class FxCode {
 static string L(string ru,string en){return Environment.GetEnvironmentVariable("NOCTRA_LANG")=="en"?en:ru;}
 [STAThread]
 static void Main(){
  var code=Console.ReadLine();
  if(code==null||!Regex.IsMatch(code,@"\A[A-Za-z0-9-]{4,24}\z"))return;
  Application.EnableVisualStyles();
  using(var window=new Form()){
   window.Text="NOCTRA  ·  fxTunnel CLI";
   window.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
   window.FormBorderStyle=FormBorderStyle.FixedSingle;
   window.MaximizeBox=false;
   window.TopMost=true;
   window.StartPosition=FormStartPosition.Manual;
   window.BackColor=Color.FromArgb(22,23,34);
   window.ForeColor=Color.White;
   window.Font=new Font("Segoe UI",10);
   window.ClientSize=new Size(342,184);
   var area=Screen.FromPoint(Cursor.Position).WorkingArea;
   window.Location=new Point(area.Right-window.Width-18,area.Bottom-window.Height-18);
   var title=new Label{Text=L("Код входа в fxTunnel","fxTunnel sign-in code"),Bounds=new Rectangle(8,10,326,25),TextAlign=ContentAlignment.MiddleCenter};
   var value=new Label{Text=code,Bounds=new Rectangle(4,36,334,47),TextAlign=ContentAlignment.MiddleCenter,Font=new Font("Consolas",code.Length>16?14:code.Length>11?19:26,FontStyle.Bold)};
   var copy=new Button{Text=L("Скопировать код","Copy code"),Bounds=new Rectangle(26,90,290,38),FlatStyle=FlatStyle.Flat,BackColor=Color.FromArgb(202,189,255),ForeColor=Color.Black};
   copy.Click+=(s,e)=>{
    try{Clipboard.SetText(code);copy.Text=L("Скопировано","Copied");}
    catch{copy.Text=L("Повторить копирование","Try copying again");}
   };
   var note=new Label{Text=L("Вставь код на сайте и нажми Authorize CLI.\nНе отправляй этот код друзьям.","Enter the code online and click Authorize CLI.\nDo not share this code with friends."),Bounds=new Rectangle(3,132,336,46),TextAlign=ContentAlignment.MiddleCenter,Font=new Font("Segoe UI",9)};
   window.Controls.AddRange(new Control[]{title,value,copy,note});
   window.Shown+=(s,e)=>{
    var watcher=new Thread(()=>{
     try{Console.ReadLine();}catch{}
     try{window.BeginInvoke(new Action(window.Close));}catch(InvalidOperationException){}
    });
    watcher.IsBackground=true;
    watcher.Start();
   };
   Application.Run(window);
  }
 }
}
