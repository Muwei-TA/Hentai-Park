package com.hentaipark.hentai_park

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Rect
import android.provider.Settings
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.media3.common.Player
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TimeBar
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.roundToLong

internal tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

internal sealed interface VideoFeedback {
    data class Seek(val seconds: Long, val duration: Long) : VideoFeedback
    data class Volume(val percent: Int) : VideoFeedback
    data class Brightness(val percent: Int) : VideoFeedback
    data object Boost : VideoFeedback
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal class VideoStage(
    context: Context,
    private val playback: Player,
    private val volume: () -> Float,
    private val changeVolume: (Float) -> Float,
    private val mute: () -> Unit,
    private val fullscreen: (Boolean) -> Unit,
    controlsVisible: (Boolean) -> Unit,
    private val preview: (VideoFeedback?) -> Unit,
) : FrameLayout(context) {
    private val display = PlayerView(context).apply {
        player = playback
        setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
        setFullscreenButtonClickListener { fullscreen(it) }
        setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { controlsVisible(it == View.VISIBLE) })
    }
    private var expanded = false
    var shortcutsEnabled = true
    fun updateFullscreen(active: Boolean) {
        if (expanded == active) return
        expanded = active
        display.setFullscreenButtonState(active)
    }
    private val window = context.activity()?.window
    private val initialBrightness = window?.attributes?.screenBrightness ?: -1f
    private var requestedBrightness:Float?=null
    private var hostLifecycle:Lifecycle?=null
    private fun brightness(level:Float) {
        window?.let { w -> w.attributes=w.attributes.apply { screenBrightness=level } }
    }
    private val observer=LifecycleEventObserver { _,event ->
        when(event) {
            Lifecycle.Event.ON_STOP -> brightness(initialBrightness)
            Lifecycle.Event.ON_START -> requestedBrightness?.let(::brightness)
            else -> Unit
        }
    }
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        hostLifecycle=findViewTreeLifecycleOwner()?.lifecycle
        hostLifecycle?.addObserver(observer)
    }
    override fun onDetachedFromWindow() {
        cancelGesture()
        hostLifecycle?.removeObserver(observer)
        hostLifecycle=null
        brightness(initialBrightness)
        super.onDetachedFromWindow()
    }
    private val dismissFeedback = Runnable { preview(null) }
    private fun flash(value: VideoFeedback) {
        removeCallbacks(dismissFeedback)
        preview(value)
        postDelayed(dismissFeedback, 900)
    }
    private fun moveBy(deltaMs: Long) {
        if (!playback.isCurrentMediaItemSeekable || playback.isCurrentMediaItemLive || playback.duration <= 0) return
        val position = (playback.currentPosition + deltaMs).coerceIn(0L, playback.duration)
        playback.seekTo(position)
        flash(VideoFeedback.Seek(position / 1000, playback.duration / 1000))
    }
    private fun togglePlayback() {
        if (playback.playWhenReady && playback.playbackState != Player.STATE_ENDED) playback.pause()
        else {
            if (playback.playbackState == Player.STATE_ENDED) playback.seekToDefaultPosition()
            playback.play()
        }
    }
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (!shortcutsEnabled || !event.hasNoModifiers() || !hasWindowFocus() ||
            !event.isFromSource(android.view.InputDevice.SOURCE_KEYBOARD)) return super.dispatchKeyEvent(event)
        val down = event.action == KeyEvent.ACTION_DOWN
        val first = down && event.repeatCount == 0
        // 保留遥控器、时间轴和有焦点的原生按钮的方向键导航。
        val focus = findFocus()
        val control = focus is TimeBar || (focus != null && focus !is ViewGroup && focus.isClickable)
        when (event.keyCode) {
            KeyEvent.KEYCODE_SPACE -> {
                if (control) return super.dispatchKeyEvent(event)
                if (first) togglePlayback()
            }
            KeyEvent.KEYCODE_K -> if (first) togglePlayback()
            KeyEvent.KEYCODE_M -> if (first) {
                mute()
                flash(VideoFeedback.Volume((volume() * 100).roundToInt()))
            }
            KeyEvent.KEYCODE_F -> if (first) fullscreen(!expanded)
            KeyEvent.KEYCODE_ESCAPE -> {
                if (!expanded) return super.dispatchKeyEvent(event)
                if (first) fullscreen(false)
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (control) return super.dispatchKeyEvent(event)
                if (down) moveBy(if (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -10_000 else 10_000)
            }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                if (control) return super.dispatchKeyEvent(event)
                if (down) {
                    val delta = if (event.keyCode == KeyEvent.KEYCODE_DPAD_UP) .05f else -.05f
                    val level = changeVolume((volume() + delta).coerceIn(0f, 1f))
                    flash(VideoFeedback.Volume((level * 100).roundToInt()))
                }
            }
            else -> return super.dispatchKeyEvent(event)
        }
        return true
    }
    private val density = resources.displayMetrics.density
    private enum class Drag { SEEK, BRIGHTNESS, VOLUME }
    private var drag: Drag? = null
    private var enabledStart = false
    private var x0 = 0f
    private var y0 = 0f
    private var startTime = 0L
    private var startBrightness = 1f
    private var startVolume = 1f
    private var target = 0L
    private var lastTap = 0L
    private var tapX = 0f
    private var tapY = 0f
    private var previousSpeed: Float? = null
    private val boost = Runnable {
        if (enabledStart && drag == null && previousSpeed == null &&
            playback.currentMediaItem != null && !playback.isCurrentMediaItemLive) {
            previousSpeed = playback.playbackParameters.speed
            playback.setPlaybackSpeed(2f)
            preview(VideoFeedback.Boost)
        }
    }

    init { addView(display, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)) }
    private fun controlAt(view: View, x: Int, y: Int): Boolean {
        if (view.visibility != View.VISIBLE || !view.isShown) return false
        val rect = Rect()
        if (!view.getGlobalVisibleRect(rect) || !rect.contains(x, y)) return false
        if (view is TimeBar || (view !is ViewGroup && view.isClickable)) return true
        if (view is ViewGroup) for (i in 0 until view.childCount) {
            if (controlAt(view.getChildAt(i), x, y)) return true
        }
        return false
    }
    private fun cancelChild(event: MotionEvent) {
        val cancel = MotionEvent.obtain(event)
        cancel.action = MotionEvent.ACTION_CANCEL
        super.dispatchTouchEvent(cancel)
        cancel.recycle()
    }
    private fun endBoost(): Boolean {
        removeCallbacks(boost)
        val original = previousSpeed ?: return false
        previousSpeed = null
        playback.setPlaybackSpeed(original)
        preview(null)
        return true
    }
    private fun cancelGesture() {
        enabledStart = false
        drag = null
        lastTap = 0L
        endBoost()
        removeCallbacks(dismissFeedback)
        preview(null)
        parent?.requestDisallowInterceptTouchEvent(false)
    }
    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (!hasWindowFocus) cancelGesture()
    }
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                removeCallbacks(dismissFeedback)
                preview(null)
                x0 = event.x
                y0 = event.y
                drag = null
                enabledStart = y0 >= 16 * density && y0 < height - 48 * density &&
                    !controlAt(display, event.rawX.toInt(), event.rawY.toInt())
                startTime = playback.currentPosition
                target = startTime
                if (enabledStart) postDelayed(boost, ViewConfiguration.getLongPressTimeout().toLong())
            }
            MotionEvent.ACTION_MOVE -> if (enabledStart && width > 0 && height > 0) {
                val dx = event.x - x0
                val dy = event.y - y0
                if (drag == null && hypot(dx, dy) >= 12 * density) {
                    removeCallbacks(boost)
                    if (previousSpeed != null) return true
                    drag = when {
                        abs(dx) > abs(dy) && playback.isCurrentMediaItemSeekable &&
                            !playback.isCurrentMediaItemLive && playback.duration > 0 -> Drag.SEEK
                        abs(dy) >= abs(dx) && x0 < width / 3f -> Drag.BRIGHTNESS
                        abs(dy) >= abs(dx) && x0 > width * 2 / 3f -> Drag.VOLUME
                        else -> null
                    }
                    if (drag != null) {
                        if (drag == Drag.VOLUME) startVolume = volume()
                        if (drag == Drag.BRIGHTNESS) {
                            startBrightness = window?.attributes?.screenBrightness?.takeIf { it >= 0 } ?:
                                (Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128) / 255f)
                        }
                        lastTap = 0
                        cancelChild(event)
                        parent.requestDisallowInterceptTouchEvent(true)
                    }
                }
                when (drag) {
                    Drag.SEEK -> {
                        val duration = playback.duration.coerceAtLeast(0)
                        target = (startTime + dx.toDouble() / width * minOf(duration, 120000L)).roundToLong().coerceIn(0, duration)
                        preview(VideoFeedback.Seek(target / 1000, duration / 1000))
                    }
                    Drag.BRIGHTNESS -> {
                        val level=(startBrightness-dy/height).coerceIn(0f,1f)
                        requestedBrightness=level
                        brightness(level)
                        preview(VideoFeedback.Brightness((level * 100).roundToInt()))
                    }
                    Drag.VOLUME -> {
                        val level = changeVolume((startVolume - dy / height).coerceIn(0f, 1f))
                        preview(VideoFeedback.Volume((level * 100).roundToInt()))
                    }
                    null -> return super.dispatchTouchEvent(event)
                }
                return true
            }
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_UP -> {
                if (endBoost()) {
                    cancelChild(event)
                    return true
                }
                if (drag != null) {
                    if (event.actionMasked == MotionEvent.ACTION_UP && drag == Drag.SEEK) playback.seekTo(target)
                    preview(null)
                    drag = null
                    parent.requestDisallowInterceptTouchEvent(false)
                    return true
                }
                if (enabledStart && event.actionMasked == MotionEvent.ACTION_UP && hypot(event.x - x0, event.y - y0) < 12 * density) {
                    val elapsed = event.eventTime - lastTap
                    if (elapsed in 1..ViewConfiguration.getDoubleTapTimeout().toLong() &&
                        hypot(x0 - tapX, y0 - tapY) < ViewConfiguration.get(context).scaledDoubleTapSlop) {
                        lastTap = 0
                        cancelChild(event)
                        when {
                            x0 <= width * .2f && playback.isCurrentMediaItemSeekable -> moveBy(-5000)
                            x0 >= width * .8f && playback.isCurrentMediaItemSeekable -> moveBy(5000)
                            else -> togglePlayback()
                        }
                        return true
                    }
                    lastTap = event.eventTime
                    tapX = x0
                    tapY = y0
                }
            }
        }
        return super.dispatchTouchEvent(event)
    }
    fun detach() {
        cancelGesture()
        display.setControllerVisibilityListener(null as PlayerView.ControllerVisibilityListener?)
        display.player = null
        window?.let { w ->
            val params = w.attributes
            params.screenBrightness = initialBrightness
            w.attributes = params
        }
    }
}
