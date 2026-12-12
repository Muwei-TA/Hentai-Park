using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Windows.Foundation;

namespace Park.App.Controls;

/// <summary>根据控件实测宽度换行，让窄窗和大字号保留完整的操作与键盘顺序。</summary>
internal sealed class ToolbarRow : Panel
{
    private const double Gap = 8;

    protected override Size MeasureOverride(Size availableSize)
    {
        foreach (var child in Children)
            child.Measure(new Size(availableSize.Width, double.PositiveInfinity));
        return Layout(availableSize.Width, arrange: false);
    }

    protected override Size ArrangeOverride(Size finalSize)
    {
        Layout(finalSize.Width, arrange: true);
        return finalSize;
    }

    private Size Layout(double width, bool arrange)
    {
        double x = 0, y = 0, lineHeight = 0, used = 0;
        foreach (var child in Children)
        {
            if (child.Visibility == Visibility.Collapsed) continue;
            var size = child.DesiredSize;
            if (x > 0 && x + size.Width > width)
            {
                x = 0;
                y += lineHeight + Gap;
                lineHeight = 0;
            }
            if (arrange) child.Arrange(new Rect(x, y, Math.Min(width, size.Width), size.Height));
            lineHeight = Math.Max(lineHeight, size.Height);
            used = Math.Max(used, x + size.Width);
            x += size.Width + Gap;
        }
        return new Size(Math.Min(used, width), y + lineHeight);
    }
}
