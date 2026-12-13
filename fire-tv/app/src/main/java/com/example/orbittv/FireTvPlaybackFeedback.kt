package com.example.orbittv

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.Gravity
import android.view.View
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.graphics.PathParser
import kotlin.math.roundToInt

internal fun fireTvVideoLoading(
    prepared: Boolean,
    started: Boolean,
    buffering: Boolean,
    playRequested: Boolean,
    failed: Boolean,
    openingSource: String? = null,
): String? = when {
    openingSource != null -> openingSource
    failed -> null
    buffering && playRequested -> "Buffering video"
    !prepared || (!started && playRequested) -> "Opening video"
    else -> null
}

/** One passive Orbit outline for the existing opening and cache-wait states. */
internal class FireTvLoadingIndicator(context: Context) : FrameLayout(context) {
    private val mark = LoadingOrbit(context)
    private var spin: ObjectAnimator? = null

    init {
        addView(mark, LayoutParams(-1, -1))
        visibility = INVISIBLE
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }

    fun showStatus(message: String?, motionAllowed: Boolean = false) {
        visibility = if (message == null) INVISIBLE else VISIBLE
        if (contentDescription != message) contentDescription = message
        if (message != null && motionAllowed && isAttachedToWindow) {
            if (spin == null) spin = ObjectAnimator.ofFloat(mark, View.ROTATION, 0f, 360f).apply {
                duration = 1_500
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                start()
            }
        } else stopSpinning()
    }

    fun setAccent(color: Int) {
        mark.setAccent(color)
    }

    override fun onDetachedFromWindow() {
        stopSpinning()
        super.onDetachedFromWindow()
    }

    private fun stopSpinning() {
        spin?.cancel()
        spin = null
        if (mark.rotation != 0f) mark.rotation = 0f
    }

    private class LoadingOrbit(context: Context) : View(context) {
        private val outline = requireNotNull(PathParser.createPathFromPathData(BRAND_OUTLINE))
        private val facets = requireNotNull(PathParser.createPathFromPathData(BRAND_FACETS))
        private val silver = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeJoin = Paint.Join.ROUND
            strokeCap = Paint.Cap.ROUND
            strokeWidth = 17f
            color = 0xffe6eff3.toInt()
        }
        private val shadow = Paint(silver).apply {
            strokeWidth = 26f
            color = 0xb9061017.toInt()
        }
        private val accent = Paint(silver).apply {
            strokeWidth = 18f
            color = OrbitStyle.accent
        }
        private val glow = Paint(accent).apply {
            strokeWidth = 28f
            alpha = 76
        }
        private var scale = 0f

        fun setAccent(color: Int) {
            if (accent.color == color) return
            accent.color = color
            glow.color = color
            glow.alpha = 76
            invalidate()
        }

        override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
            super.onSizeChanged(width, height, oldWidth, oldHeight)
            // Give the rotated silhouette clearance at every angle.
            scale = minOf(width, height) * .82f / 1024f
        }

        override fun onDraw(canvas: Canvas) {
            if (scale <= 0f) return
            val saved = canvas.save()
            canvas.translate(width / 2f, height / 2f)
            canvas.scale(scale, scale)
            canvas.translate(-627f, -634f)
            canvas.drawPath(outline, shadow)
            canvas.drawPath(facets, glow)
            canvas.drawPath(facets, accent)
            canvas.drawPath(outline, silver)
            canvas.restoreToCount(saved)
        }
    }

    private companion object {
        // The outer contour and aperture copy the orbit-silhouette path in artwork/orbit-brand.svg.
        // The last two segments follow the front and rear ribbon in its approved orbit_brand.png export.
        const val BRAND_OUTLINE = "M 441 172 L 809 172 Q 815 172 820 179 L 938 296 C 972 283 1010 295 1036 315 " +
            "C 1068 339 1088 385 1063 438 L 1104 484 Q 1107 488 1107 496 L 1106 748 Q 1105 754 1099 761 " +
            "L 788 1093 Q 782 1100 777 1100 L 429 1100 Q 423 1100 418 1095 L 311 1009 C 274 1018 235 1020 212 1006 " +
            "C 183 989 180 948 205 874 L 148 796 Q 146 794 146 786 L 146 493 Q 147 486 150 482 L 439 173 Z " +
            "M 492 416 Q 487 415 487 423 L 487 857 C 577 805 644 765 704 729 C 758 693 809 654 845 625 L 492 416 Z " +
            "M 938 296 C 997 285 1032 314 1013 374 C 985 476 837 621 680 728 " +
            "C 531 829 355 934 229 944 C 197 947 184 924 205 874 " +
            "M 1063 438 C 1017 552 885 691 713 806 C 554 912 411 983 311 1009"
        const val BRAND_FACETS = "M 441 172 L 368 365 L 809 172 L 964 445 L 453 354 L 368 365 " +
            "L 193 766 L 334 927 L 453 354 M 148 796 L 193 766 " +
            "M 414 963 L 926 877 L 778 1097 L 414 963 M 926 877 L 971 677"
    }
}

