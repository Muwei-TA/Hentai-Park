using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Windows.Foundation;

namespace Park.App.Controls;

/// <summary>漫画跨页与文章大图使用相同的适屏、触摸缩放和焦点双击行为。</summary>
internal static class ImageViewport
{
    internal static ScrollViewer Create(FrameworkElement content)
    {
        var viewport = new ScrollViewer
        {
            Content = content, ZoomMode = ZoomMode.Enabled, MinZoomFactor = 1, MaxZoomFactor = 4,
            HorizontalScrollMode = ScrollMode.Auto, VerticalScrollMode = ScrollMode.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Hidden, VerticalScrollBarVisibility = ScrollBarVisibility.Hidden,
        };
        viewport.SizeChanged += (_, size) =>
        {
            content.Width = size.NewSize.Width;
            content.Height = size.NewSize.Height;
        };
        return viewport;
    }

    internal static void ToggleZoom(this ScrollViewer viewport, Point point)
    {
        float zoom = viewport.ZoomFactor > 1.01f ? 1f : 2f;
        double scale = zoom / viewport.ZoomFactor;
        viewport.ChangeView((viewport.HorizontalOffset + point.X) * scale - point.X,
            (viewport.VerticalOffset + point.Y) * scale - point.Y, zoom, true);
    }
}
