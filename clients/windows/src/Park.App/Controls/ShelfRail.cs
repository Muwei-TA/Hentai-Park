using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Park.App.Theme;
using Park.Core.Localization;
using Windows.System;
using Windows.UI.ViewManagement;

namespace Park.App.Controls;

internal sealed class ShelfRail : Grid
{
    internal ShelfRail(StackPanel items, bool wheel = false)
    {
        ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var scroll = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            HorizontalScrollMode = ScrollMode.Enabled, VerticalScrollMode = ScrollMode.Disabled,
            Content = items,
        };
        Button Step(string label, string glyph, int delta)
        {
            var button = new Button
            {
                Content = new FontIcon { Glyph = glyph, FontSize = 12, MirroredWhenRightToLeft = true },
                Padding = new Thickness(0),
                Background = ParkTheme.Current.Card,
                Foreground = ParkTheme.Current.OnSurface,
                BorderBrush = ParkTheme.Current.OutlineVariant,
                CornerRadius = new CornerRadius(16),
                Width = 32, Height = 32, VerticalAlignment = VerticalAlignment.Center,
                Visibility = Visibility.Collapsed,
            };
            ToolTipService.SetToolTip(button, label);
            AutomationProperties.SetName(button, label);
            button.Click += (_, _) =>
            {
                var next = Math.Clamp(scroll.HorizontalOffset + delta * scroll.ViewportWidth * 0.85, 0, scroll.ScrollableWidth);
                scroll.ChangeView(next, null, null, !new UISettings().AnimationsEnabled);
            };
            return button;
        }
        var previous = Step(L.Tr("上一页"), "\uE76B", -1);
        var next = Step(L.Tr("下一页"), "\uE76C", 1);
        Grid.SetColumn(scroll, 1);
        Grid.SetColumn(next, 2);
        Children.Add(previous);
        Children.Add(scroll);
        Children.Add(next);

        void Refresh()
        {
            bool overflow = ActualWidth > 0 && items.ActualWidth > ActualWidth + 1;
            previous.Visibility = next.Visibility = overflow ? Visibility.Visible : Visibility.Collapsed;
            previous.IsEnabled = scroll.HorizontalOffset > 1;
            next.IsEnabled = scroll.HorizontalOffset < scroll.ScrollableWidth - 1;
        }
        items.SizeChanged += (_, _) => Refresh();
        SizeChanged += (_, _) => Refresh();
        scroll.SizeChanged += (_, _) => Refresh();
        scroll.ViewChanged += (_, _) => Refresh();

        // 域条支持普通滚轮，作品架保留页面纵向滚动。抵达边界时将事件交还父级。
        scroll.PointerWheelChanged += (_, args) =>
        {
            if ((!wheel && !ReaderInput.Down(VirtualKey.Shift)) || ReaderInput.Down(VirtualKey.Control)) return;
            var point = args.GetCurrentPoint(scroll).Properties;
            if (point.IsHorizontalMouseWheel) return;
            var offset = Math.Clamp(scroll.HorizontalOffset - point.MouseWheelDelta, 0, scroll.ScrollableWidth);
            if (Math.Abs(offset - scroll.HorizontalOffset) > 0.5) args.Handled = scroll.ChangeView(offset, null, null, true);
        };
    }
}
