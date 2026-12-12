using Microsoft.UI.Input;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Park.Core.Localization;
using Windows.System;
using Windows.UI.Core;

namespace Park.App.Controls;

internal static class ReaderInput
{
    internal static bool Down(VirtualKey key) =>
        InputKeyboardSource.GetKeyStateForCurrentThread(key).HasFlag(CoreVirtualKeyStates.Down);

    internal static bool IsShortcut(KeyRoutedEventArgs args, bool allowShiftSpace = false)
    {
        if (args.Handled || Down(VirtualKey.Control) || Down(VirtualKey.Menu) ||
            Down(VirtualKey.LeftWindows) || Down(VirtualKey.RightWindows) ||
            (Down(VirtualKey.Shift) && !(allowShiftSpace && args.Key == VirtualKey.Space))) return false;

        for (var node = args.OriginalSource as DependencyObject; node != null; node = VisualTreeHelper.GetParent(node))
        {
            if (node is ButtonBase or Slider or ComboBox or TextBox or PasswordBox or ScrollBar or ToggleSwitch or MenuFlyoutItemBase
                or ListView { IsItemClickEnabled: true })
                return false;
        }
        return true;
    }

    internal static Slider PageSlider(int count, Func<int> current, Action<int> seek)
    {
        var slider = new Slider
        {
            Header = L.Tr("阅读进度"), Minimum = 1, Maximum = count, Value = current() + 1,
            StepFrequency = 1, SmallChange = 1, LargeChange = 1, Width = 260,
        };

        // 拖动时用系统滑块气泡预览。松手才加载目标页，键盘和辅助功能仍可立即翻页。
        uint? pointer = null;
        bool queued = false;
        void Commit()
        {
            if (!slider.IsLoaded || pointer.HasValue) return;
            var index = (int)Math.Round(slider.Value) - 1;
            if (index != current()) seek(index);
        }
        slider.ValueChanged += (_, _) =>
        {
            if (pointer.HasValue || queued) return;
            // 点击轨道时 ValueChanged 可能先于冒泡的 PointerPressed。
            queued = slider.DispatcherQueue.TryEnqueue(() => { queued = false; Commit(); });
        };
        slider.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, args) =>
        {
            if (args.GetCurrentPoint(slider).Properties.IsLeftButtonPressed) pointer ??= args.Pointer.PointerId;
        }), true);
        slider.AddHandler(UIElement.PointerReleasedEvent, new PointerEventHandler((_, args) =>
        {
            if (pointer != args.Pointer.PointerId) return;
            pointer = null;
            Commit();
        }), true);
        void Cancel(uint id)
        {
            if (pointer != id) return;
            slider.Value = current() + 1;
            pointer = null;
        }
        slider.AddHandler(UIElement.PointerCanceledEvent, new PointerEventHandler((_, args) => Cancel(args.Pointer.PointerId)), true);
        slider.AddHandler(UIElement.PointerCaptureLostEvent, new PointerEventHandler((_, args) =>
        {
            // 正常松手时控件会先释放捕获，等本次 PointerReleased 处理完再判断。
            var id = args.Pointer.PointerId;
            slider.DispatcherQueue.TryEnqueue(() => Cancel(id));
        }), true);
        return slider;
    }
}
