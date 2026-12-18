// Tests for the private KeyBloom license generator. GPL-2.0-or-later.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace KeyBloom.LicenseGenerator
{
    internal sealed class FakeHandler : HttpMessageHandler
    {
        internal readonly List<string> Requests = new List<string>();
        internal Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> Reply;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellation)
        {
            Requests.Add(request.Method + " " + request.RequestUri.AbsolutePath);
            return Reply(request, cancellation);
        }
    }

    // Test-only bridge: production constructs public HTTPS requests, then this
    // handler sends them to the isolated loopback Worker/D1 fixture.
    internal sealed class FixtureHandler : DelegatingHandler
    {
        private readonly Uri fixture;
        internal int Requests;
        internal FixtureHandler(Uri fixtureUrl)
        {
            fixture = fixtureUrl;
            InnerHandler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = false };
        }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellation)
        {
            TestProgram.Check(request.RequestUri.Scheme == "https" && request.RequestUri.Host == "licenses.acme.com", "production URL before test bridge");
            Requests++;
            request.RequestUri = new Uri(fixture, request.RequestUri.PathAndQuery);
            return base.SendAsync(request, cancellation);
        }
    }

    internal static class TestProgram
    {
        private const string Origin = "https://licenses.acme.com";
        private const string Token = "test-only-admin-token-never-use-in-production-123456";
        private const string BadToken = "wrong-test-admin-token-never-use-in-production-12345";
        private const string FakeKey = "KB-11223344-55667788-99AABBCC-DDEEFF00-11223344";
        private const string Ready = "{\"status\":\"ready\",\"service\":\"keybloom-license\",\"api\":1}";
        private static int checks;

        internal static void Check(bool value, string message)
        {
            checks++;
            if (!value) throw new Exception("FAILED: " + message);
        }
        private static HttpResponseMessage Json(HttpStatusCode code, string body)
        {
            return new HttpResponseMessage(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
        private static Task<HttpResponseMessage> Answer(HttpResponseMessage response) { return Task.FromResult(response); }
        private static IssueResult Run(LicenseClient client, string origin, string token)
        {
            return client.IssueAsync(origin, token, CancellationToken.None).GetAwaiter().GetResult();
        }
        private static FakeHandler Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> reply)
        {
            return new FakeHandler { Reply = reply };
        }
        private static void InvalidOrigin(string input)
        {
            bool rejected = false;
            try { LicenseClient.ValidateOrigin(input); } catch (ArgumentException) { rejected = true; }
            Check(rejected, "unsafe service URL rejected");
        }

        private static void TestClient()
        {
            Check(LicenseClient.ValidateOrigin("  https://licenses.acme.com/  ").AbsoluteUri == Origin + "/", "valid HTTPS origin");
            foreach (string value in new[] { "", "http://licenses.acme.com", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://host.internal", "https://licenses.example.com", "https://licenses.acme.com/health", "https://licenses.acme.com/?q=1", "https://licenses.acme.com/#x", "https://name:pass@licenses.acme.com", "https://licenses.acme.com:8443", "https://licenses.acme.com/\n" }) InvalidOrigin(value);
            using (HttpClientHandler policy = LicenseClient.CreateHandler()) {
                Check(!policy.AllowAutoRedirect, "redirects disabled");
                Check(!policy.UseCookies, "cookies disabled");
            }

            FakeHandler fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                if (request.Method == HttpMethod.Get) {
                    Check(request.Headers.Authorization == null && !request.Headers.Contains("Authorization"), "health check does not send token");
                    Check(request.RequestUri.AbsoluteUri == Origin + "/health", "health endpoint");
                    return Answer(Json(HttpStatusCode.OK, Ready));
                }
                Check(request.Method == HttpMethod.Post, "issue uses POST");
                Check(request.RequestUri.AbsoluteUri == Origin + "/v1/admin/issue", "fixed issue endpoint");
                Check(request.Headers.GetValues("Authorization").GetEnumerator().MoveNext(), "authorization present");
                Check(request.Headers.Authorization.ToString() == "Bearer " + Token, "exact admin token sent only to issue endpoint");
                Check(request.Content.ReadAsStringAsync().GetAwaiter().GetResult() == "{}", "empty issue JSON body");
                return Answer(Json(HttpStatusCode.OK, "{\"key\":\"" + FakeKey + "\"}"));
            });
            IssueResult issued = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(issued.Success && issued.Key == FakeKey, "registered key returned");
            Check(fake.Requests.Count == 2, "one health and one issuance, no automatic retry");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) { throw new Exception("must not call"); });
            IssueResult invalid = Run(new LicenseClient(delegate { return fake; }), Origin, "short");
            Check(!invalid.Success && fake.Requests.Count == 0, "short token rejected before network");
            invalid = Run(new LicenseClient(delegate { return fake; }), Origin, Token + "\r\nInjected: value");
            Check(!invalid.Success && fake.Requests.Count == 0, "header injection rejected");
            invalid = Run(new LicenseClient(delegate { return fake; }), "https://localhost", Token);
            Check(!invalid.Success && fake.Requests.Count == 0, "invalid origin rejected before network");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) { return Answer(Json(HttpStatusCode.ServiceUnavailable, "{}")); });
            IssueResult healthFail = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!healthFail.Success && fake.Requests.Count == 1 && fake.Requests[0].StartsWith("GET"), "unready service receives no token");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                return Answer(request.Method == HttpMethod.Get ? Json(HttpStatusCode.OK, Ready) : Json(HttpStatusCode.Unauthorized, "{}"));
            });
            IssueResult unauthorized = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!unauthorized.Success && unauthorized.Message.Contains("rejected") && fake.Requests.Count == 2, "unauthorized token error");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                return Answer(request.Method == HttpMethod.Get ? Json(HttpStatusCode.OK, Ready) : Json((HttpStatusCode)429, "{}"));
            });
            IssueResult limited = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!limited.Success && limited.Message.Contains("rate-limiting"), "rate limit error");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                return Answer(request.Method == HttpMethod.Get ? Json(HttpStatusCode.OK, Ready) : Json(HttpStatusCode.OK, "{\"key\":\"bad\"}"));
            });
            IssueResult invalidKey = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!invalidKey.Success && invalidKey.Message.Contains("may have been created"), "invalid issue response is ambiguous");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                return Answer(request.Method == HttpMethod.Get ? Json(HttpStatusCode.OK, Ready) : Json(HttpStatusCode.OK, new string('x', 5000)));
            });
            IssueResult oversized = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!oversized.Success && oversized.Message.Contains("may have been created"), "oversized issuance is bounded and ambiguous");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                if (request.Method == HttpMethod.Get) return Answer(Json(HttpStatusCode.OK, Ready));
                throw new HttpRequestException("private token " + Token);
            });
            IssueResult offline = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!offline.Success && offline.Message.Contains("may have been created") && !offline.Message.Contains(Token) && fake.Requests.Count == 2,
                "network errors do not leak secrets or retry issuance");

            fake = Handler(delegate(HttpRequestMessage request, CancellationToken cancellation) {
                return Answer(Json(HttpStatusCode.OK, "{\"status\":\"ready\",\"service\":\"not-keybloom\",\"api\":1}"));
            });
            IssueResult otherService = Run(new LicenseClient(delegate { return fake; }), Origin, Token);
            Check(!otherService.Success && fake.Requests.Count == 1 && otherService.Message.Contains("No token was sent"), "wrong service never receives token");
        }

        private static void TestRealWorkerFixture()
        {
            string address = Environment.GetEnvironmentVariable("KEYBLOOM_TEST_FIXTURE_URL");
            Check(!String.IsNullOrEmpty(address), "isolated Worker fixture is running");
            Uri fixture = new Uri(address);
            Check(fixture.Scheme == "http" && fixture.Host == "127.0.0.1", "fixture is loopback only");
            FixtureHandler handler = new FixtureHandler(fixture);
            IssueResult key = Run(new LicenseClient(delegate { return handler; }), Origin, Token);
            Check(key.Success && key.Key.StartsWith("KB-"), "generator issued a key through the real Worker and D1 fixture");
            Check(handler.Requests == 2, "fixture saw one health and one issue request");
            using (HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false })) {
                string a = new string('a', 64), b = new string('b', 64);
                string first = "{\"device\":\"" + a + "\",\"key\":\"" + key.Key + "\"}";
                string second = "{\"device\":\"" + b + "\",\"key\":\"" + key.Key + "\"}";
                using (HttpResponseMessage response = http.PostAsync(new Uri(fixture, "/v1/activate"), new StringContent(first, Encoding.UTF8, "application/json")).GetAwaiter().GetResult())
                    Check(response.StatusCode == HttpStatusCode.OK, "generated key activates first computer");
                using (HttpResponseMessage response = http.PostAsync(new Uri(fixture, "/v1/activate"), new StringContent(second, Encoding.UTF8, "application/json")).GetAwaiter().GetResult())
                    Check(response.StatusCode == HttpStatusCode.Forbidden, "generated key cannot activate a second computer");
            }
            handler = new FixtureHandler(fixture);
            IssueResult denied = Run(new LicenseClient(delegate { return handler; }), Origin, BadToken);
            Check(!denied.Success && denied.Message.Contains("rejected"), "real Worker rejects an incorrect admin token");
        }

        private static T Find<T>(Form form, string name) where T : Control
        {
            Control[] items = form.Controls.Find(name, true);
            Check(items.Length == 1 && items[0] is T, "find control " + name);
            return (T)items[0];
        }
        private static void TestWindow()
        {
            Exception failure = null;
            bool shown = false;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (GeneratorForm form = new GeneratorForm(delegate(string origin, string token, CancellationToken cancellation) {
                Check(origin == Origin && token == Token, "GUI passes entered credentials to client");
                return Task.FromResult(IssueResult.Issued(FakeKey));
            }))
            using (System.Windows.Forms.Timer timeout = new System.Windows.Forms.Timer())
            {
                timeout.Interval = 30000;
                timeout.Tick += delegate { timeout.Stop(); failure = new Exception("GUI timed out"); Find<TextBox>(form, "issuedKey").Clear(); form.Close(); };
                form.Shown += async delegate {
                    shown = true;
                    try {
                        TextBox url = Find<TextBox>(form, "serviceUrl");
                        TextBox token = Find<TextBox>(form, "adminToken");
                        TextBox key = Find<TextBox>(form, "issuedKey");
                        Button generate = Find<Button>(form, "generateKey");
                        Button copy = Find<Button>(form, "copyKey");
                        Check(token.UseSystemPasswordChar, "admin token is masked");
                        url.Text = Origin;
                        token.Text = Token;
                        url.Text = "https://other.acme.com";
                        Check(token.TextLength == 0, "changing the service clears the token");
                        url.Text = Origin;
                        token.Text = Token;
                        generate.PerformClick();
                        await Task.Delay(100);
                        Check(key.Text == FakeKey && key.ReadOnly, "issued key displayed read-only");
                        Check(copy.Enabled, "copy button enabled after issuance");
                        string screenshot = Environment.GetEnvironmentVariable("KEYBLOOM_KEYGEN_SCREENSHOT");
                        if (!String.IsNullOrEmpty(screenshot)) {
                            using (Bitmap image = new Bitmap(form.Width, form.Height)) {
                                form.DrawToBitmap(image, new Rectangle(0, 0, image.Width, image.Height));
                                image.Save(screenshot, System.Drawing.Imaging.ImageFormat.Png);
                            }
                        }
                        copy.PerformClick();
                        if (Find<Label>(form, "status").Text.StartsWith("Copied")) {
                            Check(Clipboard.GetText() == FakeKey, "copy button copies the generated key");
                            Clipboard.Clear();
                        }
                        key.Clear(); // Avoid a confirmation prompt in the unattended test.
                    } catch (Exception error) { failure = error; Find<TextBox>(form, "issuedKey").Clear(); }
                    finally { timeout.Stop(); form.Close(); }
                };
                timeout.Start();
                Application.Run(form);
            }
            Check(shown, "GUI opened");
            if (failure != null) throw failure;
        }

        [STAThread]
        private static int Main()
        {
            try {
                TestClient();
                TestRealWorkerFixture();
                TestWindow();
                Console.WriteLine("License generator: " + checks + " checks passed, including the real Worker/D1 fixture and Windows UI.");
                return 0;
            } catch (Exception error) {
                Console.Error.WriteLine(error.Message);
                return 1;
            }
        }
    }
}
