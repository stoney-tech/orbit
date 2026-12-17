package com.example.orbittv

import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.StateListAnimator
import android.animation.ValueAnimator
import android.view.View
import android.view.animation.PathInterpolator
import java.util.Collections
import java.util.WeakHashMap

internal object TvCardPress {
    const val pressedScale = .97f
    const val restScale = 1f

    fun pressedState() = intArrayOf(android.R.attr.state_enabled, android.R.attr.state_pressed)

    fun animate(reducedMotion: Boolean, animatorsEnabled: Boolean, motion: Float) =
        !reducedMotion && animatorsEnabled && motion > 0f
}

/** Let Android handle D-pad, touch, cancel and disabled transitions with the same state as the face. */
internal class TvCardMotion {
    private val cards = Collections.newSetFromMap(WeakHashMap<View, Boolean>())
    private var enabled = false
    private val press = PathInterpolator(.2f, 0f, .38f, 1f)
    private val release = PathInterpolator(.2f, .85f, .32f, 1.12f)

    fun update(reducedMotion: Boolean, material: GlassMaterial) {
        val animate = TvCardPress.animate(reducedMotion, ValueAnimator.areAnimatorsEnabled(), material.motion)
        if (enabled == animate) return
        enabled = animate
        cards.forEach { applyMotion(it) }
    }

    fun register(view: View) {
        cards.add(view)
        if (enabled) applyMotion(view)
    }

    private fun applyMotion(view: View) {
        if (!enabled) {
            view.stateListAnimator?.jumpToCurrentState()
            view.stateListAnimator = null
            view.scaleX = TvCardPress.restScale
            view.scaleY = TvCardPress.restScale
            return
        }
        fun scale(to: Float) = ObjectAnimator.ofPropertyValuesHolder(view,
            PropertyValuesHolder.ofFloat(View.SCALE_X, to), PropertyValuesHolder.ofFloat(View.SCALE_Y, to))
        view.stateListAnimator = StateListAnimator().apply {
            addState(TvCardPress.pressedState(), scale(TvCardPress.pressedScale).apply {
                duration = 100
                interpolator = press
            })
            addState(intArrayOf(), scale(TvCardPress.restScale).apply {
                duration = 250
                interpolator = release
            })
        }
    }
}
