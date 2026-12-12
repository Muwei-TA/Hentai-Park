package com.hentaipark.hentai_park

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

@Composable
internal fun CoverPicture(bitmap: Bitmap, title: String, blurRadius: Dp) {
    if (blurRadius == 0.dp || Build.VERSION.SDK_INT >= 31) {
        Image(bitmap.asImageBitmap(), title, Modifier.fillMaxSize().blur(blurRadius), contentScale = ContentScale.Fit)
        return
    }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val radius = with(LocalDensity.current) { blurRadius.toPx() }
    Box(Modifier.fillMaxSize().onSizeChanged { size = it }) {
        if (size.width == 0 || size.height == 0) return@Box
        key(bitmap, size, radius) {
            val cover by produceState<Bitmap?>(null) {
                value = withContext(Dispatchers.Default) { blurCover(bitmap, size, radius) }
            }
            cover?.let { Image(it.asImageBitmap(), title, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds) }
        }
    }
}

// 保留整张封面的比例，在显示区内用小图滤波，仅把模糊后的像素交给界面。
private fun blurCover(source: Bitmap, size: IntSize, radius: Float): Bitmap {
    val scale = minOf(1f, 4f / radius, 400f / maxOf(size.width, size.height))
    val width = (size.width * scale).roundToInt().coerceAtLeast(1)
    val height = (size.height * scale).roundToInt().coerceAtLeast(1)
    val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val fit = minOf(width.toFloat() / source.width, height.toFloat() / source.height)
    val dx = (width - source.width * fit) / 2
    val dy = (height - source.height * fit) / 2
    Canvas(output).drawBitmap(source, null, RectF(dx, dy, width - dx, height - dy), Paint(Paint.FILTER_BITMAP_FLAG))
    val pixels = IntArray(width * height)
    val scratch = IntArray(pixels.size)
    output.getPixels(pixels, 0, width, 0, 0, width, height)
    val reach = (scale * radius).roundToInt().coerceAtLeast(1)
    // 保留每次通道整除和边缘扩展规则；相邻像素只替换窗口两端的样本。
    fun pass(input: IntArray, result: IntArray, across: Int, lines: Int) {
        val divisor = reach * 2 + 1
        for (line in 0 until lines) {
            val base = line * across
            var a = 0; var r = 0; var g = 0; var b = 0
            for (delta in -reach..reach) {
                val color = input[base + delta.coerceIn(0, across - 1)]
                a += color ushr 24
                r += (color ushr 16) and 255
                g += (color ushr 8) and 255
                b += color and 255
            }
            for (offset in 0 until across) {
                // 转置写入，下一遍仍可按行连续读取。
                result[offset * lines + line] =
                    ((a / divisor) shl 24) or ((r / divisor) shl 16) or ((g / divisor) shl 8) or (b / divisor)
                val remove = input[base + (offset - reach).coerceAtLeast(0)]
                val add = input[base + (offset + reach + 1).coerceAtMost(across - 1)]
                a += (add ushr 24) - (remove ushr 24)
                r += ((add ushr 16) and 255) - ((remove ushr 16) and 255)
                g += ((add ushr 8) and 255) - ((remove ushr 8) and 255)
                b += (add and 255) - (remove and 255)
            }
        }
    }
    repeat(3) {
        pass(pixels, scratch, width, height)
        pass(scratch, pixels, height, width)
    }
    output.setPixels(pixels, 0, width, 0, 0, width, height)
    return output
}
