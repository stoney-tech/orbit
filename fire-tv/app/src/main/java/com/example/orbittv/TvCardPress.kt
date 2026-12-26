package com.example.orbittv

import android.animation.ValueAnimator
import android.view.View
import java.util.Collections
import java.util.WeakHashMap

internal object TvCardPress {
    const val pressedScale = .97f
    const val restScale = 1f

    fun pressedState() = intArrayOf(android.R.attr.state_enabled, android.R.attr.state_pressed)

    fun animate(reducedMotion: Boolean, animatorsEnabled: Boolean, motion: Float) =
        !reducedMotion && animatorsEnabled && motion.isFinite() && motion > 0f

    /** Only the inner glass edge moves. Glyphs, artwork, hit box and accessibility bounds stay fixed. */
    fun shoulderScale(progress: Float, strength: Float): Float {
        if (!strength.isFinite() || strength <= 0f || !progress.isFinite()) return restScale
        val travel = .02f + (restScale - pressedScale - .02f) * strength.coerceAtMost(1f)
        return restScale - travel * (1f - progress.coerceIn(-.025f, 1.025f))
    }
}

internal interface TvCardFeedback {
    fun updateCardMotion(intensity: Float)
}

/** The existing stateful TV foreground receives focus, touch, D-pad, cancel and disabled states. */
internal class TvCardMotion {
    private val cards = Collections.newSetFromMap(WeakHashMap<TvCardFeedback, Boolean>())
    private var intensity = 0f

    fun update(reducedMotion: Boolean, material: GlassMaterial, effects: Boolean = true) {
        val allowed = effects && !material.reducedTransparency &&
            TvCardPress.animate(reducedMotion, ValueAnimator.areAnimatorsEnabled(), material.motion)
        val next = if (allowed) material.motion.coerceAtMost(1f) else 0f
        if (intensity == next) return
        intensity = next
        for (card in cards) card.updateCardMotion(intensity)
    }

    fun register(view: View) {
        val card = view.foreground as? TvCardFeedback ?: return
        cards.add(card)
        card.updateCardMotion(intensity)
    }
}
