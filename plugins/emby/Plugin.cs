using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;

namespace Emby.Wrapped;

public sealed class Plugin : BasePlugin, IHasWebPages
{
    public override string Name => "Emby Wrapped";
    public override string Description => "年度观影报告与年度资源包管理";
    public override Guid Id => new("6468377f-772c-4121-b5a2-00b2bb69a1cb");

    public IEnumerable<PluginPageInfo> GetPages()
    {
        yield return new PluginPageInfo
        {
            Name = "EmbyWrappedAdmin", DisplayName = Name, EmbeddedResourcePath = "Emby.Wrapped.menu.html",
            EnableInMainMenu = true, IsMainConfigPage = true, MenuIcon = "movie"
        };
        yield return new PluginPageInfo
        {
            Name = "EmbyWrappedAdminJs", EmbeddedResourcePath = "Emby.Wrapped.menu.js", IsMainConfigPage = false
        };
        // Keep old bookmarks and cached Emby Web navigation entries working after an upgrade.
        yield return new PluginPageInfo
        {
            Name = "EmbyWrapped", EmbeddedResourcePath = "Emby.Wrapped.menu.html", IsMainConfigPage = false
        };
        yield return new PluginPageInfo
        {
            Name = "EmbyWrappedSettings", EmbeddedResourcePath = "Emby.Wrapped.menu.js", IsMainConfigPage = false
        };
    }
}
