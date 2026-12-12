using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Park.App.Theme;
using Park.Core.Localization;
using Park.Core.Models;

namespace Park.App.Controls;

/// <summary>条漫的回收容器与分页画布共用同一取图、取消和原位重试逻辑。</summary>
internal sealed class ComicPageView : Grid
{
    private readonly Image image = new() { Stretch = Stretch.Uniform };
    private readonly Func<ChapterPage, CancellationToken, Task<ImageSource>> decode;
    private readonly Func<ChapterPage, MenuFlyout> menu;
    private readonly CancellationToken lifetime;
    private readonly bool offline;
    private ChapterPage? page;
    private CancellationTokenSource? pending;
    private Button? retry;

    internal ComicPageView(Func<ChapterPage, CancellationToken, Task<ImageSource>> decode,
        Func<ChapterPage, MenuFlyout> menu, CancellationToken lifetime, bool offline)
    {
        this.decode = decode;
        this.menu = menu;
        this.lifetime = lifetime;
        this.offline = offline;
        Children.Add(image);
        Loaded += (_, _) => _ = LoadAsync();
        Unloaded += (_, _) => Release();
    }

    internal void Bind(ChapterPage? next)
    {
        Release();
        ContextFlyout?.Hide();
        page = next;
        ContextFlyout = next is null ? null : menu(next);
        if (next is null) return;
        AutomationProperties.SetName(image, L.Tr("第 {value0} 页", new Dictionary<string, object?> { ["value0"] = next.Index + 1 }));
        if (IsLoaded) _ = LoadAsync();
    }

    private void Release()
    {
        pending?.Cancel();
        pending = null;
        image.Source = null;
        if (retry is not null) retry.Visibility = Visibility.Collapsed;
    }

    private async Task LoadAsync()
    {
        if (page is not { } current || lifetime.IsCancellationRequested || pending is not null || image.Source is not null) return;
        using var request = CancellationTokenSource.CreateLinkedTokenSource(lifetime);
        pending = request;
        if (retry is not null) retry.Visibility = Visibility.Collapsed;
        try
        {
            var source = await decode(current, request.Token);
            request.Token.ThrowIfCancellationRequested();
            image.Source = source;
        }
        catch (Exception) when (request.IsCancellationRequested) { }
        catch (Exception)
        {
            if (retry is null)
            {
                retry = new Button
                {
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                    Background = ParkTheme.Current.Card,
                    Foreground = ParkTheme.Current.OnSurface,
                    CornerRadius = new CornerRadius(12),
                    Padding = new Thickness(16, 10, 16, 10),
                    Content = new TextBlock
                    {
                        TextWrapping = TextWrapping.Wrap,
                        Text = offline ? L.Tr("离线文件不可用，请检查存储位置后重试") + " · " + L.Tr("重试") : L.Tr("加载失败，点击重试"),
                    },
                };
                retry.Click += async (_, _) => await LoadAsync();
                Children.Add(retry);
            }
            retry.Visibility = Visibility.Visible;
        }
        finally
        {
            if (ReferenceEquals(pending, request)) pending = null;
        }
    }
}
