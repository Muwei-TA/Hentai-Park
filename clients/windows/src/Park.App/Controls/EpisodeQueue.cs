using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Park.App.Theme;
using Park.Core.Localization;
using Park.Core.Models;

namespace Park.App.Controls;

/// <summary>选集列表必须直接获得有限高度，避免外层 ScrollViewer 使全部剧集同时实例化。</summary>
internal sealed class EpisodeQueue : Grid
{
    private readonly int count;
    private readonly TextBlock heading = ParkKit.SerifHeader("", 17);
    private readonly ListView list = new()
    {
        DisplayMemberPath = nameof(ChapterInfo.Title),
        SelectionMode = ListViewSelectionMode.None,
        IsItemClickEnabled = true,
    };

    internal EpisodeQueue(IReadOnlyList<ChapterInfo> episodes, string playingId, Func<ChapterInfo, Task> switchTo)
    {
        count = episodes.Count;
        var c = ParkTheme.Current;
        Background = c.Card;
        CornerRadius = new CornerRadius(12);
        Padding = new Thickness(8, 12, 8, 8);
        RowSpacing = 8;
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        heading.Margin = new Thickness(8, 0, 8, 0);
        Children.Add(heading);
        Grid.SetRow(list, 1);
        Children.Add(list);
        RefreshLabels();

        list.ContainerContentChanging += (_, args) =>
        {
            if (args.InRecycleQueue || args.Item is not ChapterInfo episode) return;
            var row = args.ItemContainer;
            var active = playingId == episode.Id;
            row.Background = active ? c.SecondaryContainer : c.Card;
            row.Foreground = active ? c.OnSecondaryContainer : c.OnSurface;
            row.FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal;
            row.CornerRadius = new CornerRadius(6);
            ToolTipService.SetToolTip(row, episode.Title);
            AutomationProperties.SetName(row, active ? $"{L.Tr("播放")} · {episode.Title}" : episode.Title);
        };
        bool changing = false;
        list.ItemClick += async (_, args) =>
        {
            if (changing || args.ClickedItem is not ChapterInfo next || next.Id == playingId) return;
            changing = true;
            try { await switchTo(next); }
            finally { changing = false; }
        };
        list.ItemsSource = episodes;
        if (episodes.FirstOrDefault(ep => ep.Id == playingId) is { } current)
            list.Loaded += (_, _) => list.ScrollIntoView(current);
    }

    internal void RefreshLabels()
    {
        heading.Text = L.Tr("选集 · {count}", new Dictionary<string, object?> { ["count"] = count });
        AutomationProperties.SetName(list, heading.Text);
    }
}