internal fun fireTvVideoTime(position: Long): String {
    val seconds = position.coerceAtLeast(0) / 1_000
    val second = (seconds % 60).toString().padStart(2, '0')
    val minutes = seconds / 60
    if (minutes < 60) return "$minutes:$second"
    return "${minutes / 60}:${(minutes % 60).toString().padStart(2, '0')}:$second"
}

internal data class FireTvSeekReadout(val position: Long, val target: Long?, val duration: Long) {
    // Mirror the current native seek guard in the display. Seeking to the exact EOF can end playback.
    val playableTarget = target?.takeIf { duration > 0 }
        ?.coerceIn(0, duration - (duration / 10).coerceIn(1L, 250L))
    val elapsed = playableTarget?.let { "${fireTvVideoTime(position)} → ${fireTvVideoTime(it)}" } ?: "Duration unknown"
    val total = if (duration > 0) fireTvVideoTime(duration) else "–"
}

/** A slim seek preview for otherwise hidden transport. It is never a focus stop. */
internal class FireTvSeekPreview(context: Context) : LinearLayout(context) {
    private val caption = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = 14f
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val total = TextView(context).apply {
        setTextColor(0xffdce7eb.toInt())
        textSize = 14f
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val rail = object : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val values = readout ?: return
            val target = values.playableTarget ?: return
            if (values.duration <= 0) return
            val center = height / 2f
            val edge = dp(3).toFloat()
            val span = (width - edge * 2).coerceAtLeast(0f)
            val positionX = edge + span * (values.position.coerceIn(0, values.duration).toDouble() / values.duration).toFloat()
            val targetX = edge + span * (target.coerceIn(0, values.duration).toDouble() / values.duration).toFloat()
            paint.color = 0x4dffffff
            paint.strokeWidth = dp(2).toFloat()
            paint.strokeCap = Paint.Cap.ROUND
            canvas.drawLine(edge, center, width - edge, center, paint)
            paint.color = accent
            canvas.drawLine(positionX, center, targetX, center, paint)
            canvas.drawCircle(targetX, center, edge, paint)
            paint.color = Color.WHITE
            canvas.drawCircle(positionX, center, dp(2).toFloat(), paint)
        }
    }
    private var accent = Color.WHITE
    private var readout: FireTvSeekReadout? = null

    init {
        orientation = VERTICAL
        setPadding(dp(14), dp(8), dp(14), dp(7))
        visibility = INVISIBLE
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(caption, LayoutParams(0, -2, 1f))
            addView(total, LayoutParams(-2, -2))
        }, LayoutParams(-1, -2))
        addView(rail, LayoutParams(-1, dp(12)))
    }

    fun showReadout(values: FireTvSeekReadout?, color: Int) {
        if (values != readout || color != accent) {
            readout = values
            accent = color
            if (values != null) {
                caption.text = values.elapsed
                total.text = values.total.takeIf { values.duration > 0 }
                rail.visibility = if (values.target == null) GONE else VISIBLE
                rail.invalidate()
            }
            contentDescription = values?.elapsed
        }
        visibility = if (values == null) INVISIBLE else VISIBLE
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()
}
