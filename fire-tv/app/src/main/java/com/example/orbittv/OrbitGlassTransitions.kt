package com.example.orbittv

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.view.View
import android.view.animation.PathInterpolator
import android.widget.LinearLayout
import androidx.core.graphics.ColorUtils
import androidx.core.view.doOnPreDraw

private val glassEasing = PathInterpolator(.17f, .84f, .25f, 1f)

internal class GlassModeCapsule(
    context: Context,
    private val selected: Int,
    private val previous: Int,
    private val material: GlassMaterial,
    private val animationEnabled: Boolean,
    accent: Int,
) : LinearLayout(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var progress = if (animationEnabled && previous != selected && material.motion > 0f &&
        ValueAnimator.areAnimatorsEnabled()) 0f else 1f
    private var animator: ValueAnimator? = null
    var accentColor = accent
        set(value) {
            if (field != value) {
                field = value
                invalidate()
            }
        }

    init {
        orientation = HORIZONTAL
        background = material.fallbackSurface(context, GlassRole.CONTROL, accent)
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        if (progress > 0f || animator != null || childCount <= maxOf(selected, previous)) return
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = material.animationMillis(220)
            interpolator = glassEasing
            addUpdateListener {
                progress = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun dispatchDraw(canvas: Canvas) {
        val from = getChildAt(previous)
        val to = getChildAt(selected)
        if (from != null && to != null) {
            val left = from.left + (to.left - from.left) * progress
            val right = from.right + (to.right - from.right) * progress
            paint.color = ColorUtils.setAlphaComponent(accentColor, 52)
            val radius = to.height * .5f
            canvas.drawRoundRect(left, to.top.toFloat(), right, to.bottom.toFloat(), radius, radius, paint)
        }
        super.dispatchDraw(canvas)
    }

    override fun onDetachedFromWindow() {
        animator?.cancel()
        animator = null
        progress = 1f
        super.onDetachedFromWindow()
    }
}

/** Shared artwork moves into the regular player while the audio engine and list state stay live. */
internal fun View.expandFromGlass(origin: Rect, material: GlassMaterial) {
    if (origin.isEmpty || material.motion <= 0f || !ValueAnimator.areAnimatorsEnabled()) return
    doOnPreDraw {
        if (width == 0 || height == 0 || !isShown) return@doOnPreDraw
        val point = IntArray(2)
        getLocationOnScreen(point)
        pivotX = 0f
        pivotY = 0f
        translationX = (origin.left - point[0]).toFloat()
        translationY = (origin.top - point[1]).toFloat()
        scaleX = (origin.width() / width.toFloat()).coerceIn(.12f, 1f)
        scaleY = (origin.height() / height.toFloat()).coerceIn(.12f, 1f)
        alpha = .80f
        animate().translationX(0f).translationY(0f).scaleX(1f).scaleY(1f).alpha(1f)
            .setInterpolator(glassEasing).setDuration(material.animationMillis(315)).start()
    }
}
