using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Stella Drifter")]
[assembly: AssemblyDescription("Stella Drifter screen saver")]
[assembly: AssemblyProduct("Stella Drifter")]
[assembly: AssemblyCompany("Squishyware")]

internal static class ScreenSaver
{
    private const uint CreateSuspended = 4;
    private const uint WaitObject = 0;
    private const uint WaitTimeout = 258;
    private const uint KillOnJobClose = 0x2000;
    private const int ExtendedLimitInformation = 9;
    private static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Player = Path.Combine(Folder, "Stella Drifter.exe");

    [STAThread]
    private static int Main(string[] args)
    {
        string option = args.Length == 0 ? "c" : args[0].TrimStart('/', '-').ToLowerInvariant();
        int colon = option.IndexOf(':');
        string value = colon >= 0 ? option.Substring(colon + 1) : (args.Length > 1 ? args[1] : null);
        if (colon >= 0) option = option.Substring(0, colon);

        try
        {
            switch (option)
            {
                case "s":
                    return Play();
                case "register":
                    return Register();
                case "c":
                    using (Process.Start(new ProcessStartInfo(Player, "--configure-screensaver")
                        { WorkingDirectory = Folder, UseShellExecute = false })) { }
                    break;
                case "p":
                    long handle;
                    if (Int64.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out handle))
                        ScreenSaverPreview.Show(new IntPtr(handle));
                    break;
            }
            return 0;
        }
        catch (Exception error)
        {
            if (option == "c") MessageBox.Show(error.Message, "Stella Drifter", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static int Register()
    {
        string saver = Assembly.GetExecutingAssembly().Location;
        string expected = LongFilePath(saver);
        if (expected == null) return 1;

        string rundll = Path.Combine(Environment.SystemDirectory, "rundll32.exe");
        // InstallScreenSaver reads the remainder of the command line as a literal path.
        using (Process settings = Process.Start(new ProcessStartInfo(rundll, "desk.cpl,InstallScreenSaver " + saver)
            { UseShellExecute = false }))
        {
            if (settings == null) return 1;
            var elapsed = Stopwatch.StartNew();
            do
            {
                string registered = Registry.GetValue(@"HKEY_CURRENT_USER\Control Panel\Desktop", "SCRNSAVE.EXE", null) as string;
                if (String.Equals(LongFilePath(registered), expected, StringComparison.OrdinalIgnoreCase)) return 0;
                if (settings.HasExited) break;
                Thread.Sleep(100);
            } while (elapsed.ElapsedMilliseconds < 8000);
        }
        return 1;
    }

    private static string LongFilePath(string path)
    {
        if (!File.Exists(path)) return null;
        var expanded = new StringBuilder(32768);
        uint length = GetLongPathName(path, expanded, (uint)expanded.Capacity);
        return length > 0 && length < expanded.Capacity ? expanded.ToString() : null;
    }

    private static int Play()
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        Check(job != IntPtr.Zero);
        var process = new ProcessInformation();
        try
        {
            var limits = new ExtendedLimits();
            limits.Basic.Flags = KillOnJobClose;
            Check(SetInformationJobObject(job, ExtendedLimitInformation, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits))));

            var startup = new StartupInfo();
            startup.Size = (uint)Marshal.SizeOf(typeof(StartupInfo));
            var command = new StringBuilder("\"" + Player + "\" --screensaver");
            Check(CreateProcess(Player, command, IntPtr.Zero, IntPtr.Zero, false, CreateSuspended,
                IntPtr.Zero, Folder, ref startup, out process));
            if (!AssignProcessToJobObject(job, process.Handle))
            {
                var error = new Win32Exception(Marshal.GetLastWin32Error());
                TerminateProcess(process.Handle, 1);
                throw error;
            }

            uint lastInput;
            bool inputKnown = ReadInputTime(out lastInput);
            Check(ResumeThread(process.Thread) != UInt32.MaxValue);
            for (;;)
            {
                uint result = WaitForSingleObject(process.Handle, 60);
                if (result == WaitObject) return 0;
                Check(result == WaitTimeout);

                uint currentInput;
                if (!ReadInputTime(out currentInput)) continue;
                if (inputKnown && currentInput != lastInput) return 0;
                lastInput = currentInput;
                inputKnown = true;
            }
        }
        finally
        {
            CloseHandle(job);
            if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
            if (process.Handle != IntPtr.Zero) CloseHandle(process.Handle);
        }
    }

    private static bool ReadInputTime(out uint time)
    {
        var input = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
        bool ok = GetLastInputInfo(ref input);
        time = input.Time;
        return ok;
    }

    private static void Check(bool ok)
    {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LastInput { public uint Size, Time; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public uint Size;
        public string Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XCount, YCount, FillAttribute, Flags;
        public ushort ShowWindow, ReservedSize;
        public IntPtr ReservedPointer, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Handle, Thread;
        public uint ProcessId, ThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimits Basic;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WrittenBytes, OtherBytes;
        public UIntPtr ProcessLimit, JobLimit, ProcessPeak, JobPeak;
    }

    [DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LastInput input);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern uint GetLongPathName(string path, StringBuilder expanded, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits limits, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttrs, IntPtr threadAttrs,
        bool inherit, uint flags, IntPtr environment, string cwd, ref StartupInfo startup, out ProcessInformation process);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")]
    private static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
}
