using System.Collections.ObjectModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Markup;
using Park.Core.Models;

namespace Park.App.Controls;

/// <summary>分页只追加数据。由 WinUI 按需创建含封面和上下文菜单的卡片，滚动回收时释放。</summary>
internal sealed class WorkResults
{
    private readonly ObservableCollection<WorkItem> rows = new();
    private readonly Func<WorkItem, FrameworkElement> create;
    internal ListViewBase View { get; }
    internal bool IsList => View is ListView;

    internal WorkResults(bool list, Func<WorkItem, FrameworkElement> create)
    {
        this.create = create;
        View = list ? new ListView() : new GridView();
        View.SelectionMode = ListViewSelectionMode.None;
        View.IsItemClickEnabled = false;
        View.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        View.Padding = new Thickness(0, 4, 0, 28);
        View.ItemTemplate = (DataTemplate)XamlReader.Load("""
            <DataTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation">
                <Border Margin="0,4,0,4" />
            </DataTemplate>
            """);
        View.ContainerContentChanging += Bind;
        View.ItemsSource = rows;
    }

    internal void Update(IReadOnlyList<WorkItem> visible, FrameworkElement? footer)
    {
        // 筛选或屏蔽规则改动时清理旧行，普通追加保留现有卡片、滚动位置与焦点。
        if (visible.Count < rows.Count) rows.Clear();
        for (var i = 0; i < rows.Count; i++)
        {
            if (ReferenceEquals(visible[i], rows[i])) continue;
            rows.Clear();
            break;
        }
        for (var i = rows.Count; i < visible.Count; i++) rows.Add(visible[i]);
        View.Footer = footer;
    }

    private void Bind(ListViewBase sender, ContainerContentChangingEventArgs args)
    {
        if (args.ItemContainer.ContentTemplateRoot is not Border host)
        {
            if (!args.InRecycleQueue && args.Phase == 0) args.RegisterUpdateCallback(Bind);
            return;
        }
        args.ItemContainer.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        host.Child = !args.InRecycleQueue && args.Item is WorkItem work ? create(work) : null;
        args.Handled = true;
    }
}
