using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Park.App.Services;
using Park.App.Theme;
using Park.Core.Localization;
using Park.Core.Models;
using Windows.System;

namespace Park.App.Controls;

/// <summary>正文只取进入视口的图片。大图与正文共用解码结果，不重复请求同一张图。</summary>
internal sealed class ArticleGallery(Grid host, ScrollViewer article, SourceManifest? source)
{
    private sealed record Photo(Button Button, Image Image, Func<Task> Load, Action Cancel);
    private readonly List<Photo> photos = new();

    internal FrameworkElement Add(string url)
    {
        var colors = ParkTheme.Current;
        var image = new Image { Stretch = Stretch.Uniform };
        var note = new TextBlock
        {
            Text = L.Tr("加载中…"), Foreground = colors.OnSurfaceVariant, TextWrapping = TextWrapping.Wrap,
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
        };
        var frame = new Grid { MinHeight = 112, MaxHeight = 680, Children = { image, note } };
        var button = new Button
        {
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            CornerRadius = new CornerRadius(12), Background = colors.Card, Padding = new Thickness(0), Content = frame,
        };
        AutomationProperties.SetName(button, L.Tr("查看图片"));
        ToolTipService.SetToolTip(button, L.Tr("查看图片"));
        bool visible = false, failed = false;
        CancellationTokenSource? request = null;
        Task? pending = null;
        async Task LoadAsync()
        {
            using var own = new CancellationTokenSource();
            request = own;
            failed = false;
            note.Text = L.Tr("加载中…");
            try
            {
                var bytes = await AppHost.Instance.Images.FetchImageBytesAsync(source, url, ct: own.Token);
                own.Token.ThrowIfCancellationRequested();
                var decoded = await PrivatePreview.Decode(bytes, false, null, own.Token);
                own.Token.ThrowIfCancellationRequested();
                image.Source = decoded;
                note.Visibility = Visibility.Collapsed;
                AutomationProperties.SetName(button, L.Tr("查看图片"));
            }
            catch (Exception) when (own.IsCancellationRequested) { }
            catch
            {
                failed = true;
                note.Text = L.Tr("图片加载失败，点击重试");
                AutomationProperties.SetName(button, note.Text);
            }
            finally { if (ReferenceEquals(request, own)) request = null; }
        }
        Task Load()
        {
            if (image.Source is not null) return Task.CompletedTask;
            if (pending is not { IsCompleted: false }) pending = LoadAsync();
            return pending;
        }
        void Cancel()
        {
            request?.Cancel();
            pending = null;
        }
        var photo = new Photo(button, image, Load, Cancel);
        photos.Add(photo);
        void Start() { if (visible && button.IsLoaded && !failed && article.IsEnabled) _ = Load(); }
        button.EffectiveViewportChanged += (_, args) =>
        {
            var rect = args.EffectiveViewport;
            visible = rect.Height > 0 && rect.Width > 0 && rect.Bottom > 0 && rect.Top < button.ActualHeight &&
                rect.Right > 0 && rect.Left < button.ActualWidth;
            Start();
        };
        button.Loaded += (_, _) => Start();
        button.IsEnabledChanged += (_, _) => Start();
        button.Unloaded += (_, _) => Cancel();
        button.Click += async (_, _) =>
        {
            if (image.Source is null) await Load();
            else Open(photo);
        };
        return button;
    }

    private void Open(Photo origin)
    {
        var layer = new Grid { Background = ParkTheme.Current.Workspace, IsTabStop = true, RowSpacing = 8 };
        layer.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        layer.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var image = new Image { Stretch = Stretch.Uniform };
        var viewport = ImageViewport.Create(image);
        viewport.DoubleTapped += (_, args) => { viewport.ToggleZoom(args.GetPosition(viewport)); args.Handled = true; };
        var tools = new ToolbarRow { HorizontalAlignment = HorizontalAlignment.Center };
        var previous = ParkKit.TonalButton(L.Tr("上一页"));
        var next = ParkKit.TonalButton(L.Tr("下一页"));
        var counter = new TextBlock { Foreground = ParkTheme.Current.OnSurface, FontFamily = ParkTheme.MonoFont, Margin = new Thickness(4, 7, 4, 0) };
        var state = ParkKit.TonalButton(L.Tr("加载中…"));
        state.HorizontalAlignment = HorizontalAlignment.Center;
        state.VerticalAlignment = VerticalAlignment.Center;
        var close = ParkKit.TonalButton(L.Tr("关闭"), "\uE711");
        tools.Children.Add(previous);
        tools.Children.Add(counter);
        tools.Children.Add(next);
        tools.Children.Add(ParkKit.TonalButton("1× / 2×", onClick: () =>
            viewport.ToggleZoom(new Windows.Foundation.Point(viewport.ActualWidth / 2, viewport.ActualHeight / 2))));
        tools.Children.Add(close);
        Grid.SetRow(tools, 1);
        layer.Children.Add(viewport);
        layer.Children.Add(state);
        layer.Children.Add(tools);

        int index = photos.IndexOf(origin), generation = 0;
        async Task Show(int target)
        {
            if (target < 0 || target >= photos.Count) return;
            if (index != target) photos[index].Cancel();
            var version = ++generation;
            index = target;
            previous.IsEnabled = index > 0;
            next.IsEnabled = index + 1 < photos.Count;
            counter.Text = $"{index + 1} / {photos.Count}";
            image.Source = null;
            viewport.ChangeView(0, 0, 1f, true);
            state.Visibility = Visibility.Visible;
            state.IsEnabled = false;
            ParkKit.SetTonalButtonLabel(state, L.Tr("加载中…"));
            var photo = photos[index];
            await photo.Load();
            if (version != generation) return;
            image.Source = photo.Image.Source;
            state.Visibility = image.Source is null ? Visibility.Visible : Visibility.Collapsed;
            state.IsEnabled = true;
            ParkKit.SetTonalButtonLabel(state, L.Tr("图片加载失败，点击重试"));
        }
        void Close()
        {
            generation++;
            photos[index].Cancel();
            host.Children.Remove(layer);
            article.IsEnabled = true;
            origin.Button.Focus(FocusState.Programmatic);
        }
        close.Click += (_, _) => Close();
        state.Click += async (_, _) => await Show(index);
        previous.Click += async (_, _) => await Show(index - 1);
        next.Click += async (_, _) => await Show(index + 1);
        layer.PreviewKeyDown += (sender, args) =>
        {
            if (args.Key == VirtualKey.Escape) Close();
            else if (!ReaderInput.IsShortcut(args)) return;
            else if (args.Key == VirtualKey.Left) _ = Show(index - 1);
            else if (args.Key == VirtualKey.Right) _ = Show(index + 1);
            else return;
            args.Handled = true;
        };
        article.IsEnabled = false;
        layer.Loaded += (_, _) => layer.Focus(FocusState.Programmatic);
        host.Children.Add(layer);
        _ = Show(index);
    }
}
