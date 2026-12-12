using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Park.App.Controls;
using Park.App.Services;
using Park.App.Theme;
using Park.Core.Configuration;
using Park.Core.Localization;

namespace Park.App.Views;

internal static class DiscoveryFeed
{
    internal static FrameworkElement Create(string source, WorkNavigationCallbacks actions, DiscoveryTitles titles, List<Action> reload)
    {
        var shelf = new StackPanel { MinHeight = 36, Spacing = 8 };
        var results = new Border();
        var status = new TextBlock { Foreground = ParkTheme.Current.OnSurfaceVariant, TextWrapping = TextWrapping.Wrap };
        var feedback = new ToolbarRow { Visibility = Visibility.Collapsed };
        feedback.Children.Add(status);
        var retry = ParkKit.TonalButton(L.Tr("重试"), "\uE72C");
        feedback.Children.Add(retry);
        shelf.Children.Add(results);
        shelf.Children.Add(feedback);

        CancellationTokenSource? pending = null;
        bool visible = false, loaded = false;
        async Task Load()
        {
            if (pending is not null || !shelf.IsLoaded || !visible ||
                AppSettings.Instance.DataSavingMode || !AppSettings.Instance.ShowsHomeWorks(source)) return;
            using var request = new CancellationTokenSource();
            pending = request;
            loaded = true;
            status.Text = L.Tr("加载中…");
            retry.Visibility = Visibility.Collapsed;
            feedback.Visibility = results.Child is null ? Visibility.Visible : Visibility.Collapsed;
            try
            {
                var page = await AppHost.Instance.Sources.FetchFeedAsync(source, ct: request.Token);
                if (request.IsCancellationRequested) return;
                var cards = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
                foreach (var work in page.Items.Where(w => !AppHost.Instance.CurrentBlockEngine.IsBlocked(w)).Take(12))
                    cards.Children.Add(WorkCardBuilder.CreateCard(work, actions, bindTitle: titles.Bind, shelf: true));
                results.Child = cards.Children.Count == 0 ? new TextBlock { Text = L.Tr("没有结果") } : new ShelfRail(cards);
                feedback.Visibility = Visibility.Collapsed;
            }
            catch (Exception) when (request.IsCancellationRequested) { }
            catch
            {
                // 手动刷新失败时保留当前页和横向滚动位置，切走页面后不沿用旧结果。
                status.Text = L.Tr("加载失败");
                feedback.Visibility = retry.Visibility = Visibility.Visible;
            }
            finally { if (pending == request) pending = null; }
        }
        retry.Click += async (_, _) => await Load();
        void Refresh() { if (visible) _ = Load(); else loaded = false; }
        shelf.EffectiveViewportChanged += (sender, e) =>
        {
            var rect = e.EffectiveViewport;
            visible = rect.Width > 0 && rect.Height > 0 && rect.Bottom > 0 && rect.Right > 0 &&
                rect.Top < shelf.ActualHeight && rect.Left < shelf.ActualWidth;
            if (visible && !loaded) _ = Load();
        };
        shelf.Loaded += (_, _) => { reload.Add(Refresh); if (visible && !loaded) _ = Load(); };
        shelf.Unloaded += (_, _) =>
        {
            reload.Remove(Refresh);
            pending?.Cancel();
            pending = null;
            loaded = false;
            results.Child = null;
        };
        return shelf;
    }
}
