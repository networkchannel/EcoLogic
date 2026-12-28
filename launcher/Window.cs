using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace AutoCompact;

// Jetons repris de sidecars/panel/ui/tokens.css (thème sombre unique).
static class EcoTheme
{
    static Color C(string hex) => ColorTranslator.FromHtml(hex);

    internal static readonly Color Bg = C("#161513");
    internal static readonly Color Surface = C("#1e1d1a");
    internal static readonly Color Surface2 = C("#272621");
    internal static readonly Color Surface3 = C("#33312b");
    internal static readonly Color SurfaceHover = C("#3e3c35");
    internal static readonly Color Border = C("#34322c");
    internal static readonly Color BorderStrong = C("#4b4841");
    // Piste de switch éteint et repères : contraste 3:1 sur Surface2
    internal static readonly Color Muted = C("#77736b");
    internal static readonly Color Text = C("#f0ede7");
    internal static readonly Color Text2 = C("#bdb8ad");
    internal static readonly Color Text3 = C("#9c978b");
    internal static readonly Color Accent = C("#ec9a69");
    internal static readonly Color AccentHover = C("#f2aa80");
    internal static readonly Color AccentInk = C("#1d1510");
    internal static readonly Color Ok = C("#86cc9f");
    internal static readonly Color Warn = C("#e8bd6a");
    internal static readonly Color Err = C("#ec8e8e");
    internal static readonly Color ErrSurface = C("#3b2d2a");
    internal static readonly Color ErrSurfaceHover = C("#4a3431");
    internal static readonly Color Thumb = C("#f0ede7");

    static readonly bool HasVarText = HasFont("Segoe UI Variable Text");
    static readonly bool HasVarDisplay = HasFont("Segoe UI Variable Display");

    static bool HasFont(string name)
    {
        try
        {
            using var f = new Font(name, 10f);
            return string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
    }

    internal static Font MakeFont(float size, FontStyle style = FontStyle.Regular, bool display = false)
    {
        var family = display
            ? (HasVarDisplay ? "Segoe UI Variable Display" : "Segoe UI")
            : (HasVarText ? "Segoe UI Variable Text" : "Segoe UI");
        return new Font(family, size, style, GraphicsUnit.Point);
    }

    internal static GraphicsPath RoundRect(RectangleF r, float radius)
    {
        var p = new GraphicsPath();
        var d = Math.Min(radius * 2f, Math.Min(r.Width, r.Height));
        if (d <= 0.1f) { p.AddRectangle(r); return p; }
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    internal static int ToBgr(Color c) => c.R | (c.G << 8) | (c.B << 16);
}

sealed class EcoCard : Panel
{
    internal int CornerRadius { get; set; } = 12;

    internal EcoCard()
    {
        DoubleBuffered = true;
        BackColor = EcoTheme.Bg;
        ResizeRedraw = true;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.Clear(Parent?.BackColor ?? EcoTheme.Bg);
        var rect = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
        using var path = EcoTheme.RoundRect(rect, CornerRadius);
        using var fill = new SolidBrush(EcoTheme.Surface);
        using var pen = new Pen(EcoTheme.Border, 1f);
        e.Graphics.FillPath(fill, path);
        e.Graphics.DrawPath(pen, path);
    }
}

sealed class EcoMeter : Control
{
    double _percent;
    int _threshold = 50;
    Color _fillColor = EcoTheme.Accent;

    internal double Percent
    {
        get => _percent;
        set { _percent = Math.Clamp(value, 0, 100); Invalidate(); }
    }

    internal int Threshold
    {
        get => _threshold;
        set { _threshold = Math.Clamp(value, 30, 95); Invalidate(); }
    }

    internal Color FillColor
    {
        get => _fillColor;
        set { _fillColor = value; Invalidate(); }
    }

    internal EcoMeter()
    {
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
        BackColor = EcoTheme.Surface;
        Height = 14;
        TabStop = false;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.Clear(Parent is EcoCard ? EcoTheme.Surface : BackColor);

        const float trackH = 6f;
        var trackY = (Height - trackH) / 2f;
        var trackRect = new RectangleF(0f, trackY, Width - 1f, trackH);

        using (var tp = EcoTheme.RoundRect(trackRect, 3f))
        using (var tb = new SolidBrush(EcoTheme.Surface2))
            e.Graphics.FillPath(tb, tp);

        var fw = (float)(trackRect.Width * _percent / 100.0);
        if (fw > 1f)
        {
            var fillRect = new RectangleF(0f, trackY, Math.Max(6f, Math.Min(fw, trackRect.Width)), trackH);
            using var fp = EcoTheme.RoundRect(fillRect, 3f);
            using var fb = new SolidBrush(_fillColor);
            e.Graphics.FillPath(fb, fp);
        }

        // Repère du seuil de déclenchement
        var markX = (float)(trackRect.Width * _threshold / 100.0);
        var markRect = new RectangleF(Math.Clamp(markX - 1f, 0f, trackRect.Width - 2f), trackY - 3f, 2f, trackH + 6f);
        using (var mp = EcoTheme.RoundRect(markRect, 1f))
        using (var mb = new SolidBrush(EcoTheme.Text2))
            e.Graphics.FillPath(mb, mp);
    }
}

sealed class EcoSwitch : Control
{
    bool _checked;
    bool _hover;

    internal event EventHandler? CheckedChanged;

    internal bool Checked
    {
        get => _checked;
        set
        {
            if (_checked == value) return;
            _checked = value;
            Invalidate();
        }
    }

    internal EcoSwitch()
    {
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.Selectable | ControlStyles.StandardClick, true);
        Size = new Size(38, 22);
        Cursor = Cursors.Hand;
        BackColor = EcoTheme.Bg;
        TabStop = true;
    }

    protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { _hover = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
    protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }

    protected override void OnClick(EventArgs e)
    {
        Toggle();
        base.OnClick(e);
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.KeyCode is Keys.Space or Keys.Enter)
        {
            Toggle();
            e.Handled = true;
        }
        base.OnKeyDown(e);
    }

    void Toggle()
    {
        _checked = !_checked;
        Invalidate();
        CheckedChanged?.Invoke(this, EventArgs.Empty);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.Clear(Parent is EcoCard ? EcoTheme.Surface : (Parent?.BackColor ?? EcoTheme.Bg));

        var trackRect = new RectangleF(1f, 2f, Width - 2f, Height - 4f);
        var bg = _checked ? EcoTheme.Accent : (_hover ? EcoTheme.Text3 : EcoTheme.Muted);
        using (var tp = EcoTheme.RoundRect(trackRect, trackRect.Height / 2f))
        using (var tb = new SolidBrush(bg))
            e.Graphics.FillPath(tb, tp);

        var d = trackRect.Height - 6f;
        var kx = _checked ? trackRect.Right - d - 3f : trackRect.X + 3f;
        using (var kb = new SolidBrush(_checked ? EcoTheme.AccentInk : EcoTheme.Thumb))
            e.Graphics.FillEllipse(kb, kx, trackRect.Y + 3f, d, d);

        if (Focused)
        {
            using var fp = EcoTheme.RoundRect(new RectangleF(0f, 0f, Width - 1f, Height - 1f), Height / 2f);
            using var pen = new Pen(EcoTheme.Text, 2f);
            e.Graphics.DrawPath(pen, fp);
        }
    }
}

enum EcoButtonKind { Primary, Secondary, Ghost, Danger, Tab }

sealed class EcoButton : Button
{
    bool _hover;
    bool _pressed;
    bool _active;
    EcoButtonKind _kind = EcoButtonKind.Secondary;

    internal EcoButtonKind Kind { get => _kind; set { _kind = value; Invalidate(); } }
    // Sélection : contour accent (chips, préréglages) ou soulignement (onglets)
    internal bool Active { get => _active; set { _active = value; Invalidate(); } }

    internal EcoButton()
    {
        DoubleBuffered = true;
        FlatStyle = FlatStyle.Flat;
        FlatAppearance.BorderSize = 0;
        Cursor = Cursors.Hand;
        Font = EcoTheme.MakeFont(9f, FontStyle.Bold);
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
    }

    protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { _hover = false; _pressed = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnMouseDown(MouseEventArgs e) { _pressed = true; Invalidate(); base.OnMouseDown(e); }
    protected override void OnMouseUp(MouseEventArgs e) { _pressed = false; Invalidate(); base.OnMouseUp(e); }
    protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
    protected override void OnLostFocus(EventArgs e) { _pressed = false; Invalidate(); base.OnLostFocus(e); }
    protected override void OnEnabledChanged(EventArgs e) { Cursor = Enabled ? Cursors.Hand : Cursors.Default; Invalidate(); base.OnEnabledChanged(e); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Parent is EcoCard ? EcoTheme.Surface : (Parent?.BackColor ?? EcoTheme.Bg));

        bool hot = _hover || _pressed;
        Color fill, fg;
        switch (_kind)
        {
            case EcoButtonKind.Tab:
                fill = Color.Transparent;
                fg = !Enabled ? EcoTheme.Text3 : (_active || hot ? EcoTheme.Text : EcoTheme.Text2);
                break;
            case EcoButtonKind.Primary:
                fill = !Enabled ? EcoTheme.Surface3 : (hot ? EcoTheme.AccentHover : EcoTheme.Accent);
                fg = !Enabled ? EcoTheme.Text3 : EcoTheme.AccentInk;
                break;
            case EcoButtonKind.Danger:
                fill = hot ? EcoTheme.ErrSurfaceHover : EcoTheme.ErrSurface;
                fg = EcoTheme.Err;
                break;
            case EcoButtonKind.Ghost:
                fill = hot ? EcoTheme.Surface3 : Color.Transparent;
                fg = !Enabled ? EcoTheme.Text3 : (hot ? EcoTheme.Text : EcoTheme.Text2);
                break;
            default:
                fill = !Enabled ? EcoTheme.Surface2 : (hot ? EcoTheme.SurfaceHover : EcoTheme.Surface3);
                fg = !Enabled ? EcoTheme.Text3 : EcoTheme.Text;
                break;
        }

        var rect = new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f);
        if (fill.A > 0)
        {
            using var path = EcoTheme.RoundRect(rect, 8f);
            using var brush = new SolidBrush(fill);
            g.FillPath(brush, path);
        }

        if (_active && _kind == EcoButtonKind.Secondary || _active && _kind == EcoButtonKind.Ghost)
        {
            using var path = EcoTheme.RoundRect(rect, 8f);
            using var pen = new Pen(EcoTheme.Accent, 1.5f);
            g.DrawPath(pen, path);
        }

        if (_kind == EcoButtonKind.Tab && _active)
        {
            using var brush = new SolidBrush(EcoTheme.Accent);
            g.FillRectangle(brush, 10, Height - 3, Math.Max(0, Width - 20), 2);
        }

        if (Focused)
        {
            using var path = EcoTheme.RoundRect(new RectangleF(1.5f, 1.5f, Width - 3f, Height - 3f), 7f);
            using var pen = new Pen(EcoTheme.Accent, 2f);
            g.DrawPath(pen, path);
        }

        TextRenderer.DrawText(
            g, Text, Font, ClientRectangle, fg,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix
        );
    }
}

sealed class EcoMenuColorTable : ProfessionalColorTable
{
    public override Color MenuBorder => EcoTheme.BorderStrong;
    public override Color MenuItemBorder => EcoTheme.Surface3;
    public override Color MenuItemSelected => EcoTheme.Surface3;
    public override Color MenuItemSelectedGradientBegin => EcoTheme.Surface3;
    public override Color MenuItemSelectedGradientEnd => EcoTheme.Surface3;
    public override Color MenuStripGradientBegin => EcoTheme.Surface;
    public override Color MenuStripGradientEnd => EcoTheme.Surface;
    public override Color ToolStripDropDownBackground => EcoTheme.Surface;
    public override Color ImageMarginGradientBegin => EcoTheme.Surface;
    public override Color ImageMarginGradientMiddle => EcoTheme.Surface;
    public override Color ImageMarginGradientEnd => EcoTheme.Surface;
    public override Color SeparatorDark => EcoTheme.Border;
    public override Color SeparatorLight => EcoTheme.Border;
}

sealed class EcoMenuRenderer : ToolStripProfessionalRenderer
{
    internal EcoMenuRenderer() : base(new EcoMenuColorTable()) { RoundedEdges = false; }
    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        e.TextColor = EcoTheme.Text;
        base.OnRenderItemText(e);
    }
    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
    {
        using var pen = new Pen(EcoTheme.Border, 1f);
        var y = e.Item.Height / 2;
        e.Graphics.DrawLine(pen, 10, y, e.Item.Width - 10, y);
    }
}

