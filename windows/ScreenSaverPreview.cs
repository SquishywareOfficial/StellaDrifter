using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class ScreenSaverPreview : Form
{
    private const int ChildWindow = 0x40000000;
    private const int PopupWindow = unchecked((int)0x80000000);
    private readonly IntPtr host;
    private readonly Timer resizeTimer;
    private readonly string profile;
    private Image thumbnail;
    private DateTime desktopWriteTime, saverWriteTime;

    private ScreenSaverPreview(IntPtr host)
    {
        this.host = host;
        profile = FindProfile();
        TopLevel = false;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        BackColor = Color.Black;
        DoubleBuffered = true;
        StartPosition = FormStartPosition.Manual;
        ResizeToHost();
        RefreshThumbnail();
        resizeTimer = new Timer { Interval = 500 };
        resizeTimer.Tick += delegate {
            if (!IsWindow(host) || !IsHandleCreated) { Application.ExitThread(); return; }
            ResizeToHost();
            RefreshThumbnail();
        };
        resizeTimer.Start();
    }

    internal static void Show(IntPtr host)
    {
        if (host == IntPtr.Zero || !IsWindow(host)) return;
        using (var preview = new ScreenSaverPreview(host)) Application.Run(preview);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams parameters = base.CreateParams;
            parameters.Parent = host;
            parameters.Style = (parameters.Style & ~PopupWindow) | ChildWindow;
            return parameters;
        }
    }

    private void ResizeToHost()
    {
        Rect bounds;
        if (GetClientRect(host, out bounds)) Bounds = new Rectangle(0, 0, bounds.Right, bounds.Bottom);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (thumbnail == null)
        {
            TextRenderer.DrawText(e.Graphics, "Stella Drifter", Font, ClientRectangle, Color.White,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            return;
        }
        float scale = Math.Max((float)ClientSize.Width / thumbnail.Width, (float)ClientSize.Height / thumbnail.Height);
        float width = thumbnail.Width * scale;
        float height = thumbnail.Height * scale;
        e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
        e.Graphics.DrawImage(thumbnail, (ClientSize.Width - width) / 2, (ClientSize.Height - height) / 2, width, height);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (resizeTimer != null) resizeTimer.Dispose();
            if (thumbnail != null) thumbnail.Dispose();
        }
        base.Dispose(disposing);
    }

    private void RefreshThumbnail()
    {
        string desktop = Path.Combine(profile, "desktop-settings.json");
        string saver = Path.Combine(profile, "screensaver-settings.json");
        DateTime desktopTime = File.GetLastWriteTimeUtc(desktop);
        DateTime saverTime = File.GetLastWriteTimeUtc(saver);
        if (desktopTime == desktopWriteTime && saverTime == saverWriteTime) return;
        desktopWriteTime = desktopTime;
        saverWriteTime = saverTime;
        if (thumbnail != null) thumbnail.Dispose();
        thumbnail = ReadThumbnail(desktop, saver);
        Invalidate();
    }

    private static string FindProfile()
    {
        string data = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        if (String.IsNullOrEmpty(data)) data = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string profile = Path.Combine(data, "Stella Drifter");
        string legacy = Path.Combine(data, "Orion Viewer");
        if (!File.Exists(Path.Combine(profile, "desktop-settings.json")) &&
            (File.Exists(Path.Combine(legacy, "desktop-settings.json")) || Directory.Exists(Path.Combine(legacy, "library"))))
            return legacy;
        return profile;
    }

    private static Image ReadThumbnail(string desktopPath, string saverPath)
    {
        try
        {
            var desktop = ReadSettings(desktopPath);
            var saver = ReadSettings(saverPath);
            string library = GetString(desktop, "library");
            string path = GetString(saver, "preview");
            if (String.IsNullOrEmpty(library) || GetString(saver, "library") != library || String.IsNullOrEmpty(path)) return null;

            string prefix = Path.GetFullPath(library).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!Path.GetFullPath(path).StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return null;
            var file = new FileInfo(path);
            if (!file.Exists || file.Length > 2 * 1024 * 1024) return null;
            using (var stream = new MemoryStream(File.ReadAllBytes(path)))
            using (Image image = Image.FromStream(stream)) return new Bitmap(image);
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    private static Dictionary<string, object> ReadSettings(string path)
    {
        var file = new FileInfo(path);
        if (!file.Exists || file.Length > 65536) return null;
        return new JavaScriptSerializer().DeserializeObject(File.ReadAllText(path)) as Dictionary<string, object>;
    }

    private static string GetString(Dictionary<string, object> values, string key)
    {
        object value;
        return values != null && values.TryGetValue(key, out value) ? value as string : null;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool GetClientRect(IntPtr window, out Rect bounds);
}
