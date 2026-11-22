using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Management;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace SessionsDesk.Driver;

/// <summary>
/// Process d'un nom donné — <c>Get-Process -Name claude</c> (sessions vivantes) et, avec <c>commandLine</c>,
/// <c>Get-CimInstance Win32_Process -Filter "Name='claude.exe'"</c> (runs du lanceur, reconnus à leur ligne de commande).
/// Résultat : [{pid, started (ms Unix)}] et, avec commandLine, la ligne de commande (null si illisible) et le pid du parent.
///
/// La ligne de commande est lue PAR PROCESS (NtQueryInformationProcess), pas par WMI : une requête Win32_Process coûte
/// environ une seconde quel que soit son filtre (mesuré le 22/11/2026 : 0,9 à 1,2 s pour 49 process, autant pour un
/// seul pid), et le serveur l'attendait dans la boucle qui sert chaque action. La lecture directe prend quelques
/// dizaines de millisecondes. WMI reste le repli si Windows refuse cette classe d'information.
/// </summary>
static class Procs
{
    static readonly Regex SafeName = new(@"^[A-Za-z0-9._-]{1,64}$", RegexOptions.CultureInvariant);

    public static List<object?> List(string name, bool commandLine)
    {
        if (!SafeName.IsMatch(name)) throw new OpException("nom de process invalide");
        var r = new List<object?>();
        if (!commandLine)
        {
            foreach (var p in Process.GetProcessesByName(name))
            {
                using (p)
                {
                    long? started = null;
                    try { started = new DateTimeOffset(p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds(); } catch { }
                    r.Add(new Dictionary<string, object?> { ["pid"] = p.Id, ["started"] = started });
                }
            }
            return r;
        }
        try { return Native(name); } catch (NativeUnavailable) { /* repli WMI ci-dessous */ }
        using var q = new ManagementObjectSearcher($"SELECT ProcessId, ParentProcessId, CommandLine, CreationDate FROM Win32_Process WHERE Name='{name}.exe'");
        foreach (ManagementObject o in q.Get())
        {
            using (o)
            {
                long? started = null;
                try { started = new DateTimeOffset(ManagementDateTimeConverter.ToDateTime((string)o["CreationDate"]).ToUniversalTime()).ToUnixTimeMilliseconds(); } catch { }
                r.Add(new Dictionary<string, object?> { ["pid"] = Convert.ToInt32(o["ProcessId"]), ["started"] = started, ["commandLine"] = o["CommandLine"] as string, ["parent"] = Convert.ToInt32(o["ParentProcessId"]) });
            }
        }
        return r;
    }

    sealed class NativeUnavailable : Exception { }
    [StructLayout(LayoutKind.Sequential)] struct UNICODE_STRING { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
    [StructLayout(LayoutKind.Sequential)] struct BASIC_INFO { public IntPtr ExitStatus, Peb, Affinity, Priority, Pid, Parent; }
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, IntPtr buf, int len, out int ret);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, out BASIC_INFO buf, int len, out int ret);
    const uint QUERY_LIMITED = 0x1000;
    const int BasicInformation = 0, CommandLineInformation = 60;
    const int STATUS_INFO_LENGTH_MISMATCH = unchecked((int)0xC0000004), STATUS_INVALID_INFO_CLASS = unchecked((int)0xC0000003);

    /// Un process qui a disparu entre la liste et la lecture est omis (WMI ne l'aurait pas listé non plus) ; un process
    /// qu'on ne peut pas ouvrir, ou dont la lecture échoue, garde sa ligne : commandLine null, parent 0.
    static List<object?> Native(string name)
    {
        var r = new List<object?>();
        foreach (var p in Process.GetProcessesByName(name))
        {
            using (p)
            {
                long? started = null; string? cmd = null; int parent = 0;
                try { started = new DateTimeOffset(p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds(); } catch { }
                IntPtr h = OpenProcess(QUERY_LIMITED, false, p.Id);
                if (h == IntPtr.Zero) { if (Marshal.GetLastWin32Error() == 87) continue; }   // ERROR_INVALID_PARAMETER : plus de process à ce pid
                else
                {
                    try
                    {
                        if (NtQueryInformationProcess(h, BasicInformation, out BASIC_INFO b, Marshal.SizeOf<BASIC_INFO>(), out _) == 0) parent = (int)b.Parent;
                        int st = NtQueryInformationProcess(h, CommandLineInformation, IntPtr.Zero, 0, out int need);
                        if (st == STATUS_INVALID_INFO_CLASS) throw new NativeUnavailable();
                        if (st == STATUS_INFO_LENGTH_MISMATCH && need > 0)
                        {
                            IntPtr buf = Marshal.AllocHGlobal(need);
                            try
                            {
                                if (NtQueryInformationProcess(h, CommandLineInformation, buf, need, out _) == 0)
                                {
                                    var u = Marshal.PtrToStructure<UNICODE_STRING>(buf);
                                    if (u.Buffer != IntPtr.Zero) cmd = Marshal.PtrToStringUni(u.Buffer, u.Length / 2);
                                }
                            }
                            finally { Marshal.FreeHGlobal(buf); }
                        }
                    }
                    finally { CloseHandle(h); }
                }
                r.Add(new Dictionary<string, object?> { ["pid"] = p.Id, ["started"] = started, ["commandLine"] = cmd, ["parent"] = parent });
            }
        }
        return r;
    }
}
