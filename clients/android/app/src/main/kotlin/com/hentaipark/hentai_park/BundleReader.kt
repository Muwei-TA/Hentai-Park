package com.hentaipark.hentai_park

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.MediaItem
import androidx.media3.datasource.FileDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.park_ffi.*
import java.io.File
import java.io.IOException

@Composable
internal fun BundleReader(store: ProgressStore, work: LibraryWork, chapter: OfflineChapter, prefs: ReaderPreferences, back: () -> Unit) {
    val key = remember(work.source, work.workId, chapter.id) { ChapterKey(work.source, work.workId, chapter.id) }
    var contents by remember(key) { mutableStateOf<BundleContents?>(null) }
    var error by remember(key) { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var folder by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(key, retry) {
        error = null
        try { contents = withContext(Dispatchers.IO) { store.offlineBundle(key) } }
        catch (e: StorageException) { error = storageMessage(e) }
    }
    fun up() {
        if (selected != null) selected = null
        else if (folder != null) folder = contents?.entries?.find { it.id == folder }?.parent
        else back()
    }
    BackHandler(selected != null || folder != null, onBack = ::up)
    Column(Modifier.fillMaxSize().systemBarsPadding()) {
        val book = contents
        val byId = remember(book) { book?.entries?.associateBy(BundleEntry::id).orEmpty() }
        val entry = byId[selected]
        val gallery = entry?.kind == "image" || (entry?.kind == "video" && book?.kind != "voice")
        if (!gallery) TextButton(onClick = ::up) { Text(prefs.tr("返回")) }
        error?.let { Failure(it, prefs::tr) { retry++ }; return@Column }
        if (book == null) { CircularProgressIndicator(); return@Column }
        if (entry != null) {
            if(book.kind=="voice" && entry.kind in setOf("audio","video")){
                val tracks=remember(book,entry.parent){voiceTracks(book.entries.filter{it.parent==entry.parent}.map{VoiceSibling(it.id,it.name,it.kind,it.subtitles)})}
                VoicePlayer(store,prefs,work.source,work.workId,work.title,tracks,entry.id,key,::up)
                return@Column
            }
            if (gallery) {
                val images = remember(book, entry.parent) {
                    book.entries.filter { it.kind in listOf("image", "video") && it.parent == entry.parent }
                }
                GalleryPager(images.indexOf(entry), images.size, prefs, ::up,
                    title = { images[it].name }, select = { selected = images[it].id },
                ) { page, settled, onZoom, onStep ->
                    if (images[page].kind == "image" || settled) {
                        BundleResource(store, key, images[page], prefs, true, onZoom, onStep)
                    }
                }
            } else {
                Text(entry.name, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp))
                BundleResource(store, key, entry, prefs, true, onShareReturn = ::up)
            }
            return@Column
        }
        val attached = remember(book) { book.blocks.mapNotNull { it.asset }.toSet() }
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text(work.title, style = MaterialTheme.typography.headlineSmall) }
            if (!book.complete) item { Text(prefs.tr("未完成")) }
            if (book.previewOnly) item { Text(prefs.tr("受限内容，仅展示原站公开预览")) }
            items(book.blocks) { block ->
                if (block.kind == "text") Text(block.text.orEmpty())
                else byId[block.asset]?.let { asset ->
                    if (asset.kind == "image") Box(Modifier.fillMaxWidth().clickable { selected = asset.id }) {
                        BundleResource(store, key, asset, prefs, false)
                    } else TextButton(onClick = { selected = asset.id }) { Text(asset.name) }
                }
            }
            items(book.entries.filter { it.id !in attached && it.parent == folder }, key = { it.id }) { asset ->
                TextButton(onClick = { if (asset.kind == "directory") folder = asset.id else selected = asset.id }) { Text(asset.name) }
            }
        }
    }
}