sealed class PanelWindow : Form
{
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    const int PadX = 28;
    const int PageW = 544;
    // Largeur utile des pages défilantes (place réservée à la barre de défilement)
    const int InnerW = 500;
    const int PageTop = 140;

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)]
    static extern int SetWindowTheme(IntPtr hwnd, string app, string? id);

    readonly NotifyIcon tray;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 6500 };
    readonly System.Windows.Forms.Timer watchDebounce = new() { Interval = 260 };
    readonly Watcher watch = new();
    readonly FileSystemWatcher? cfgWatcher;

    readonly Label state, statusLabel, activity;
    readonly EcoButton tabDashBtn, tabCfgBtn, tabInstBtn;
    readonly Panel pageDash, pageCfg, pageInst;

    // Tableau de bord
    readonly Label verdict, verdictSub, threadTitle, headline, note, dashModulesSummary, savedValue, savedSub, dashCosmicSub;
    readonly EcoMeter meter;
    readonly EcoButton btnReloadAgDash, btnResume, btnCompactNow, btnReloadDash2, btnGotoCfg, btnDashCosmic;
    readonly ContextMenuStrip cosmicDashMenu;
    readonly ToolStripMenuItem[] trayCosmicItems = new ToolStripMenuItem[6];
    readonly ToolStripMenuItem[] dashCosmicItems = new ToolStripMenuItem[6];
    ToolStripMenuItem? trayCosmicToggle, dashCosmicToggle;
    bool reloadNeeded;
    string[] reloadReasons = [];

    // Configuration
    readonly EcoSwitch swEnabled, swNotify, swPersist, swAutoVerify, swSmartCtx, swMemory, swReadGuard, swAutoReload, swCosmic;
    readonly Label lblThreshold, lblCosmicDesc;
    readonly EcoButton[] thresholdPresets = new EcoButton[4];
    readonly EcoButton[] styleButtons = new EcoButton[3];
    readonly EcoButton[] cosmicModeBtns = new EcoButton[6];
    readonly int[] presetValues = [40, 50, 65, 80];
    readonly string[] styleKeys = ["off", "concis", "caveman"];
    readonly string[] cosmicKeys = ["auto", "low", "medium", "high", "xhigh", "ultra"];
    string selectedCosmicMode = "auto";

    // Installation
    readonly Label envAgLabel, envNodeLabel, envPluginLabel, updateStatus, installStatus;
    readonly EcoButton btnInstallNode, btnInstallPlugin, btnUpdate;
    readonly EcoButton[] profileBtns = new EcoButton[3];
    readonly string[] profileKeys = ["essential", "minimal", "advanced"];
    readonly EcoSwitch startupSwitch;

    readonly string appVersion;
    string selectedProfile = "essential";
    string activeTab = "dash";
    bool notice = true;
    bool syncingUi;
    string last = "";
    string? updateExeUrl, updateShaUrl, updatePageUrl;
    bool busy, checkingUpdate, exit, quiet;
    Meter? current;
    ThreadInfo? currentThread;

    Label L(Control parent, string text, int x, int y, int width, int h, float size, Color color,
        bool bold = false, ContentAlignment align = ContentAlignment.MiddleLeft, bool display = false)
    {
        var label = new Label
        {
            Text = text,
            UseMnemonic = false,
            Bounds = new(x, y, width, h),
            Font = EcoTheme.MakeFont(size, bold ? FontStyle.Bold : FontStyle.Regular, display),
            ForeColor = color,
            TextAlign = align,
            BackColor = Color.Transparent
        };
        parent.Controls.Add(label);
        return label;
    }

    static Panel Rule(Control parent, int x, int y, int w)
    {
        var p = new Panel { Bounds = new(x, y, w, 1), BackColor = EcoTheme.Border };
        parent.Controls.Add(p);
        return p;
    }

    // Largeur d'un bouton = texte + marges, jamais coupé
    static int MeasureButton(EcoButton b, int minW) =>
        Math.Max(minW, TextRenderer.MeasureText(b.Text, b.Font, new Size(int.MaxValue, int.MaxValue),
            TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine).Width + 32);

    static EcoButton Btn(Control parent, string text, EcoButtonKind kind, int x, int y, int minW = 0, int h = 32)
    {
        var b = new EcoButton { Text = text, Kind = kind, Top = y, Height = h };
        b.Width = MeasureButton(b, minW);
        b.Left = x;
        parent.Controls.Add(b);
        return b;
    }

    // Change le texte ; rightEdge fixe le bord droit du bouton quand il est aligné à droite
    static void SetBtnText(EcoButton b, string text, int minW, int? rightEdge = null)
    {
        b.Text = text;
        b.Width = MeasureButton(b, minW);
        if (rightEdge is int r) b.Left = r - b.Width;
    }

    static string? ReadRepoSlug()
    {
        try
        {
            foreach (var dir in new[] { Path.GetDirectoryName(Application.ExecutablePath), Settings.PluginDir })
            {
                if (string.IsNullOrEmpty(dir)) continue;
                var manifest = Path.Combine(dir, "plugin.json");
                if (!File.Exists(manifest)) continue;
                using var doc = JsonDocument.Parse(File.ReadAllText(manifest));
                if (!doc.RootElement.TryGetProperty("repository", out var prop)) continue;
                var raw = prop.ValueKind == JsonValueKind.String
                    ? prop.GetString()
                    : (prop.ValueKind == JsonValueKind.Object && prop.TryGetProperty("url", out var up) ? up.GetString() : null);
                if (string.IsNullOrWhiteSpace(raw)) continue;
                var s = raw.Trim().TrimEnd('/');
                if (s.EndsWith(".git", StringComparison.OrdinalIgnoreCase)) s = s[..^4];
                if (s.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase))
                    s = s["https://github.com/".Length..];
                var parts = s.Split('/', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 2) return $"{parts[0]}/{parts[1]}";
            }
            return "networkchannel/EcoLogic";
        }
        catch { return "networkchannel/EcoLogic"; }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            var dark = 1;
            DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            var caption = EcoTheme.ToBgr(EcoTheme.Bg);
            DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            var text = EcoTheme.ToBgr(EcoTheme.Text);
            DwmSetWindowAttribute(Handle, 36, ref text, sizeof(int));
            var border = EcoTheme.ToBgr(EcoTheme.Border);
            DwmSetWindowAttribute(Handle, 34, ref border, sizeof(int));
        }
        catch { }
    }

    internal PanelWindow(bool hidden, string? initialTab = null)
    {
        quiet = hidden;
        appVersion = Installer.EmbeddedVersion();

        SuspendLayout();
        Font = EcoTheme.MakeFont(9.2f);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new(600, 660);
        MinimumSize = new Size(600, 560);
        Text = "EcoLogic — Configurateur";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.Sizable;
        MaximizeBox = false;
        BackColor = EcoTheme.Bg;
        ForeColor = EcoTheme.Text;
        StartPosition = FormStartPosition.CenterScreen;

        // En-tête
        L(this, "EcoLogic", PadX, 20, 120, 34, 18f, EcoTheme.Text, true, ContentAlignment.MiddleLeft, true);
        L(this, $"v{appVersion}", 138, 29, 80, 20, 8.8f, EcoTheme.Text3, true);
        state = L(this, "Connexion…", PadX, 56, 380, 20, 8.8f, EcoTheme.Text2);
        statusLabel = L(this, "● Actif", ClientSize.Width - PadX - 200, 26, 200, 24, 9.2f, EcoTheme.Ok, true, ContentAlignment.MiddleRight);
        statusLabel.Anchor = AnchorStyles.Top | AnchorStyles.Right;

        // Onglets : soulignement pour l'onglet actif
        var tabBar = new Panel { Bounds = new(PadX, 88, PageW, 36), BackColor = EcoTheme.Bg };
        Controls.Add(tabBar);
        tabDashBtn = Btn(tabBar, "Tableau de bord", EcoButtonKind.Tab, 0, 0, 0, 36);
        tabCfgBtn = Btn(tabBar, "Configuration", EcoButtonKind.Tab, tabDashBtn.Right + 4, 0, 0, 36);
        tabInstBtn = Btn(tabBar, "Installation", EcoButtonKind.Tab, tabCfgBtn.Right + 4, 0, 0, 36);
        tabDashBtn.Click += (_, _) => SwitchTab("dash");
        tabCfgBtn.Click += (_, _) => SwitchTab("cfg");
        tabInstBtn.Click += (_, _) => SwitchTab("install");
        Rule(this, PadX, 124, PageW);

        // Pages
        pageDash = new Panel { Bounds = new(PadX, PageTop, PageW, 440), BackColor = EcoTheme.Bg, Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right };
        pageCfg = new Panel { Bounds = new(PadX, PageTop, PageW, 440), BackColor = EcoTheme.Bg, AutoScroll = true, Visible = false, Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right };
        pageInst = new Panel { Bounds = new(PadX, PageTop, PageW, 440), BackColor = EcoTheme.Bg, AutoScroll = true, Visible = false, Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right };
        Controls.AddRange([pageDash, pageCfg, pageInst]);
        // Barres de défilement sombres (thème Explorer sombre, sans effet si indisponible)
        pageCfg.HandleCreated += (_, _) => { try { SetWindowTheme(pageCfg.Handle, "DarkMode_Explorer", null); } catch { } };
        pageInst.HandleCreated += (_, _) => { try { SetWindowTheme(pageInst.Handle, "DarkMode_Explorer", null); } catch { } };

        // Pied de page
        Rule(this, PadX, ClientSize.Height - 64, PageW).Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
        activity = L(this, "Prêt.", PadX, ClientSize.Height - 50, 420, 36, 8.8f, EcoTheme.Text3);
        activity.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
        var quitBtn = Btn(this, "Quitter", EcoButtonKind.Ghost, 0, ClientSize.Height - 50, 96, 32);
        quitBtn.Left = ClientSize.Width - PadX - quitBtn.Width;
        quitBtn.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
        quitBtn.Click += (_, _) => Quit();

        // ===== TABLEAU DE BORD =====
        // Phrase d'état : le point à régler et son action
        verdict = L(pageDash, "—", 0, 0, 380, 30, 15f, EcoTheme.Text, true, ContentAlignment.MiddleLeft, true);
        verdictSub = L(pageDash, "", 0, 34, PageW, 36, 9.4f, EcoTheme.Text2);
        btnReloadAgDash = new EcoButton { Text = "Recharger Antigravity", Kind = EcoButtonKind.Primary, Top = 0, Height = 32, Visible = false };
        btnReloadAgDash.Width = MeasureButton(btnReloadAgDash, 180);
        btnReloadAgDash.Left = PageW - btnReloadAgDash.Width;
        btnReloadAgDash.Click += async (_, _) => await RestartAntigravityUi();
        btnResume = new EcoButton { Text = "Reprendre", Kind = EcoButtonKind.Primary, Top = 0, Height = 32, Visible = false };
        btnResume.Width = MeasureButton(btnResume, 140);
        btnResume.Left = PageW - btnResume.Width;
        btnResume.Click += (_, _) => ResumeClick();
        pageDash.Controls.Add(btnReloadAgDash);
        pageDash.Controls.Add(btnResume);

        // Contexte de la conversation : carte unique, avec le repère de seuil
        var ctxCard = new EcoCard { Bounds = new(0, 84, PageW, 112) };
        pageDash.Controls.Add(ctxCard);
        L(ctxCard, "Conversation en cours", 18, 14, 300, 18, 9f, EcoTheme.Text3);
        threadTitle = L(ctxCard, "En attente d’une discussion…", 18, 34, 380, 26, 10.5f, EcoTheme.Text, true);
        headline = L(ctxCard, "—", PageW - 18 - 130, 22, 130, 40, 22f, EcoTheme.Text, true, ContentAlignment.MiddleRight, true);
        meter = new EcoMeter { Bounds = new(18, 66, PageW - 36, 14) };
        ctxCard.Controls.Add(meter);
        note = L(ctxCard, "Ouvre une conversation dans Antigravity pour suivre le contexte.", 18, 86, PageW - 36, 20, 8.8f, EcoTheme.Text2);

        // Jetons économisés et modules actifs
        L(pageDash, "Jetons économisés", 0, 214, 250, 18, 9f, EcoTheme.Text3);
        savedValue = L(pageDash, "0", 0, 232, 250, 36, 20f, EcoTheme.Text, true, ContentAlignment.MiddleLeft, true);
        savedSub = L(pageDash, "Aucune compression enregistrée.", 0, 268, 250, 20, 8.6f, EcoTheme.Text3);
        L(pageDash, "Modules actifs", 280, 214, 264, 18, 9f, EcoTheme.Text3);
        dashModulesSummary = L(pageDash, "Chargement…", 280, 234, 264, 76, 9f, EcoTheme.Text2);
        Rule(pageDash, 0, 316, PageW);

        // Accès à Cosmic
        var cosmicIcon = new PictureBox { Bounds = new(0, 332, 28, 28), BackColor = Color.Transparent };
        cosmicIcon.Paint += (_, e) => DrawCosmicIcon(e.Graphics, cosmicIcon.ClientRectangle);
        pageDash.Controls.Add(cosmicIcon);
        L(pageDash, "Cosmic Optimizer", 40, 328, 260, 20, 9.8f, EcoTheme.Text, true);
        dashCosmicSub = L(pageDash, "Auto · Hydrogen → Carbon", 40, 348, 330, 20, 8.8f, EcoTheme.Text2);

        cosmicDashMenu = new ContextMenuStrip
        {
            Renderer = new EcoMenuRenderer(),
            ShowImageMargin = true,
            BackColor = EcoTheme.Surface,
            ForeColor = EcoTheme.Text,
            Font = EcoTheme.MakeFont(9.1f)
        };
        string[] cMenuLabels = ["✦ Auto (Recommandé)", "Low — Éclair (Hydrogen Low)", "Medium — Équilibré (Helium Med)", "High — Précision (Neon High)", "XHigh — Approfondi (Neon XHigh)", "Ultra — Cosmic Ultra (Carbon)"];
        for (int i = 0; i < 6; i++)
        {
            var ck = cosmicKeys[i];
            var di = new ToolStripMenuItem(cMenuLabels[i], null, (_, _) => SetCosmicMode(ck));
            dashCosmicItems[i] = di;
            cosmicDashMenu.Items.Add(di);
        }
        cosmicDashMenu.Items.Add(new ToolStripSeparator());
        dashCosmicToggle = new ToolStripMenuItem("Mettre Cosmic en pause", null, (_, _) => ToggleCosmicEnabled());
        cosmicDashMenu.Items.Add(dashCosmicToggle);

        btnDashCosmic = new EcoButton { Text = "Auto ▾", Kind = EcoButtonKind.Secondary, Top = 330, Height = 32 };
        SetBtnText(btnDashCosmic, "Auto ▾", 140, PageW);
        btnDashCosmic.Click += (_, _) => cosmicDashMenu.Show(btnDashCosmic, new Point(0, btnDashCosmic.Height + 2));
        pageDash.Controls.Add(btnDashCosmic);
        Rule(pageDash, 0, 384, PageW);

        // Actions
        btnCompactNow = Btn(pageDash, "Compresser maintenant", EcoButtonKind.Primary, 0, 398, 190, 36);
        btnCompactNow.Click += async (_, _) =>
        {
            if (current == null || !current.Valid) { activity.Text = "Aucune discussion active à compresser."; return; }
            var ok = await watch.Send(current, true);
            activity.Text = ok ? "Compression envoyée." : "Compression non disponible (fil occupé ou verrouillé).";
        };
        btnReloadDash2 = Btn(pageDash, "Recharger Antigravity", EcoButtonKind.Secondary, btnCompactNow.Right + 8, 398, 0, 36);
        btnReloadDash2.Click += async (_, _) => await RestartAntigravityUi();
        btnGotoCfg = Btn(pageDash, "Réglages", EcoButtonKind.Ghost, btnReloadDash2.Right + 8, 398, 0, 36);
        btnGotoCfg.Click += (_, _) => SwitchTab("cfg");
        pageDash.Controls.AddRange([btnCompactNow, btnReloadDash2, btnGotoCfg]);

        // ===== CONFIGURATION (défilante) =====
        L(pageCfg, "Compression", 0, 0, 300, 22, 10f, EcoTheme.Text, true);
        L(pageCfg, "Compression automatique", 0, 30, 380, 20, 9.5f, EcoTheme.Text, true);
        L(pageCfg, "AutoCompact surveille la conversation en cours.", 0, 50, 420, 18, 8.8f, EcoTheme.Text3);
        swEnabled = new EcoSwitch { Location = new(InnerW - 38, 30) };
        swEnabled.CheckedChanged += (_, _) => SaveCoreSettings();
        pageCfg.Controls.Add(swEnabled);

        L(pageCfg, "Seuil de déclenchement", 0, 84, 380, 20, 9.5f, EcoTheme.Text, true);
        L(pageCfg, "Entre 30 et 95 %, par pas de 5.", 0, 104, 380, 18, 8.8f, EcoTheme.Text3);
        var btnMinus = Btn(pageCfg, "−", EcoButtonKind.Secondary, InnerW - 128, 80, 32, 30);
        lblThreshold = L(pageCfg, "50 %", InnerW - 92, 80, 56, 30, 10f, EcoTheme.Accent, true, ContentAlignment.MiddleCenter);
        var btnPlus = Btn(pageCfg, "+", EcoButtonKind.Secondary, InnerW - 32, 80, 32, 30);
        btnMinus.Click += (_, _) => StepThreshold(-5);
        btnPlus.Click += (_, _) => StepThreshold(+5);
        L(pageCfg, "Préréglages", 0, 128, 90, 20, 8.8f, EcoTheme.Text3);
        for (int i = 0; i < 4; i++)
        {
            var val = presetValues[i];
            var b = Btn(pageCfg, $"{val} %", EcoButtonKind.Secondary, 96 + i * 70, 124, 64, 28);
            b.Click += (_, _) => SetThreshold(val);
            thresholdPresets[i] = b;
        }

        L(pageCfg, "Bannière discrète après compression", 0, 168, 420, 20, 9.5f, EcoTheme.Text, true);
        L(pageCfg, "Notification discrète à la fin d’une compression.", 0, 188, 420, 18, 8.8f, EcoTheme.Text3);
        swNotify = new EcoSwitch { Location = new(InnerW - 38, 172) };
        swNotify.CheckedChanged += (_, _) => SaveCoreSettings();
        pageCfg.Controls.Add(swNotify);
        Rule(pageCfg, 0, 222, InnerW);

        L(pageCfg, "Modules à chaud", 0, 236, 380, 22, 10f, EcoTheme.Text, true);
        L(pageCfg, "Effet immédiat, sans redémarrer Antigravity.", 0, 258, 480, 18, 8.8f, EcoTheme.Text3);
        swPersist = AddModuleRow(pageCfg, "Persistent Mode", "Anti-blocage et anti-boucle", 0, 286);
        swAutoVerify = AddModuleRow(pageCfg, "Auto-Verify", "Contrôle syntaxique après édition", 250, 286);
        swSmartCtx = AddModuleRow(pageCfg, "Smart Context", "Mini-brief projet (~400 jetons)", 0, 338);
        swMemory = AddModuleRow(pageCfg, "Project Memory", "Mémoire locale sans secrets", 250, 338);
        swReadGuard = AddModuleRow(pageCfg, "Eco Read Guard", "Bloque binaires et gros fichiers", 0, 390);
        Rule(pageCfg, 0, 440, InnerW);

        L(pageCfg, "Style de réponse", 0, 454, 380, 22, 10f, EcoTheme.Text, true);
        string[] sLabels = ["Normal", "Concis", "Ultra-court"];
        for (int i = 0; i < 3; i++)
        {
            var key = styleKeys[i];
            var sb = Btn(pageCfg, sLabels[i], EcoButtonKind.Secondary, i * 108, 480, 100, 32);
            sb.Click += (_, _) => SetOutputStyle(key);
            styleButtons[i] = sb;
        }
        L(pageCfg, "Rechargement automatique", 0, 528, 420, 20, 9.5f, EcoTheme.Text, true);
        L(pageCfg, "Recharge Antigravity au repos pour appliquer les modules (MCP).", 0, 548, 460, 18, 8.8f, EcoTheme.Text3);
        swAutoReload = new EcoSwitch { Location = new(InnerW - 38, 532) };
        swAutoReload.CheckedChanged += (_, _) => SaveAddonsUi();
        pageCfg.Controls.Add(swAutoReload);
        Rule(pageCfg, 0, 580, InnerW);

        var cosmicCfgIcon = new PictureBox { Bounds = new(0, 596, 28, 28), BackColor = Color.Transparent };
        cosmicCfgIcon.Paint += (_, e) => DrawCosmicIcon(e.Graphics, cosmicCfgIcon.ClientRectangle);
        pageCfg.Controls.Add(cosmicCfgIcon);
        L(pageCfg, "Cosmic Optimizer", 40, 592, 300, 22, 10f, EcoTheme.Text, true);
        lblCosmicDesc = L(pageCfg, "Auto · Hydrogen → Carbon", 40, 614, 440, 18, 8.8f, EcoTheme.Text2);
        swCosmic = new EcoSwitch { Location = new(InnerW - 38, 598) };
        swCosmic.CheckedChanged += (_, _) => SaveAddonsUi();
        pageCfg.Controls.Add(swCosmic);
        string[] cLabels = ["Auto", "Low", "Med", "High", "XHigh", "Ultra"];
        for (int i = 0; i < 6; i++)
        {
            var ck = cosmicKeys[i];
            var cb = Btn(pageCfg, cLabels[i], EcoButtonKind.Secondary, i * 84, 644, 78, 32);
            cb.Click += (_, _) => SetCosmicMode(ck);
            cosmicModeBtns[i] = cb;
        }

        // ===== INSTALLATION (défilante) =====
        L(pageInst, "Environnement détecté", 0, 0, 380, 22, 10f, EcoTheme.Text, true);
        envAgLabel = L(pageInst, "Antigravity : …", 0, 30, InnerW, 20, 9f, EcoTheme.Text2);
        envNodeLabel = L(pageInst, "Node.js : …", 0, 54, 380, 20, 9f, EcoTheme.Text2);
        btnInstallNode = Btn(pageInst, "Installer Node", EcoButtonKind.Secondary, 0, 50, 150, 30);
        btnInstallNode.Left = InnerW - btnInstallNode.Width;
        btnInstallNode.Visible = false;
        btnInstallNode.Click += async (_, _) => await InstallNodeClick();
        envPluginLabel = L(pageInst, "Plugin EcoLogic : …", 0, 78, InnerW, 20, 9f, EcoTheme.Text2);
        Rule(pageInst, 0, 110, InnerW);

        L(pageInst, "Installer ou réparer EcoLogic", 0, 124, 380, 22, 10f, EcoTheme.Text, true);
        string[] pLabels = ["Essentiel", "Minimal", "Avancé"];
        for (int i = 0; i < 3; i++)
        {
            var pKey = profileKeys[i];
            var pb = Btn(pageInst, pLabels[i], EcoButtonKind.Secondary, i * 100, 152, 92, 32);
            pb.Click += (_, _) => { selectedProfile = pKey; RefreshProfileButtons(); };
            profileBtns[i] = pb;
        }
        btnInstallPlugin = Btn(pageInst, "Installer en 1 clic", EcoButtonKind.Primary, 0, 152, 200, 32);
        btnInstallPlugin.Left = InnerW - btnInstallPlugin.Width;
        btnInstallPlugin.Click += (_, _) => RunInstallClick();
        installStatus = L(pageInst, "Les fichiers locaux (mcp_config, rules, agents) sont préservés.", 0, 194, InnerW, 36, 8.8f, EcoTheme.Text3);
        Rule(pageInst, 0, 240, InnerW);

        L(pageInst, "Démarrage", 0, 254, 380, 22, 10f, EcoTheme.Text, true);
        L(pageInst, "Lancer avec Windows", 0, 284, 420, 20, 9.5f, EcoTheme.Text, true);
        L(pageInst, "Démarre discrètement dans la barre des tâches.", 0, 304, 440, 18, 8.8f, EcoTheme.Text3);
        startupSwitch = new EcoSwitch { Location = new(InnerW - 38, 288), Checked = Installer.IsStartupEnabled() };
        startupSwitch.CheckedChanged += (_, _) => OnStartupChanged();
        pageInst.Controls.Add(startupSwitch);
        Rule(pageInst, 0, 340, InnerW);

        L(pageInst, "Mises à jour et désinstallation", 0, 354, 380, 22, 10f, EcoTheme.Text, true);
        updateStatus = L(pageInst, $"EcoLogic v{appVersion}", 0, 382, InnerW, 22, 9f, EcoTheme.Text2);
        var btnOpenDir = Btn(pageInst, "Ouvrir le dossier", EcoButtonKind.Ghost, 0, 414, 150, 32);
        btnOpenDir.Click += (_, _) => OpenPluginDir();
        btnUpdate = Btn(pageInst, "Vérifier", EcoButtonKind.Secondary, btnOpenDir.Right + 8, 414, 150, 32);
        btnUpdate.Click += async (_, _) => await OnUpdateClick();
        var btnUninstall = Btn(pageInst, "Désinstaller", EcoButtonKind.Danger, 0, 414, 150, 32);
        btnUninstall.Left = InnerW - btnUninstall.Width;
        btnUninstall.Click += (_, _) => UninstallClick();
        pageInst.Controls.AddRange([btnUpdate, btnOpenDir, btnUninstall]);

        // Menu de la zone de notification
        var menu = new ContextMenuStrip
        {
            Renderer = new EcoMenuRenderer(),
            ShowImageMargin = false,
            BackColor = EcoTheme.Surface,
            ForeColor = EcoTheme.Text,
            Font = EcoTheme.MakeFont(9.2f)
        };
        menu.Items.Add("Ouvrir le configurateur", null, (_, _) => Restore());
        var trayCosmicMenu = new ToolStripMenuItem("Cosmic Optimizer")
        {
            ForeColor = EcoTheme.Text,
            BackColor = EcoTheme.Surface
        };
        for (int i = 0; i < 6; i++)
        {
            var ck = cosmicKeys[i];
            var ti = new ToolStripMenuItem(cMenuLabels[i], null, (_, _) => SetCosmicMode(ck));
            trayCosmicItems[i] = ti;
            trayCosmicMenu.DropDownItems.Add(ti);
        }
        trayCosmicMenu.DropDownItems.Add(new ToolStripSeparator());
        trayCosmicToggle = new ToolStripMenuItem("Mettre Cosmic en pause", null, (_, _) => ToggleCosmicEnabled());
        trayCosmicMenu.DropDownItems.Add(trayCosmicToggle);
        menu.Items.Add(trayCosmicMenu);
        menu.Items.Add("Compresser maintenant", null, async (_, _) =>
        {
            if (current != null && current.Valid) await watch.Send(current, true);
            else Restore();
        });
        menu.Items.Add("Recharger Antigravity", null, async (_, _) => await RestartAntigravityUi());
        menu.Items.Add("Vérifier les mises à jour", null, async (_, _) => { Restore(); SwitchTab("install"); await CheckUpdates(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quitter", null, (_, _) => Quit());
        tray = new() { Icon = Icon, Text = "EcoLogic", Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => Restore();

        // FileSystemWatcher pour synchro instantanée avec le sidecar Antigravity
        try
        {
            Directory.CreateDirectory(Program.Folder);
            cfgWatcher = new FileSystemWatcher(Program.Folder, "*.json")
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName
            };
            cfgWatcher.Changed += (_, _) => { if (IsHandleCreated) BeginInvoke(() => { watchDebounce.Stop(); watchDebounce.Start(); }); };
            cfgWatcher.Created += (_, _) => { if (IsHandleCreated) BeginInvoke(() => { watchDebounce.Stop(); watchDebounce.Start(); }); };
            cfgWatcher.Deleted += (_, _) => { if (IsHandleCreated) BeginInvoke(() => { watchDebounce.Stop(); watchDebounce.Start(); }); };
            cfgWatcher.EnableRaisingEvents = true;
            watchDebounce.Tick += (_, _) => { watchDebounce.Stop(); Reload(); };
        }
        catch { }

        RefreshProfileButtons();
        watch.Sync = Reload;
        Reload();
        RefreshEnvironment();
        watch.Connection = s => state.Text = s;
        watch.Display = Display;
        watch.Report = Report;
        timer.Tick += async (_, _) => await RefreshData();
        if (!string.IsNullOrEmpty(initialTab)) SwitchTab(initialTab);
        else SwitchTab("dash");

        ResumeLayout(true);
        Shown += async (_, _) =>
        {
            if (quiet) Hide();
            timer.Start();
            await RefreshData();
        };
        if (hidden) { ShowInTaskbar = false; Opacity = 0; }
    }

    EcoSwitch AddModuleRow(Control parent, string title, string sub, int x, int y)
    {
        L(parent, title, x, y, 196, 20, 9.2f, EcoTheme.Text, true);
        L(parent, sub, x, y + 20, 196, 18, 8.4f, EcoTheme.Text3);
        var sw = new EcoSwitch { Location = new(x + 206, y + 6) };
        sw.CheckedChanged += (_, _) => SaveAddonsUi();
        parent.Controls.Add(sw);
        return sw;
    }

    void SwitchTab(string tab)
    {
        activeTab = tab;
        pageDash.Visible = tab == "dash";
        pageCfg.Visible = tab == "cfg";
        pageInst.Visible = tab == "install";
        tabDashBtn.Active = tab == "dash";
        tabCfgBtn.Active = tab == "cfg";
        tabInstBtn.Active = tab == "install";
        if (tab == "install") RefreshEnvironment();
    }

    void RefreshProfileButtons()
    {
        for (int i = 0; i < 3; i++)
            profileBtns[i].Active = profileKeys[i] == selectedProfile;
    }

    void RefreshEnvironment()
    {
        var env = Installer.DetectEnvironment();
        envAgLabel.Text = env.AntigravityFound ? "Antigravity : détecté" : "Antigravity : non trouvé (installe-le d'abord)";
        envAgLabel.ForeColor = env.AntigravityFound ? EcoTheme.Ok : EcoTheme.Warn;
        envNodeLabel.Text = env.NodeFound ? $"Node.js : {env.NodeVersion}" : "Node.js : manquant (requis pour le panneau)";
        envNodeLabel.ForeColor = env.NodeFound ? EcoTheme.Ok : EcoTheme.Warn;
        btnInstallNode.Visible = !env.NodeFound;
        envPluginLabel.Text = env.PluginInstalled
            ? $"Plugin : installé (v{env.InstalledVersion}){(env.InstalledVersion != env.EmbeddedVersion ? $" → mise à jour v{env.EmbeddedVersion} prête" : "")}"
            : "Plugin : pas encore installé dans Antigravity";
        envPluginLabel.ForeColor = env.PluginInstalled ? EcoTheme.Ok : EcoTheme.Text2;
        SetBtnText(btnInstallPlugin, env.PluginInstalled ? "Mettre à jour / Réparer" : "Installer en 1 clic", 200, InnerW);
    }

    void ResumeClick()
    {
        swEnabled.Checked = true;
        SaveCoreSettings();
    }

    void StepThreshold(int delta)
    {
        var cur = watch.Threshold;
        SetThreshold(Math.Clamp(cur + delta, 30, 95));
    }

    void SetThreshold(int val)
    {
        watch.Threshold = val;
        meter.Threshold = val;
        lblThreshold.Text = $"{val} %";
        for (int i = 0; i < presetValues.Length; i++)
            thresholdPresets[i].Active = presetValues[i] == val;
        SaveCoreSettings();
    }

    void SetOutputStyle(string mode)
    {
        if (syncingUi) return;
        try
        {
            Settings.PatchAddons(obj => obj["outputMode"] = mode);
            Settings.SyncOutputRule(mode);
        }
        catch { activity.Text = "Impossible d'enregistrer addons.json."; return; }
        for (int i = 0; i < styleKeys.Length; i++)
            styleButtons[i].Active = styleKeys[i] == mode;
        activity.Text = $"Style réglé sur {mode} (effet immédiat).";
    }

    void SaveCoreSettings()
    {
        if (syncingUi) return;
        try
        {
            var next = new Settings(watch.Threshold, swEnabled.Checked, swNotify.Checked);
            Settings.Save("settings.json", next);
            Reload();
            activity.Text = "Réglages AutoCompact enregistrés.";
        }
        catch { activity.Text = "Impossible d'enregistrer settings.json."; }
    }

    static void DrawCosmicIcon(Graphics g, Rectangle r)
    {
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        var pad = 1;
        var rect = new Rectangle(pad, pad, r.Width - pad * 2, r.Height - pad * 2);
        using (var bg = new System.Drawing.Drawing2D.LinearGradientBrush(
            rect, Color.FromArgb(79, 70, 229), Color.FromArgb(9, 13, 31), 45f))
            g.FillEllipse(bg, rect);
        using (var border = new Pen(Color.FromArgb(140, 103, 232, 249), 1.2f))
            g.DrawEllipse(border, rect);
        var state = g.Save();
        g.TranslateTransform(r.Width / 2f, r.Height / 2f);
        g.RotateTransform(-24f);
        using (var orbit = new Pen(Color.FromArgb(200, 103, 232, 249), 1.2f))
            g.DrawEllipse(orbit, -10.5f, -4f, 21f, 8f);
        g.Restore(state);
        float cx = r.Width / 2f, cy = r.Height / 2f;
        var star = new PointF[]
        {
            new(cx, cy - 7.5f), new(cx + 2.1f, cy - 2.1f),
            new(cx + 7.5f, cy), new(cx + 2.1f, cy + 2.1f),
            new(cx, cy + 7.5f), new(cx - 2.1f, cy + 2.1f),
            new(cx - 7.5f, cy), new(cx - 2.1f, cy - 2.1f)
        };
        using (var sb = new SolidBrush(Color.FromArgb(240, 249, 255)))
            g.FillPolygon(sb, star);
        using (var sat = new SolidBrush(Color.FromArgb(52, 211, 153)))
            g.FillEllipse(sat, r.Width - 7, 3, 4, 4);
    }

    static string CosmicDesc(string mode) => mode switch
    {
        "low" => "Éclair · Hydrogen Low + flash_lite",
        "medium" => "Équilibré · Helium Medium + flash",
        "high" => "Précision · Neon High + Helium",
        "xhigh" => "Approfondi · Neon XHigh / Carbon",
        "ultra" => "Ultra · Orchestrator Carbon + Helium",
        _ => "Auto · Hydrogen → Carbon selon la tâche"
    };

    void ToggleCosmicEnabled()
    {
        var next = !swCosmic.Checked;
        swCosmic.Checked = next;
        SaveAddonsUi(forceCosmicEnabled: next);
    }

    void SetCosmicMode(string mode)
    {
        selectedCosmicMode = mode;
        swCosmic.Checked = true;
        SaveAddonsUi(forceCosmicEnabled: true);
    }

    void SaveAddonsUi(bool? forceCosmicEnabled = null)
    {
        if (syncingUi) return;
        try
        {
            var cosmicOn = forceCosmicEnabled ?? swCosmic.Checked;
            var cosmicMode = selectedCosmicMode;
            Settings.PatchAddons(obj =>
            {
                Settings.SetNestedEnabled(obj, "persistentMode", swPersist.Checked);
                Settings.SetNestedEnabled(obj, "autoVerify", swAutoVerify.Checked);
                Settings.SetNestedEnabled(obj, "smartContext", swSmartCtx.Checked);
                Settings.SetNestedEnabled(obj, "projectMemory", swMemory.Checked);
                Settings.SetNestedEnabled(obj, "readGuard", swReadGuard.Checked);
                obj["autoReload"] = swAutoReload.Checked;
                var cObj = obj["cosmic"] as System.Text.Json.Nodes.JsonObject ?? new System.Text.Json.Nodes.JsonObject();
                cObj["enabled"] = cosmicOn;
                cObj["mode"] = cosmicMode;
                if (cObj["customIdentity"] == null) cObj["customIdentity"] = true;
                if (cObj["showBadge"] == null) cObj["showBadge"] = true;
                obj["cosmic"] = cObj;
            });
            var snap = Settings.LoadAddons();
            Settings.SyncCosmicRule(snap.cosmicEnabled, snap.cosmicIdentity);
            activity.Text = "Modules et Cosmic enregistrés à chaud.";
            Reload();
        }
        catch { activity.Text = "Impossible d'enregistrer addons.json."; }
    }

    async Task InstallNodeClick()
    {
        btnInstallNode.Enabled = false;
        var ok = await Installer.InstallNodeWithWingetAsync(msg => Invoke(() => installStatus.Text = msg));
        btnInstallNode.Enabled = true;
        installStatus.Text = ok ? "Node.js installé ! Recharge la fenêtre si besoin." : "Installation Node.js échouée (voir nodejs.org).";
        RefreshEnvironment();
    }

    void RunInstallClick()
    {
        var res = Installer.InstallPlugin(selectedProfile, startupSwitch.Checked, applyProfile: true);
        installStatus.Text = res.message;
        activity.Text = res.ok ? "Installation terminée." : "Erreur d'installation.";
        Reload();
        RefreshEnvironment();
    }

    void OpenPluginDir()
    {
        try
        {
            Directory.CreateDirectory(Settings.PluginDir);
            Process.Start(new ProcessStartInfo("explorer.exe", Settings.PluginDir) { UseShellExecute = true });
        }
        catch { }
    }

    void UninstallClick()
    {
        var r = MessageBox.Show(this,
            "Désinstaller le plugin EcoLogic d'Antigravity ?\n\nClique sur Oui pour retirer le plugin (tes réglages seront aussi nettoyés).",
            "Désinstaller EcoLogic", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
        if (r != DialogResult.Yes) return;
        Installer.Uninstall(removeData: true);
        Quit();
    }

    async Task RestartAntigravityUi()
    {
        activity.Text = "Rechargement propre d'Antigravity…";
        btnReloadAgDash.Enabled = false;
        btnReloadDash2.Enabled = false;
        var res = await Installer.RestartAntigravityAsync();
        btnReloadAgDash.Enabled = true;
        btnReloadDash2.Enabled = true;
        activity.Text = res.message;
        Reload();
    }

    void OnStartupChanged()
    {
        try
        {
            Installer.SetStartupEnabled(startupSwitch.Checked);
            activity.Text = startupSwitch.Checked ? "Démarrage automatique activé." : "Démarrage automatique désactivé.";
        }
        catch
        {
            startupSwitch.Checked = Installer.IsStartupEnabled();
            activity.Text = "Impossible de modifier le démarrage Windows.";
        }
    }

    async Task OnUpdateClick()
    {
        if (!string.IsNullOrEmpty(updateExeUrl))
        {
            btnUpdate.Enabled = false;
            var res = await Installer.DownloadAndApplyUpdateAsync(updateExeUrl, updateShaUrl, msg => Invoke(() => updateStatus.Text = msg));
            if (res.ok) { Quit(); return; }
            updateStatus.Text = res.message;
            btnUpdate.Enabled = true;
            return;
        }
        if (!string.IsNullOrEmpty(updatePageUrl))
        {
            try { Process.Start(new ProcessStartInfo(updatePageUrl) { UseShellExecute = true }); } catch { }
            return;
        }
        await CheckUpdates();
    }

    async Task CheckUpdates()
    {
        if (checkingUpdate || exit) return;
        checkingUpdate = true;
        btnUpdate.Enabled = false;
        updateStatus.Text = "Vérification en cours…";
        try
        {
            var repo = ReadRepoSlug();
            if (repo == null) { updateStatus.Text = "Dépôt GitHub non configuré."; return; }
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{repo}/releases/latest");
            req.Headers.UserAgent.ParseAdd($"EcoLogic/{appVersion}");
            req.Headers.Accept.ParseAdd("application/vnd.github+json");
            using var res = await Http.SendAsync(req);
            string? jsonBody = res.IsSuccessStatusCode ? await res.Content.ReadAsStringAsync() : null;
            if (jsonBody == null && (int)res.StatusCode is 401 or 403 or 404)
                jsonBody = await TryFetchLatestReleaseViaGhAsync(repo);
            if (jsonBody == null)
            {
                updateStatus.Text = $"Vérification impossible (HTTP {(int)res.StatusCode}).";
                return;
            }
            using var doc = JsonDocument.Parse(jsonBody);
            var tag = doc.RootElement.TryGetProperty("tag_name", out var tp) ? (tp.GetString() ?? "").TrimStart('v', 'V') : "";
            var htmlUrl = doc.RootElement.TryGetProperty("html_url", out var hp) ? hp.GetString() : null;
            string? exeAsset = null, shaAsset = null;
            if (doc.RootElement.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
            {
                foreach (var a in assets.EnumerateArray())
                {
                    var name = a.TryGetProperty("name", out var np) ? (np.GetString() ?? "") : "";
                    var url = a.TryGetProperty("browser_download_url", out var up) ? up.GetString() : null;
                    if (string.Equals(name, "AutoCompact.exe", StringComparison.OrdinalIgnoreCase)) exeAsset = url;
                    else if (string.Equals(name, "AutoCompact.exe.sha256", StringComparison.OrdinalIgnoreCase)) shaAsset = url;
                }
            }

            if (Version.TryParse(NormalizeVersion(tag), out var remote) &&
                Version.TryParse(NormalizeVersion(appVersion), out var local) &&
                remote > local)
            {
                updateExeUrl = exeAsset;
                updateShaUrl = shaAsset;
                updatePageUrl = htmlUrl;
                updateStatus.Text = $"Nouvelle version v{tag} disponible.";
                SetBtnText(btnUpdate, exeAsset != null ? "Mettre à jour" : "Télécharger", 150);
                btnUpdate.Kind = EcoButtonKind.Primary;
            }
            else
            {
                updateExeUrl = null; updateShaUrl = null; updatePageUrl = null;
                updateStatus.Text = $"À jour (v{appVersion}).";
                SetBtnText(btnUpdate, "Vérifier", 150);
                btnUpdate.Kind = EcoButtonKind.Secondary;
            }
        }
        catch { updateStatus.Text = "Vérification impossible hors ligne."; }
        finally { checkingUpdate = false; if (!exit) btnUpdate.Enabled = true; }
    }

    static string? FindGhExecutable()
    {
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var c = Path.Combine(dir.Trim(), "gh.exe");
            if (File.Exists(c)) return c;
        }
        var pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "GitHub CLI", "gh.exe");
        return File.Exists(pf) ? pf : null;
    }

    static async Task<string?> TryFetchLatestReleaseViaGhAsync(string repo)
    {
        var gh = FindGhExecutable();
        if (gh == null) return null;
        try
        {
            var psi = new ProcessStartInfo(gh)
            {
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            psi.ArgumentList.Add("api");
            psi.ArgumentList.Add($"repos/{repo}/releases/latest");
            using var proc = Process.Start(psi);
            if (proc == null) return null;
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            var body = await proc.StandardOutput.ReadToEndAsync(cts.Token);
            await proc.WaitForExitAsync(cts.Token);
            return proc.ExitCode == 0 && !string.IsNullOrWhiteSpace(body) ? body : null;
        }
        catch { return null; }
    }

    static string NormalizeVersion(string v)
    {
        var parts = v.Split('-', '+')[0].Split('.');
        return parts.Length switch
        {
            1 => $"{parts[0]}.0.0",
            2 => $"{parts[0]}.{parts[1]}.0",
            _ => string.Join(".", parts.Take(3))
        };
    }

    void Reload()
    {
        syncingUi = true;
        try
        {
            var cfg = Settings.Load();
            notice = cfg.notify;
            watch.Threshold = cfg.threshold;
            watch.Paused = !cfg.enabled;
            if (cfg.enabled && watch.Start == default) watch.Start = DateTimeOffset.UtcNow;
            meter.Threshold = watch.Threshold;
            lblThreshold.Text = $"{cfg.threshold} %";
            swEnabled.Checked = cfg.enabled;
            swNotify.Checked = cfg.notify;
            for (int i = 0; i < presetValues.Length; i++)
                thresholdPresets[i].Active = presetValues[i] == cfg.threshold;

            var addons = Settings.LoadAddons();
            swPersist.Checked = addons.persistentMode;
            swAutoVerify.Checked = addons.autoVerify;
            swSmartCtx.Checked = addons.smartContext;
            swMemory.Checked = addons.projectMemory;
            swReadGuard.Checked = addons.readGuard;
            swAutoReload.Checked = addons.autoReload;
            swCosmic.Checked = addons.cosmicEnabled;
            selectedCosmicMode = addons.cosmicMode;
            for (int i = 0; i < cosmicKeys.Length; i++)
                cosmicModeBtns[i].Active = cosmicKeys[i] == addons.cosmicMode;
            var cSt = Settings.LoadCosmicState();
            var cLabel = addons.cosmicMode switch
            {
                "low" => "Low",
                "medium" => "Medium",
                "high" => "High",
                "xhigh" => "XHigh",
                "ultra" => "Ultra",
                _ => "Auto"
            };
            lblCosmicDesc.Text = !addons.cosmicEnabled
                ? "En pause"
                : (addons.cosmicMode == "auto" && cSt.turnsRouted > 0
                    ? $"Auto → {cSt.resolvedLevel.ToUpperInvariant()} ({cSt.turnsRouted} tours)"
                    : CosmicDesc(addons.cosmicMode));
            SetBtnText(btnDashCosmic, addons.cosmicEnabled ? $"{cLabel} ▾" : "En pause ▾", 140, PageW);
            dashCosmicSub.Text = lblCosmicDesc.Text;
            for (int i = 0; i < cosmicKeys.Length; i++)
            {
                var isCur = addons.cosmicEnabled && cosmicKeys[i] == addons.cosmicMode;
                if (dashCosmicItems[i] != null) dashCosmicItems[i].Checked = isCur;
                if (trayCosmicItems[i] != null) trayCosmicItems[i].Checked = isCur;
            }
            if (dashCosmicToggle != null)
                dashCosmicToggle.Text = addons.cosmicEnabled ? "Mettre Cosmic en pause" : "Activer Cosmic Optimizer";
            if (trayCosmicToggle != null)
                trayCosmicToggle.Text = addons.cosmicEnabled ? "Mettre Cosmic en pause" : "Activer Cosmic Optimizer";
            for (int i = 0; i < styleKeys.Length; i++)
                styleButtons[i].Active = styleKeys[i] == addons.outputMode;

            // Modules actifs (noms affichés dans le tableau de bord)
            var activeNames = new List<string>();
            if (cfg.enabled) activeNames.Add("AutoCompact");
            if (addons.cosmicEnabled) activeNames.Add($"Cosmic ({addons.cosmicMode})");
            if (addons.persistentMode) activeNames.Add("Persistent");
            if (addons.autoVerify) activeNames.Add("Auto-Verify");
            if (addons.smartContext) activeNames.Add("Smart Context");
            if (addons.projectMemory) activeNames.Add("Memory");
            if (addons.readGuard) activeNames.Add("Read Guard");
            if (addons.contextFresh) activeNames.Add("Contexte Frais");
            if (addons.antiAiSlop) activeNames.Add("Anti-AI Slop");
            if (addons.geminiBridge) activeNames.Add("X3 BOOST");
            activeNames.AddRange(addons.activeTools ?? []);
            dashModulesSummary.Text = activeNames.Count > 0
                ? string.Join(", ", activeNames)
                : "Aucun module actif. Active-les dans Configuration.";

            var (savedTokens, savedCount) = Settings.ReadSavings();
            savedValue.Text = savedTokens.ToString("N0");
            savedSub.Text = savedCount == 0
                ? "Aucune compression enregistrée."
                : $"Sur {savedCount} compression{(savedCount > 1 ? "s" : "")}.";

            var rel = Settings.ReadReloadState();
            reloadNeeded = rel.needed;
            reloadReasons = rel.reasons;

            statusLabel.Text = watch.Paused ? "● En pause" : rel.needed ? "● À recharger" : "● Actif";
            statusLabel.ForeColor = watch.Paused || rel.needed ? EcoTheme.Warn : EcoTheme.Ok;
            tray.Text = watch.Paused ? "EcoLogic · En pause" : $"EcoLogic · Seuil {watch.Threshold} %";
            UpdateVerdict();
        }
        catch
        {
            watch.Paused = true;
            statusLabel.Text = "● En pause";
            statusLabel.ForeColor = EcoTheme.Warn;
        }
        finally { syncingUi = false; }
    }

    // Phrase d'état : une seule priorité affichée (pause, rechargement, attente, ok)
    void UpdateVerdict()
    {
        var paused = watch.Paused;
        var reload = !paused && reloadNeeded;
        btnResume.Visible = paused;
        btnReloadAgDash.Visible = reload;
        btnReloadDash2.Visible = !reload;

        if (paused)
        {
            verdict.Text = "En pause.";
            verdict.ForeColor = EcoTheme.Warn;
            verdictSub.Text = "AutoCompact ne compresse plus les conversations. Reprends-le ici.";
        }
        else if (reload)
        {
            verdict.Text = "Un point à régler.";
            verdict.ForeColor = EcoTheme.Warn;
            verdictSub.Text = reloadReasons.Length > 0
                ? $"Recharge Antigravity pour appliquer : {string.Join(", ", reloadReasons)}."
                : "Recharge Antigravity pour appliquer les réglages.";
        }
        else if (watch.Client == null)
        {
            verdict.Text = "En attente d’Antigravity.";
            verdict.ForeColor = EcoTheme.Text;
            verdictSub.Text = "Ouvre une conversation pour suivre son contexte.";
        }
        else
        {
            verdict.Text = "Tout va bien.";
            verdict.ForeColor = EcoTheme.Ok;
            verdictSub.Text = $"Aucune action requise. Compression automatique dès {watch.Threshold} %.";
        }
    }

    void Display(ThreadInfo? t, Meter? m)
    {
        if (exit) return;
        current = m;
        currentThread = t;
        threadTitle.Text = t?.Title ?? "En attente d’une conversation…";
        var valid = m?.Valid == true;
        var pct = valid ? Math.Min((double)m!.Percent, 100.0) : 0.0;
        var cutPct = Math.Max(5, watch.Threshold - 5);
        headline.Text = valid ? $"{m!.Percent:N0} %" : "—";
        headline.ForeColor = !valid ? EcoTheme.Text : pct >= cutPct ? EcoTheme.Err : pct >= watch.Threshold - 15 ? EcoTheme.Warn : EcoTheme.Text;
        meter.Percent = pct;
        meter.FillColor = pct >= cutPct ? EcoTheme.Err : (pct >= watch.Threshold - 15 ? EcoTheme.Warn : EcoTheme.Accent);
        note.Text = watch.Paused ? "AutoCompact en pause — réactive-le dans Configuration."
            : t == null ? "Ouvre une discussion dans Antigravity pour activer le suivi."
            : m == null ? "Lecture du contexte en cours…"
            : t.State != "RUN_STATE_IDLE" ? "L’agent travaille actuellement."
            : !m.Idle ? "Une tâche est encore active."
            : m.Checkpoint ? "Contexte déjà compressé récemment."
            : watch.Locked(m) ? "Compression envoyée récemment."
            : $"Conversation au repos · compression auto dès {watch.Threshold} %.";
    }

    void Report(string message)
    {
        if (exit) return;
        last = DateTime.Now.ToString("HH:mm") + "  " + message;
        activity.Text = last;
        if (!Visible && notice && !message.StartsWith("/compact"))
            tray.ShowBalloonTip(4500, "EcoLogic", message, ToolTipIcon.Info);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Program.Wake && m.Msg != 0) { Restore(); return; }
        base.WndProc(ref m);
    }

    void Restore() { quiet = false; Opacity = 1; ShowInTaskbar = true; Show(); WindowState = FormWindowState.Normal; Activate(); Reload(); RefreshEnvironment(); }
    void Quit() { exit = true; watch.Stopping = true; Close(); }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!exit && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
        exit = true;
        cfgWatcher?.Dispose();
        watchDebounce.Dispose();
        timer.Stop(); timer.Dispose(); watch.Dispose(); tray.Visible = false; tray.Dispose();
        base.OnFormClosing(e);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == FormWindowState.Minimized && IsHandleCreated) Hide();
    }

    async Task RefreshData()
    {
        if (busy || exit) return;
        busy = true;
        try
        {
            if (Program.HostPid > 0)
            {
                try { using var host = Process.GetProcessById(Program.HostPid); if (host.HasExited) { Quit(); return; } }
                catch { Quit(); return; }
            }
            Reload();
            await watch.Poll();
            if (!exit) try
            {
                Settings.Save("status.json", new
                {
                    time = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    used = current?.Used ?? 0,
                    max = current?.Max ?? 0,
                    connected = watch.Client != null,
                    busy = watch.Active,
                    agPid = Installer.GetAntigravityPid(),
                    threadId = currentThread?.Id ?? "",
                    threadTitle = currentThread?.Title ?? "",
                    threadProjectId = currentThread?.ProjectId ?? "",
                    threadState = currentThread?.State ?? "",
                    last
                });
            }
            catch { }
        }
        finally { busy = false; if (!exit) timer.Interval = watch.Active ? 1500 : 6500; }
    }
}
