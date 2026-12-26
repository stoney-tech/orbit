package com.example.orbittv

import android.view.Choreographer
import android.view.View

/** Move the panel and its accessibility bounds together. Input belongs to the dock immediately. */
internal class TvDockMotion : Choreographer.FrameCallback {
    private var panel: View? = null
    private val spring = TvMotionSpring()
    private var offset = 0f

    fun open(view: View, distance: Float) {
        stop()
        panel = view
        offset = if (view.layoutDirection == View.LAYOUT_DIRECTION_RTL) distance else -distance
        spring.snap(0f)
        spring.retarget(1f)
        spring.advance(System.nanoTime())
        view.translationX = offset
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun doFrame(frameTimeNanos: Long) {
        val view = panel ?: return
        if (!view.isShown || !android.animation.ValueAnimator.areAnimatorsEnabled()) return stop()
        val again = spring.advance(frameTimeNanos)
        view.translationX = offset * (1f - spring.value)
        // The glass is painted by the scene, outside the panel display list.
        (view.parent?.parent as? View)?.invalidate()
        if (again) Choreographer.getInstance().postFrameCallback(this) else stop()
    }

    fun stop() {
        val view = panel ?: return
        panel = null
        Choreographer.getInstance().removeFrameCallback(this)
        view.translationX = 0f
    }
}
