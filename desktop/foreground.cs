using System;
using System.Runtime.InteropServices;
using System.Diagnostics;
class Foreground {
 [StructLayout(LayoutKind.Sequential)] struct Rect {public int l,t,r,b;}
 [StructLayout(LayoutKind.Sequential)] struct Info { public int size;public Rect screen,work;public uint flags; }
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w,out int pid);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w,out Rect r);
 [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr w,int f);
 [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m,ref Info i);
 [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr w);
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
 static void Main(){
  try{
   SetProcessDPIAware();
   var w=GetForegroundWindow(); int pid,state; Rect r; var i=new Info();i.size=Marshal.SizeOf(i);
   GetWindowThreadProcessId(w,out pid);
   if(!GetMonitorInfo(MonitorFromWindow(w,2),ref i)||!GetWindowRect(w,out r))return;
   var m=i.screen;
   if(r.l>m.l||r.t>m.t||r.r<m.r||r.b<m.b)return;
   SHQueryUserNotificationState(out state);
   if(IsZoomed(w)&&state!=3)return;
   string name=Process.GetProcessById(pid).ProcessName;
   Console.WriteLine(pid+"|"+state+"|"+name);
  }catch{}
 }
}