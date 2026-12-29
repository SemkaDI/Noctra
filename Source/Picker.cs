// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;
class Picker {
 static string L(string ru,string en){return Environment.GetEnvironmentVariable("NOCTRA_LANG")=="en"?en:ru;}

 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd,int cmd);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int index);
 [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hwnd,int index,int value);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
 [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd,int msg,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] static extern bool FlashWindow(IntPtr hwnd,bool invert);
 const int EXSTYLE=-20, APPWINDOW=0x40000, TOOLWINDOW=0x80, SETICON=0x80;

 static void Front(IntPtr h,Timer release){
  if(IsIconic(h))ShowWindow(h,9);
  // Raise once, then return to the normal z-order so Alt+Tab still works.
  SetWindowPos(h,new IntPtr(-1),0,0,0,0,0x13);
  release.Stop();release.Start();
  if(!SetForegroundWindow(h))FlashWindow(h,true);
 }
 delegate bool Callback(IntPtr window, IntPtr param);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint id,Callback callback,IntPtr data);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder name,int max);
 static IntPtr Dialog(){
  IntPtr result=IntPtr.Zero;
  EnumThreadWindows(GetCurrentThreadId(),delegate(IntPtr h,IntPtr param){
   var name=new StringBuilder(128);
   GetClassName(h,name,name.Capacity);
   if(IsWindowVisible(h)&&name.ToString()=="#32770"){result=h;return false;}
   return true;
  },IntPtr.Zero);
  return result;
 }
 [STAThread] static void Main(string[] args){
  Application.EnableVisualStyles();
  var mode=args.Length>1?args[1]:"video";
  using(var owner=new Form())
  using(FileDialog file=mode=="save"?(FileDialog)new SaveFileDialog():new OpenFileDialog())
  using(var tray=new NotifyIcon())
  using(var release=new Timer())
  using(var showDialog=new Timer())
  using(var timer=new Timer()){
   owner.Text=L("NOCTRA — Выбор фильма","NOCTRA — Choose a movie");owner.ShowInTaskbar=false;owner.Opacity=0;owner.Size=new Size(1,1);owner.StartPosition=FormStartPosition.CenterScreen;
   owner.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
   file.Title=owner.Text;file.Filter=L("Видео|*.mov;*.mp4;*.m4v;*.webm;*.mkv;*.avi;*.ts;*.m2ts;*.wmv","Video|*.mov;*.mp4;*.m4v;*.webm;*.mkv;*.avi;*.ts;*.m2ts;*.wmv");
   if(mode=="audio"||mode=="background"){
    file.Title=owner.Text=mode=="background"?L("NOCTRA — Фоновая музыка","NOCTRA — Background music"):L("NOCTRA Music — Добавить треки","NOCTRA Music — Add tracks");
    file.Filter=L("Аудио|*.mp3;*.wav;*.flac;*.aac;*.m4a;*.ogg;*.opus;*.wma;*.aif;*.aiff","Audio|*.mp3;*.wav;*.flac;*.aac;*.m4a;*.ogg;*.opus;*.wma;*.aif;*.aiff");
    ((OpenFileDialog)file).Multiselect=mode=="audio";
   }else if(mode=="save"){
    file.Title=owner.Text=L("NOCTRA Music — Сохранить плейлист","NOCTRA Music — Save playlist");
    file.FileName="Noctra Music.json";file.Filter=L("Плейлист NOCTRA|*.json","NOCTRA playlist|*.json");file.DefaultExt="json";
   }
   owner.TopMost=true;owner.Show();
   release.Interval=2500;
   release.Tick+=delegate{
    release.Stop();owner.TopMost=false;
    var h=Dialog();
    if(h!=IntPtr.Zero)SetWindowPos(h,new IntPtr(-2),0,0,0,0,0x13);
   };
   Action front=delegate{
    var h=Dialog();
    if(h!=IntPtr.Zero)Front(h,release);
   };
   tray.Icon=owner.Icon;tray.Text=owner.Text;tray.MouseClick+=(s,e)=>front();tray.Visible=true;
   timer.Interval=800;timer.Tick+=(s,e)=>{
    if(args.Length>0)try{using(var parent=Process.GetProcessById(int.Parse(args[0]))){if(parent.HasExited)Environment.Exit(0);}}catch{Environment.Exit(0);}
   };
   showDialog.Interval=60;
   showDialog.Tick+=delegate{
    var h=Dialog();
    if(h==IntPtr.Zero||h==owner.Handle||!IsWindowVisible(h))return;
    showDialog.Stop();
    // Windows registers the actual dialog with the taskbar when it becomes visible.
    var style=GetWindowLong(h,EXSTYLE);
    ShowWindow(h,0);
    SetWindowLong(h,EXSTYLE,(style|APPWINDOW)&~TOOLWINDOW);
    SendMessage(h,SETICON,IntPtr.Zero,owner.Icon.Handle);
    SendMessage(h,SETICON,new IntPtr(1),owner.Icon.Handle);
    ShowWindow(h,5);
    owner.TopMost=true;Front(h,release);
   };
   showDialog.Start();
   timer.Start();
   try{
    if(file.ShowDialog(owner)==DialogResult.OK){
     var data=Encoding.UTF8.GetBytes(String.Join("\n",file.FileNames));
     using(var output=Console.OpenStandardOutput())output.Write(data,0,data.Length);
    }
   }finally{tray.Visible=false;}
  }
 }
}
