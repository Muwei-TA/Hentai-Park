package com.hentaipark.hentai_park

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** 在线帖子和离线附件共用导航。只在松开滑块时跳页，跳过中间资源的加载。 */
@Composable
internal fun GalleryPager(
    initial: Int,
    count: Int,
    prefs: ReaderPreferences,
    back: () -> Unit,
    title: (Int) -> String,
    select: (Int) -> Unit,
    content: @Composable (Int, Boolean, (Boolean) -> Unit, (Int) -> Unit) -> Unit,
) {
    if (count == 0) return
    val pager = rememberPagerState(initialPage = initial.coerceIn(0, count - 1)) { count }
    val scope = rememberCoroutineScope()
    val page = pager.currentPage.coerceIn(0, count - 1)
    val zoomed = remember { mutableStateMapOf<Int, Boolean>() }
    var seeking by remember(count) { mutableStateOf(false) }
    var dragging by remember(count, seeking) { mutableStateOf<Float?>(null) }
    val value = dragging ?: page.toFloat()
    val label = "${Math.round(value) + 1} / $count"
    val description = prefs.tr("阅读进度")
    LaunchedEffect(page) { select(page) }
    fun step(delta: Int) {
        val target = page + delta
        if (target in 0 until count) scope.launch { pager.animateScrollToPage(target) }
    }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = ParkGap.xs, end = ParkGap.m),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ParkGap.s),
        ) {
            IconButton(onClick = back) { Icon(painterResource(R.drawable.back_action), prefs.tr("返回")) }
            Text(title(page), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.titleMedium, fontFamily = FontFamily.Serif)
            if (count > 1) FilledTonalButton(
                onClick = { seeking = !seeking },
                contentPadding = PaddingValues(horizontal = ParkGap.m),
            ) {
                Text(label, style = MaterialTheme.typography.labelLarge.copy(textDirection = TextDirection.Ltr))
                Icon(painterResource(R.drawable.dropdown_arrow), description,
                    Modifier.size(18.dp).rotate(if (seeking) 180f else 0f))
            }
        }
        if (seeking) {
            Row(Modifier.fillMaxWidth().padding(horizontal = ParkGap.xs), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { step(-1) }, enabled = page > 0) {
                    Icon(painterResource(R.drawable.previous_chapter), prefs.tr("上一页"))
                }
                Slider(
                    value = value,
                    onValueChange = { dragging = it },
                    valueRange = 0f..(count - 1).toFloat(),
                    modifier = Modifier.weight(1f).semantics {
                        contentDescription = description
                        stateDescription = label
                    },
                    onValueChangeFinished = {
                        val target = Math.round(dragging ?: page.toFloat())
                        dragging = null
                        if (target != page) scope.launch { pager.scrollToPage(target) }
                    },
                )
                IconButton(onClick = { step(1) }, enabled = page < count - 1) {
                    Icon(painterResource(R.drawable.next_chapter), prefs.tr("下一页"))
                }
            }
        }
        HorizontalPager(pager, Modifier.fillMaxWidth().weight(1f), userScrollEnabled = zoomed[page] != true) { index ->
            DisposableEffect(index) { onDispose { zoomed.remove(index) } }
            content(index, index == pager.settledPage, { zoomed[index] = it }, ::step)
        }
    }
}
