import SwiftUI
import ParkCore

@MainActor struct ArticleBody: View {
  let session: ProgressSession
  let library: SourceLibrary
  let site: String
  let title: String
  let blocks: [SiteArticleBlock]
  let tr: (String) -> String
  let select: (Int) -> Void

  var body: some View {
    ForEach(blocks.indices, id: \.self) { index in
      switch blocks[index] {
      case .text(let text): Text(text)
      case .image(let address):
        ArticlePicture(session: session, library: library, site: site, address: address,
          title: title, maximum: 1200, tr: tr, open: { select(index) })
      case .video(_, let preview):
        if let preview, !preview.isEmpty {
          ArticlePicture(session: session, library: library, site: site, address: preview,
            title: title, maximum: 1200, tr: tr, open: { select(index) })
        }
        Button { select(index) } label: { Label(tr("播放"), systemImage: "play.fill") }
      }
    }
  }
}

@MainActor struct ArticleGallery: View {
  let session: ProgressSession
  let library: SourceLibrary
  let site: String
  let work: SiteWork
  let blocks: [SiteArticleBlock]
  let selection: Int
  let tr: (String) -> String
  let select: (Int?) -> Void
  private var media: [Int] { blocks.indices.filter { blocks[$0].isMedia } }

  private func stepButton(_ delta: Int, position: Int, items: [Int]) -> some View {
    let previous = delta < 0
    let target = position + delta
    return Button {
      guard items.indices.contains(target) else { return }
      select(items[target])
    } label: {
      Label(tr(previous ? "上一页" : "下一页"), systemImage: previous ? "chevron.backward" : "chevron.forward")
        .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
    }.disabled(!items.indices.contains(target))
  }

  var body: some View {
    let items = media
    VStack(spacing: 0) {
      HStack {
        Button { select(nil) } label: {
          Label(tr("返回"), systemImage: "chevron.backward")
            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
        }
        Spacer(minLength: 0)
        if let position = items.firstIndex(of: selection) {
          stepButton(-1, position: position, items: items)
          Text("\(position + 1) / \(items.count)").monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
          stepButton(1, position: position, items: items)
        }
      }
      .buttonStyle(.borderless)
      .padding(.horizontal, 12).padding(.vertical, 2)
      .background(.regularMaterial)
      #if os(iOS)
        TabView(selection: Binding(get: { selection }, set: { select($0) })) {
          ForEach(items, id: \.self) { index in
            Group {
              if selection == index { content(index) } else { Color.clear }
            }.tag(index)
          }
        }.tabViewStyle(.page(indexDisplayMode: .never))
      #else
        content(selection)
      #endif
    }
  }

  @ViewBuilder private func content(_ index: Int) -> some View {
    switch blocks[index] {
    case .image(let address):
      ArticlePicture(session: session, library: library, site: site, address: address,
        title: work.title, maximum: 4096, tr: tr, fullScreen: true).id(index)
    case .video(let id, _):
      MovieReader(key: ChapterKey(source: site, workId: work.id, chapterId: id),
        title: work.title, incognito: true, showBack: false, tr: tr, back: { select(nil) },
        library: library).id(index)
    case .text: EmptyView()
    }
  }
}

@MainActor struct ArticlePicture: View {
  let session: ProgressSession
  let library: SourceLibrary
  let site: String
  let address: String
  let title: String
  let maximum: Int
  let tr: (String) -> String
  var fullScreen = false
  var open: (() -> Void)? = nil
  var openFailedImage: (() -> Void)? = nil
  @State private var pixels: CGImage?
  @State private var failed = false
  @State private var retry = 0

  var body: some View {
    Group {
      if let pixels {
        if fullScreen {
          MagnifiableImage(image: pixels, label: title, tr: tr)
        } else {
          let image = Image(decorative: pixels, scale: 1).resizable().scaledToFit().accessibilityLabel(title)
          if let open { Button(action: open) { image }.buttonStyle(.plain) } else { image }
        }
      } else if failed {
        Button(tr("重试")) { retry += 1 }
        if let openFailedImage { Button(tr("查看图片"), action: openFailedImage) }
      } else { ProgressView() }
    }.task(id: retry) {
      do {
        failed = false
        let resource = try await session.siteImage(library, site: site, address: address)
        try Task.checkCancellation()
        let image = try await decodedPage(resource, maxSize: maximum)
        try Task.checkCancellation()
        pixels = image
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}
