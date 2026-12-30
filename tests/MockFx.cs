// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
// Local test stand-in only. Tell the test which loopback port to connect to.
using System;
using System.IO;
using System.Diagnostics;
class Stub {
 static void Main(string[] args){
  if(args[0]!="http"||args[2]!="--domain"||Array.IndexOf(args,"--no-inspect")<0)Environment.Exit(2);
  File.WriteAllText("fixture.txt",args[1]+" "+Process.GetCurrentProcess().Id);
  Console.WriteLine("HTTPS: https://"+args[3]+".fxtun.ru");
  System.Threading.Thread.Sleep(90000);
 }
}
