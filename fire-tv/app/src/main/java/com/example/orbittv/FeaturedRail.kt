package com.example.orbittv

import android.content.Context
import android.view.MotionEvent
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import kotlin.math.roundToInt

internal class FeaturedRail(context: Context, private val count: Int, private val changed: (Int) -> Unit)
    : HorizontalScrollView(context) {
    private var current = 0
    private var settling = false
    private var restoring = true

    init {
        isHorizontalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
    }

    fun restore(index: Int) {
        current = index
        changed(index)
    }

    fun goTo(index: Int) {
        current = index.coerceIn(0, count - 1)
        changed(current)
        smoothScrollTo(current * width, 0)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val viewport = MeasureSpec.getSize(widthMeasureSpec)
        val row = getChildAt(0) as LinearLayout
        for (index in 0 until row.childCount) {
            val child = row.getChildAt(index)
            if (child.layoutParams.width != viewport && viewport > 0) {
                child.layoutParams.width = viewport
                child.forceLayout()
                row.forceLayout()
                restoring = true
            }
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        if (restoring && width > 0) {
            scrollTo(current * width, 0)
            restoring = false
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) settling = false
        val handled = super.onTouchEvent(event)
        if ((event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) &&
            !settling && width > 0) goTo((scrollX.toFloat() / width).roundToInt())
        return handled
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) settling = false
        return super.onInterceptTouchEvent(event)
    }

    override fun fling(velocityX: Int) {
        if (width <= 0 || restoring) return
        settling = true
        val offset = scrollX - current * width
        val delta = when {
            offset > width / 8 && velocityX > 0 -> 1
            offset < -width / 8 && velocityX < 0 -> -1
            else -> (offset.toFloat() / width).roundToInt()
        }
        goTo(current + delta)
    }
}