@Composable
private fun BundleResource(store: ProgressStore, key: ChapterKey, entry: BundleEntry, prefs: ReaderPreferences, expanded: Boolean, onZoom: (Boolean) -> Unit = {}, onStep: (Int) -> Unit = {}, onShareReturn: () -> Unit = {}) {
    var file by remember(key,entry.id) { mutableStateOf<BundleFile?>(null) }
    var bitmap by remember(key,entry.id) { mutableStateOf<Bitmap?>(null) }
    var textLines by remember(key,entry.id) { mutableStateOf<List<String>?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var failed by remember(key,entry.id) { mutableStateOf(false) }
    LaunchedEffect(key,entry.id,retry) {
        failed = false
        try {
            val result = withContext(Dispatchers.IO) {
                val asset = store.bundleFile(key,entry.id)
                val image = if (entry.kind == "image") readBitmap(asset.path) ?: throw IOException() else null
                val lines = when (entry.kind) {
                    "subtitle" -> store.offlineSubtitles(key, entry.id).map { it.text }
                    "script" -> {
                        val source = File(asset.path)
                        require(source.length() <= 2 * 1024 * 1024)
                        source.readBytes().decodeToString(throwOnInvalidSequence = true).lines()
                    }
                    else -> null
                }
                Triple(asset, image, lines)
            }
            file = result.first
            bitmap = result.second
            textLines = result.third
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    if (failed) {
        Column { Text(entry.name); Text(prefs.tr("离线文件不可用，请检查存储位置后重试"))
            TextButton(onClick = { retry++ }) { Text(prefs.tr("重试")) } }
        return
    }
    val asset = file
    if (asset == null) { CircularProgressIndicator(); return }
    bitmap?.let { image ->
        ArticleBitmap(image, entry.name, expanded, onZoom, onStep)
        return
    }
    textLines?.let { lines ->
        SelectionContainer {
            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(lines) { Text(it) }
            }
        }
        return
    }
    if (entry.kind == "audio" || entry.kind == "video") {
        BundlePlayback(asset)
    } else {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var exportFailed by remember { mutableStateOf(false) }
        val chooser = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { onShareReturn() }
        val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { target ->
            if (target != null) scope.launch {
                try { withContext(Dispatchers.IO) {
                    val checked = store.bundleFile(key,entry.id)
                    context.contentResolver.openOutputStream(target,"wt")?.use { out -> File(checked.path).inputStream().use { it.copyTo(out) } } ?: throw IOException()
                }; exportFailed = false } catch (e: CancellationException) { throw e } catch (_: Exception) { exportFailed = true }
            }
        }
        TextButton(onClick = {
            scope.launch {
                try {
                    val uri = withContext(Dispatchers.IO) { ExportFileProvider.grantBundle(context,store,key,entry) }
                    val send = Intent(Intent.ACTION_SEND).setType(context.contentResolver.getType(uri))
                        .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    chooser.launch(Intent.createChooser(send, prefs.tr("分享")))
                    exportFailed = false
                } catch (e: CancellationException) { throw e } catch (_: Exception) { exportFailed = true }
            }
        }) { Text(prefs.tr("分享")) }
        TextButton(onClick = { picker.launch(entry.name) }) { Text(prefs.tr("导出")) }
        if (exportFailed) Text(prefs.tr("导出失败，请重试"))
    }
}

@Composable
internal fun ArticleBitmap(image: Bitmap, description: String, expanded: Boolean, onZoom: (Boolean) -> Unit = {}, onStep: (Int) -> Unit = {}, maxScale:Float=8f) {
    if (!expanded) {
        Image(image.asImageBitmap(), description, Modifier.fillMaxWidth().aspectRatio(image.width.toFloat() / image.height))
    } else {
        var zoom by remember(image) { mutableFloatStateOf(1f) }
        var pan by remember(image) { mutableStateOf(Offset.Zero) }
        var focalPoint by remember(image) { mutableStateOf(Offset.Zero) }
        var size by remember { mutableStateOf(IntSize.Zero) }
        val zoomChanged by rememberUpdatedState(onZoom)
        fun fit() = minOf(size.width.toFloat() / image.width, size.height.toFloat() / image.height)
        // 以实际显示的图像为界，避免横图放大后仍能把画面拖进上下留白。
        fun bounds(scale: Float): Offset {
            val ratio = fit() * scale
            return Offset(
                (image.width * ratio - size.width).coerceAtLeast(0f) / 2f,
                (image.height * ratio - size.height).coerceAtLeast(0f) / 2f,
            )
        }
        fun transformTo(target: Float, focal: Offset, drag: Offset = Offset.Zero) {
            val scale = target.coerceIn(1f, maxScale)
            val limit = bounds(scale)
            val offset = (pan - focal) * (scale / zoom) + focal + drag
            pan = if (scale == 1f) Offset.Zero else Offset(
                offset.x.coerceIn(-limit.x, limit.x),
                offset.y.coerceIn(-limit.y, limit.y),
            )
            if ((scale > 1f) != (zoom > 1f)) zoomChanged(scale > 1f)
            zoom = scale
        }
        val rtl=androidx.compose.ui.platform.LocalLayoutDirection.current==LayoutDirection.Rtl
        val turn by rememberUpdatedState(onStep)
        val transform = rememberTransformableState { factor, drag, _ ->
            transformTo(zoom * factor, focalPoint, drag)
        }
        Box(Modifier.fillMaxSize().clipToBounds(), contentAlignment = Alignment.Center) {
            Image(image.asImageBitmap(), description, Modifier.fillMaxSize()
                .pointerInput(image,rtl) {
                    awaitEachGesture {
                        val down=awaitFirstDown(requireUnconsumed=false, pass=PointerEventPass.Initial)
                        val initialZoom=zoom
                        val initialPan=pan.x
                        var multi=false
                        var end=down.position
                        do {
                            val event=awaitPointerEvent(PointerEventPass.Initial)
                            multi=multi || event.changes.size>1
                            if (multi) {
                                val centroid = event.calculateCentroid(useCurrent = false)
                                if (centroid.isSpecified) focalPoint = centroid - Offset(size.width / 2f, size.height / 2f)
                            }
                            event.changes.find{it.id==down.id}?.let{end=it.position}
                        } while(event.changes.any{it.pressed})
                        val delta=end-down.position
                        val room=bounds(initialZoom).x + if(delta.x>0) -initialPan else initialPan
                        if(initialZoom>1f && !multi && kotlin.math.abs(delta.x)>kotlin.math.abs(delta.y)
                            && kotlin.math.abs(delta.x)-room>=48.dp.toPx()){
                            turn(if((delta.x<0)!=rtl) 1 else -1)
                        }
                    }
                }
                .pointerInput(image, maxScale) {
                    detectTapGestures(onDoubleTap = { position ->
                        val fillWidth = size.width / (image.width * fit()).coerceAtLeast(1f)
                        transformTo(if (zoom > 1f) 1f else maxOf(2f, fillWidth),
                            position - Offset(size.width / 2f, size.height / 2f))
                    })
                }
                .onSizeChanged {
                    size = it
                    transformTo(zoom, Offset.Zero)
                }
                .transformable(state = transform, canPan = { zoom > 1f })
                .graphicsLayer { scaleX = zoom; scaleY = zoom; translationX = pan.x; translationY = pan.y })
        }
    }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
internal fun BundlePlayback(asset: BundleFile) {
    val context = LocalContext.current
    val player = remember(asset) {
        createParkPlayer(context).apply {
            setMediaSource(offlineMediaSource(context,asset))
            prepare()
            playWhenReady = true
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(player,lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) player.pause() }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); player.release() }
    }
    AndroidView(
        factory = { android.view.LayoutInflater.from(it).inflate(R.layout.offline_player, null) as PlayerView },
        update = { it.player = player },
        onRelease = { it.player = null },
        modifier = Modifier.fillMaxWidth().aspectRatio(16f/9f)
    )
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal fun offlineMediaSource(context:android.content.Context, asset:BundleFile):androidx.media3.exoplayer.source.MediaSource {
    val allowed=(asset.resources+asset.path).toHashSet()
    val data=ResolvingDataSource.Factory(FileDataSource.Factory()){spec->
        val path=spec.uri.path
        if (spec.uri.scheme!="file" || !spec.uri.authority.isNullOrEmpty() || path==null || File(path).canonicalPath !in allowed) throw IOException()
        spec
    }
    return DefaultMediaSourceFactory(context).setDataSourceFactory(data)
        .createMediaSource(MediaItem.fromUri(Uri.fromFile(File(asset.path))))
}
