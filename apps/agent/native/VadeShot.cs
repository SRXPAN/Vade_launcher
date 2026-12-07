// VadeShot: one JPEG screenshot of the interactive desktop for VadeAgent "Quick diagnostics".
//
//   VadeShot.exe <out.jpg> <meta.json>
//
// VadeAgent runs as SYSTEM in session 0 and cannot see the player's screen, so it starts this helper inside the
// player's session (one-shot scheduled task for the Users group). The helper writes the JPEG (<= 1280 px wide,
// quality 60) and then a small JSON file: {"ok":true,"width":W,"height":H} or {"error":"<code>","detail":"..."}.
// Error codes: locked | secure-desktop | no-screen | no-jpeg | exception. The agent maps them to messages.
//
// Built at agent build time with the C# compiler that ships with .NET Framework 4 (csc.exe, C# 5: no string
// interpolation, no "?." operators) and embedded into VadeAgent.exe as a single executable application asset.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("VadeShot")]
[assembly: AssemblyDescription("Vade Launcher: diagnostics screenshot of the active user session")]
[assembly: AssemblyProduct("Vade Launcher")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

static class VadeShot
{
    const int MaxWidth = 1280;
    const long JpegQuality = 60L;
    const uint DESKTOP_READOBJECTS = 0x0001;
    const uint DESKTOP_SWITCHDESKTOP = 0x0100;
    const int UOI_NAME = 2;

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);

    [DllImport("user32.dll")]
    static extern bool CloseDesktop(IntPtr desktop);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder info, int length, out int needed);

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length < 2) return 2;
        string jpgPath = args[0];
        string metaPath = args[1];
        try
        {
            SetProcessDPIAware();
            string desktopName;
            string desktopError = InputDesktopError(out desktopName);
            if (desktopError != null)
            {
                WriteMeta(metaPath, "{\"error\":\"" + desktopError + "\",\"detail\":\"" + Json(desktopName) + "\"}");
                return 0;
            }

            Rectangle bounds = Screen.PrimaryScreen.Bounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
            {
                WriteMeta(metaPath, "{\"error\":\"no-screen\"}");
                return 0;
            }

            int width = bounds.Width;
            int height = bounds.Height;
            if (width > MaxWidth)
            {
                height = Math.Max(1, (int)Math.Round(bounds.Height * (MaxWidth / (double)bounds.Width)));
                width = MaxWidth;
            }

            ImageCodecInfo jpeg = null;
            foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders())
            {
                if (codec.MimeType == "image/jpeg")
                {
                    jpeg = codec;
                    break;
                }
            }
            if (jpeg == null)
            {
                WriteMeta(metaPath, "{\"error\":\"no-jpeg\"}");
                return 0;
            }

            using (Bitmap full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb))
            {
                using (Graphics g = Graphics.FromImage(full))
                {
                    g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
                }
                Bitmap output = full;
                try
                {
                    if (width != bounds.Width)
                    {
                        output = new Bitmap(width, height, PixelFormat.Format24bppRgb);
                        using (Graphics g2 = Graphics.FromImage(output))
                        {
                            g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g2.DrawImage(full, 0, 0, width, height);
                        }
                    }
                    using (EncoderParameters encParams = new EncoderParameters(1))
                    {
                        encParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, JpegQuality);
                        output.Save(jpgPath, jpeg, encParams);
                    }
                }
                finally
                {
                    if (!ReferenceEquals(output, full)) output.Dispose();
                }
            }

            WriteMeta(metaPath, "{\"ok\":true,\"width\":" + width + ",\"height\":" + height + "}");
            return 0;
        }
        catch (Exception e)
        {
            try
            {
                WriteMeta(metaPath, "{\"error\":\"exception\",\"detail\":\"" + Json(e.Message) + "\"}");
            }
            catch
            {
            }
            return 1;
        }
    }

    /** null when the normal user desktop ("Default") receives input; otherwise "locked" or "secure-desktop". */
    static string InputDesktopError(out string name)
    {
        name = "";
        IntPtr desktop = OpenInputDesktop(0, false, DESKTOP_READOBJECTS | DESKTOP_SWITCHDESKTOP);
        if (desktop == IntPtr.Zero) return "locked";
        try
        {
            StringBuilder sb = new StringBuilder(256);
            int needed;
            GetUserObjectInformation(desktop, UOI_NAME, sb, sb.Capacity * 2, out needed);
            name = sb.ToString();
            return string.Equals(name, "Default", StringComparison.OrdinalIgnoreCase) ? null : "secure-desktop";
        }
        finally
        {
            CloseDesktop(desktop);
        }
    }

    /** The agent polls for the meta file, so it appears in one step (write to .tmp, then rename). */
    static void WriteMeta(string path, string json)
    {
        string tmp = path + ".tmp";
        File.WriteAllText(tmp, json, new UTF8Encoding(false));
        if (File.Exists(path)) File.Delete(path);
        File.Move(tmp, path);
    }

    static string Json(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        StringBuilder sb = new StringBuilder(s.Length + 8);
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < ' ') sb.Append(' ');
            else sb.Append(c);
        }
        return sb.ToString();
    }
}
