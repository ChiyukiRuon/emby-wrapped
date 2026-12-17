using System.Text;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Logging;

namespace Emby.Wrapped;

public sealed class HomeEntry : IServerEntryPoint
{
    private readonly IServerConfigurationManager config;
    private readonly ILogger logger;

    public HomeEntry(IServerConfigurationManager config, ILogManager logs)
    {
        this.config = config;
        logger = logs.GetLogger("Emby Wrapped");
    }

    public void Run()
    {
        try
        {
            var root = config.Configuration.DashboardSourcePath;
            if (string.IsNullOrWhiteSpace(root))
                root = Path.Combine(config.ApplicationPaths.ApplicationResourcesPath, "dashboard-ui");
            Install(Path.Combine(root, "index.html"));
        }
        catch (Exception e)
        {
            logger.Warn("无法自动加载年度报告首页横幅，请通过反向代理引入脚本。{0}", e.Message);
        }
    }

    internal static void Install(string path)
    {
        const string source = "../emby/Wrapped/banner.js";
        // Preserve a possible BOM and reject unexpected encodings without rewriting the entry page.
        var utf8 = new UTF8Encoding(false, true);
        var html = utf8.GetString(File.ReadAllBytes(path));
        if (html.Contains(source, StringComparison.OrdinalIgnoreCase)) return;
        var head = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        if (head < 0) throw new InvalidDataException("找不到 Emby Web 的 head 结束标签");
        var script = $"<script defer src=\"{source}\"></script>\n";
        Storage.Replace(path, utf8.GetBytes(html.Insert(head, script)));
    }

    public void Dispose() { }
}
