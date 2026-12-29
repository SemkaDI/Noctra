// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Collections.Generic;

class Unpack {
 static int Main(string[] args){
  try{
   if(args.Length!=4)return 1;
   string root=Path.GetFullPath(args[1])+Path.DirectorySeparatorChar;
   if(Directory.Exists(root))return 2;
   using(var input=File.Open(args[0],FileMode.Open,FileAccess.Read,FileShare.Read)){
    using(var sha=SHA256.Create()){
     var digest=BitConverter.ToString(sha.ComputeHash(input)).Replace("-","");
     if(!String.Equals(digest,args[2],StringComparison.OrdinalIgnoreCase))return 3;
    }
    input.Position=0;
    using(var zip=new ZipArchive(input,ZipArchiveMode.Read)){
     if(zip.Entries.Count>6000)return 4;
     long total=0;
     var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
     var buffer=new byte[65536];
     foreach(var entry in zip.Entries){
      var name=entry.FullName.Replace('/','\\');
      if(name.Contains(":")||Path.IsPathRooted(name))return 5;
      var dest=Path.GetFullPath(Path.Combine(root,name));
      if(!dest.StartsWith(root,StringComparison.OrdinalIgnoreCase)||!names.Add(dest))return 6;
      if(name.EndsWith("\\"))continue;
      Directory.CreateDirectory(Path.GetDirectoryName(dest));
      using(var src=entry.Open())
      using(var dst=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
       int n;
       while((n=src.Read(buffer,0,buffer.Length))>0){
        total+=n;
        if(total>1800000000L)return 7;
        dst.Write(buffer,0,n);
       }
       if(dst.Length!=entry.Length)return 8;
      }
     }
    }
   }
   foreach(string item in new[]{"Noctra.exe","runtime\\node.exe","runtime\\Picker.exe","runtime\\ffmpeg.exe","runtime\\ffprobe.exe","runtime\\Unpack.exe","package.json","server.mjs","index.html","playback.mjs","contributions.mjs","uploads.mjs","background.mjs","english.json","update-key.pem"})
    if(!File.Exists(Path.Combine(root,item)))return 9;
   if(FileVersionInfo.GetVersionInfo(Path.Combine(root,"Noctra.exe")).ProductVersion!=args[3])return 10;
   return 0;
  }catch{return 11;}
 }
}
