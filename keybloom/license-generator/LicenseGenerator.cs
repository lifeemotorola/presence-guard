// KeyBloom License Generator. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later.
// This separate owner tool uses the existing licensing service; it never creates offline keys.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("KeyBloom License Generator")]
[assembly: AssemblyDescription("Private license administration for KeyBloom")]
[assembly: AssemblyCompany("Emmanuel Suah")]
[assembly: AssemblyProduct("KeyBloom License Generator")]
[assembly: AssemblyCopyright("Copyright (C) 2026 Emmanuel Suah")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace KeyBloom.LicenseGenerator
{
    internal sealed class IssueResult
    {
        public bool Success { get; private set; }
        public string Key { get; private set; }
        public string Message { get; private set; }

        private IssueResult(bool success, string key, string message)
        {
            Success = success;
            Key = key;
            Message = message;
        }
        public static IssueResult Issued(string key)
        {
            return new IssueResult(true, key, "Key created. Copy it and save it securely; it cannot be retrieved later.");
        }
        public static IssueResult Failure(string message) { return new IssueResult(false, null, message); }
    }

    internal sealed class LicenseClient
    {
        private const int MaxResponseBytes = 4096;
        private const string UnknownOutcome = "The request could not be confirmed. A key may have been created but cannot be recovered. Retrying creates a new key.";
        private static readonly Regex KeyFormat = new Regex(@"^KB-(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$", RegexOptions.CultureInvariant);
        private readonly Func<HttpMessageHandler> handlerFactory;

        public LicenseClient() : this(delegate { return CreateHandler(); }) { }
        internal LicenseClient(Func<HttpMessageHandler> handlerFactory) { this.handlerFactory = handlerFactory; }

        internal static HttpClientHandler CreateHandler()
        {
            // Never forward an admin credential through a redirect, and do not use cookies.
            return new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false };
        }

        internal static Uri ValidateOrigin(string value)
        {
            if (value != null) foreach (char c in value)
                if (Char.IsControl(c)) throw new ArgumentException("Enter your HTTPS service address without control characters.");
            string input = value == null ? "" : value.Trim();
            Uri uri;
            if (input.Length == 0 || input.Length > 2048 || input.IndexOf('?') >= 0 || input.IndexOf('#') >= 0 ||
                !Uri.TryCreate(input, UriKind.Absolute, out uri) ||
                !String.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                !String.IsNullOrEmpty(uri.UserInfo) || uri.Port != 443 || uri.AbsolutePath != "/" ||
                !String.IsNullOrEmpty(uri.Query) || !String.IsNullOrEmpty(uri.Fragment))
                throw new ArgumentException("Enter your HTTPS service address without a path, query, or credentials.");
            foreach (char c in input)
                if (Char.IsWhiteSpace(c) || Char.IsControl(c))
                    throw new ArgumentException("Enter your HTTPS service address without spaces.");
            string host = uri.IdnHost.ToLowerInvariant();
            if (uri.HostNameType != UriHostNameType.Dns || host.IndexOf('.') < 0 || host.EndsWith(".") ||
                host == "localhost" || host.EndsWith(".localhost") || host.EndsWith(".local") ||
                host.EndsWith(".internal") || host.EndsWith(".invalid") || host.EndsWith(".test") ||
                host.EndsWith(".example") || host == "example.com" || host.EndsWith(".example.com") ||
                host == "example.net" || host.EndsWith(".example.net") || host == "example.org" || host.EndsWith(".example.org"))
                throw new ArgumentException("Enter the public HTTPS address of your own license service.");
            return new Uri(uri.GetLeftPart(UriPartial.Authority) + "/");
        }

        private static bool ValidToken(string value)
        {
            if (value == null || value.Length < 32 || value.Length > 256) return false;
            // The recommended random hexadecimal token meets this restriction. Reject
            // header controls/whitespace rather than risk sending a malformed header.
            foreach (char c in value) if (c < 33 || c > 126) return false;
            return true;
        }

        private static async Task<Dictionary<string, object>> ReadJson(HttpResponseMessage response)
        {
            if (response.Content == null || response.Content.Headers.ContentType == null ||
                !String.Equals(response.Content.Headers.ContentType.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
                return null;
            string text = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            if (Encoding.UTF8.GetByteCount(text) > MaxResponseBytes) return null;
            JavaScriptSerializer serializer = new JavaScriptSerializer { MaxJsonLength = MaxResponseBytes, RecursionLimit = 16 };
            return serializer.DeserializeObject(text) as Dictionary<string, object>;
        }

        internal async Task<IssueResult> IssueAsync(string origin, string token, CancellationToken cancellation)
        {
            Uri baseUri;
            try { baseUri = ValidateOrigin(origin); }
            catch (ArgumentException error) { return IssueResult.Failure(error.Message); }
            if (!ValidToken(token))
                return IssueResult.Failure("Enter your ADMIN_TOKEN (32–256 non-space ASCII characters). The recommended hexadecimal token works.");

            bool issuing = false;
            try
            {
                using (HttpClient http = new HttpClient(handlerFactory(), true))
                {
                    http.Timeout = TimeSpan.FromSeconds(15);
                    http.MaxResponseContentBufferSize = MaxResponseBytes;
                    http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    http.DefaultRequestHeaders.CacheControl = new CacheControlHeaderValue { NoStore = true };
                    // Check service identity without sending the token first. This is not
                    // proof of ownership: the operator must still verify the hostname.
                    using (HttpResponseMessage health = await http.GetAsync(new Uri(baseUri, "health"), cancellation).ConfigureAwait(false))
                    {
                        if ((int)health.StatusCode == 429) return IssueResult.Failure("The service is rate-limiting requests. Wait a moment and try again.");
                        if (health.StatusCode != HttpStatusCode.OK)
                            return IssueResult.Failure("The service is not ready. Check the address, ADMIN_TOKEN secret, and D1 migrations.");
                        Dictionary<string, object> data = await ReadJson(health).ConfigureAwait(false);
                        object status, service, api;
                        if (data == null || !data.TryGetValue("status", out status) || !data.TryGetValue("service", out service) ||
                            !data.TryGetValue("api", out api) || !Object.Equals(status, "ready") ||
                            !Object.Equals(service, "keybloom-license") || Convert.ToString(api) != "1")
                            return IssueResult.Failure("This address did not return a ready KeyBloom license service. No token was sent.");
                    }
                    using (HttpRequestMessage request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "v1/admin/issue")))
                    {
                        request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
                        request.Content = new StringContent("{}", Encoding.UTF8, "application/json");
                        issuing = true; // A failure after this point may have committed a key on the server.
                        using (HttpResponseMessage response = await http.SendAsync(request, cancellation).ConfigureAwait(false))
                        {
                            if (response.StatusCode == HttpStatusCode.Unauthorized)
                                return IssueResult.Failure("The admin token was rejected. Check that it matches the Worker secret.");
                            if ((int)response.StatusCode == 429)
                                return IssueResult.Failure("The service is rate-limiting requests. Wait a moment and try again.");
                            if (response.StatusCode != HttpStatusCode.OK) return IssueResult.Failure(UnknownOutcome);
                            Dictionary<string, object> data = await ReadJson(response).ConfigureAwait(false);
                            object key;
                            if (data == null || !data.TryGetValue("key", out key) || !(key is string) || !KeyFormat.IsMatch((string)key))
                                return IssueResult.Failure(UnknownOutcome);
                            return IssueResult.Issued((string)key);
                        }
                    }
                }
            }
            catch (Exception)
            {
                // Do not print exception details: they may include sensitive input. Never
                // retry an issuance automatically because the result is shown only once.
                return IssueResult.Failure(issuing ? UnknownOutcome : "Could not reach a ready KeyBloom service. Check the HTTPS address and your connection. No token was sent.");
            }
        }
    }

    internal sealed class GeneratorForm : Form
    {
        private readonly TextBox serviceBox = new TextBox();
        private readonly TextBox tokenBox = new TextBox();
        private readonly TextBox keyBox = new TextBox();
        private readonly Label statusLabel = new Label();
        private readonly Button generateButton = new Button();
        private readonly Button copyButton = new Button();
        private readonly Button clearButton = new Button();
        private readonly Func<string, string, CancellationToken, Task<IssueResult>> issue;
        private CancellationTokenSource pending;
        private bool working;
        private readonly Color ink = Color.FromArgb(29, 52, 40);
        private readonly Color green = Color.FromArgb(39, 100, 68);

        public GeneratorForm() : this(new LicenseClient().IssueAsync) { }
        internal GeneratorForm(Func<string, string, CancellationToken, Task<IssueResult>> issueFunction)
        {
            issue = issueFunction;
            Text = "KeyBloom License Generator";
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(247, 249, 244);
            ForeColor = ink;
            Font = new Font("Segoe UI", 10F);
            AutoScaleMode = AutoScaleMode.Font;
            ClientSize = new Size(760, 720);
            MinimumSize = new Size(690, 690);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            TableLayoutPanel layout = new TableLayoutPanel();
            layout.Name = "layout";
            layout.Dock = DockStyle.Fill;
            layout.Padding = new Padding(28, 24, 28, 20);
            layout.ColumnCount = 1;
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            layout.AutoScroll = true;
            Controls.Add(layout);

            Label eyebrow = Label("KEYBLOOM  /  OWNER TOOLS", 9F, FontStyle.Bold, Color.FromArgb(77, 119, 84));
            Label title = Label("License generator", 22F, FontStyle.Bold, ink);
            Label intro = Label("Issue a key from your online service. Each key can be used on one computer at a time.", 10F, FontStyle.Regular, Color.FromArgb(77, 93, 81));
            Row(layout, eyebrow, 23); Row(layout, title, 48); Row(layout, intro, 52);
            Row(layout, Label("YOUR LICENSE SERVICE URL", 9F, FontStyle.Bold, ink), 25);
            serviceBox.Name = "serviceUrl";
            serviceBox.BorderStyle = BorderStyle.FixedSingle;
            serviceBox.Font = new Font("Segoe UI", 11F);
            serviceBox.AccessibleName = "License service URL";
            Row(layout, serviceBox, 36);
            Row(layout, Label("Use only your own trusted HTTPS address, without /health or any other path.", 9F, FontStyle.Regular, Color.FromArgb(92, 105, 94)), 36);
            Row(layout, Label("ADMIN TOKEN", 9F, FontStyle.Bold, ink), 25);
            tokenBox.Name = "adminToken";
            tokenBox.BorderStyle = BorderStyle.FixedSingle;
            tokenBox.UseSystemPasswordChar = true;
            tokenBox.MaxLength = 256;
            tokenBox.Font = new Font("Segoe UI", 11F);
            tokenBox.AccessibleName = "Admin token";
            Row(layout, tokenBox, 36);
            Row(layout, Label("Your token is masked and is not saved by this tool. Never share it with customers.", 9F, FontStyle.Regular, Color.FromArgb(92, 105, 94)), 40);

            generateButton.Name = "generateKey";
            generateButton.Text = "Generate license key";
            generateButton.AccessibleName = "Generate license key";
            generateButton.BackColor = green;
            generateButton.ForeColor = Color.White;
            generateButton.FlatStyle = FlatStyle.Flat;
            generateButton.FlatAppearance.BorderSize = 0;
            generateButton.Font = new Font("Segoe UI", 10F, FontStyle.Bold);
            generateButton.Cursor = Cursors.Hand;
            Row(layout, generateButton, 48);
            statusLabel.Name = "status";
            statusLabel.AutoSize = false;
            statusLabel.TextAlign = ContentAlignment.MiddleLeft;
            statusLabel.ForeColor = Color.FromArgb(77, 93, 81);
            statusLabel.Text = "Ready when you are. The service creates and registers each key.";
            Row(layout, statusLabel, 76);
            Row(layout, Label("NEW LICENSE KEY", 9F, FontStyle.Bold, ink), 25);
            keyBox.Name = "issuedKey";
            keyBox.ReadOnly = true;
            keyBox.BorderStyle = BorderStyle.FixedSingle;
            keyBox.BackColor = Color.White;
            keyBox.Font = new Font("Consolas", 12F);
            keyBox.AccessibleName = "New license key";
            Row(layout, keyBox, 38);
            FlowLayoutPanel actions = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = false, Margin = new Padding(0) };
            copyButton.Name = "copyKey";
            copyButton.Text = "Copy key";
            copyButton.Enabled = false;
            copyButton.Width = 126;
            copyButton.Height = 35;
            clearButton.Name = "clearKey";
            clearButton.Text = "Clear";
            clearButton.Enabled = false;
            clearButton.Width = 92;
            clearButton.Height = 35;
            actions.Controls.Add(copyButton); actions.Controls.Add(clearButton);
            Row(layout, actions, 46);
            Row(layout, Label("IMPORTANT  •  Save the key securely before closing. The service stores only a hash, so the key cannot be recovered later.", 9F, FontStyle.Bold, Color.FromArgb(99, 76, 39)), 62);

            serviceBox.TextChanged += delegate {
                if (tokenBox.TextLength > 0) {
                    tokenBox.Clear();
                    statusLabel.Text = "Service address changed. Re-enter your admin token.";
                }
            };
            generateButton.Click += async delegate { await Generate(); };
            copyButton.Click += delegate {
                if (keyBox.TextLength == 0) return;
                try {
                    Clipboard.SetText(keyBox.Text);
                    statusLabel.Text = "Copied. Save the key in a secure place before closing.";
                } catch {
                    statusLabel.Text = "Clipboard unavailable. Select the key above and copy it manually.";
                    keyBox.Focus(); keyBox.SelectAll();
                }
            };
            clearButton.Click += delegate {
                if (keyBox.TextLength == 0) return;
                if (MessageBox.Show(this, "Have you saved this key? It cannot be recovered after it is cleared.", "Clear key", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes) {
                    keyBox.Clear(); copyButton.Enabled = false; clearButton.Enabled = false;
                    statusLabel.Text = "Key cleared from the window.";
                }
            };
            FormClosing += OnClosing;
            AcceptButton = generateButton;
        }

        private static Label Label(string text, float size, FontStyle style, Color color)
        {
            return new Label { Text = text, Font = new Font("Segoe UI", size, style), ForeColor = color,
                Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, Margin = new Padding(0) };
        }
        private static void Row(TableLayoutPanel layout, Control control, int height)
        {
            int index = layout.RowCount++;
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
            control.Dock = DockStyle.Fill;
            control.Margin = new Padding(0, 2, 0, 2);
            layout.Controls.Add(control, 0, index);
        }
        private void Busy(bool value)
        {
            working = value;
            serviceBox.Enabled = !value;
            tokenBox.Enabled = !value;
            generateButton.Enabled = !value;
            generateButton.Text = value ? "Generating…" : "Generate license key";
        }
        private async Task Generate()
        {
            if (working) return;
            if (keyBox.TextLength > 0 && MessageBox.Show(this,
                "Have you saved the current key? Generating another replaces it, and it cannot be recovered.",
                "Generate another key", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            Busy(true);
            statusLabel.Text = "Checking the service and generating a key…";
            pending = new CancellationTokenSource();
            try
            {
                IssueResult result = await issue(serviceBox.Text, tokenBox.Text, pending.Token);
                if (IsDisposed || Disposing) return;
                if (result.Success) {
                    keyBox.Text = result.Key;
                    copyButton.Enabled = true;
                    clearButton.Enabled = true;
                }
                statusLabel.Text = result.Message;
            }
            catch (Exception)
            {
                if (!IsDisposed && !Disposing) statusLabel.Text = "The request could not be confirmed. A key may have been created but cannot be recovered.";
            }
            finally
            {
                pending.Dispose(); pending = null;
                if (!IsDisposed && !Disposing) Busy(false);
            }
        }
        private void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (working || keyBox.TextLength > 0) {
                string message = working
                    ? "A request is still in progress. Closing may hide a newly created key. Have you saved any key shown, and do you want to close?"
                    : "Have you saved this key? It cannot be recovered after the window is closed.";
                if (MessageBox.Show(this, message, "Close license generator", MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) { e.Cancel = true; return; }
            }
            if (pending != null) pending.Cancel();
            tokenBox.Clear();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            // .NET Framework on Windows 10/11 supports TLS 1.2; certificate validation remains enabled.
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new GeneratorForm());
        }
    }
}
