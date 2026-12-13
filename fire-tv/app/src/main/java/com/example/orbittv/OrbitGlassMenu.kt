package com.example.orbittv

import android.animation.ValueAnimator
import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.ScrollView
import androidx.core.view.doOnPreDraw

internal fun interface GlassMenu {
    fun dismiss()
}

internal fun View.orbitGlassScene(): OrbitGlassScene? =
    generateSequence(this as View?) { it.parent as? View }.filterIsInstance<OrbitGlassScene>().firstOrNull()

internal fun ViewGroup.focusInitialTvMenuAction() {
    val actions = getFocusables(View.FOCUS_DOWN).filter {
        it !== this && it.isAttachedToWindow && it.isShown && it.isEnabled && (it.isClickable || it !is ViewGroup)
    }
    (actions.firstOrNull(View::isSelected) ?: actions.firstOrNull())?.requestFocus()
}

/** Keeps anchored menus above the same in-window backdrop used by the player dock. */
internal class OrbitAnchoredMenu(
    private val scene: OrbitGlassScene,
    private val anchor: View,
    private val frame: FrameLayout,
    private val scroller: ScrollView?,
    private val animate: Boolean,
) : GlassMenu {
    private val scrollPosition = scroller?.scrollY ?: 0
    private val viewport = Rect()
    private val origin = IntArray(2)
    private val position = IntArray(2)
    private val easing = PathInterpolator(.18f, .82f, .24f, 1f)
    private var closing = false
    private var removed = false
    private var initialX = 1f
    private var initialY = 1f
    private val layers = arrayOf(scene.underlay, scene.foreground)
    private val access = IntArray(layers.size)
    private val focus = IntArray(layers.size)
    private val television = BuildConfig.FIRE_TV && scene.context.isOrbitTelevision()
    private var blocksBackground = false
    private val motion get() = animate && !scene.reducedMotion && scene.material.motion > 0f &&
        ValueAnimator.areAnimatorsEnabled()

    fun show(width: Int, preferredHeight: Int, margin: Int, title: String, firstControl: View?) {
        scene.menuDismiss?.invoke()
        positionPanel(width, preferredHeight, margin)
        scene.menuDismiss = ::remove
        scene.menuRequestClose = ::dismiss
        blocksBackground = true
        layers.forEachIndexed { index, it ->
            access[index] = it.importantForAccessibility
            focus[index] = it.descendantFocusability
            it.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            it.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        }
        frame.accessibilityPaneTitle = title
        frame.isClickable = true
        frame.isFocusable = true
        scene.menus.addView(frame)
        scene.menus.visibility = View.VISIBLE
        scene.menus.setOnClickListener { dismiss() }
        if (television) scene.menus.isFocusable = false
        scene.menuSurface(frame)
        if (BuildConfig.FIRE_TV && !anchor.isInTouchMode) frame.requestFocus()
        if (motion) {
            frame.scaleX = initialX
            frame.scaleY = initialY
            frame.alpha = .63f
            val animator = frame.animate()
            if (BuildConfig.FIRE_TV) animator.setUpdateListener { scene.invalidate() }
            animator.scaleX(1f).scaleY(1f).alpha(1f).setInterpolator(easing)
                .setDuration(scene.material.animationMillis(if (BuildConfig.FIRE_TV) 162 else 205)).start()
        }
        if (!anchor.isInTouchMode) {
            if (television) frame.doOnPreDraw {
                if (!removed && !closing) frame.focusInitialTvMenuAction()
            } else frame.post {
                if (!removed) (firstControl ?: frame).requestFocus()
            }
        }
    }

    private fun positionPanel(width: Int, preferredHeight: Int, margin: Int) {
        scene.getWindowVisibleDisplayFrame(viewport)
        scene.getLocationOnScreen(origin)
        anchor.getLocationOnScreen(position)
        val left = maxOf(viewport.left, origin[0] + scene.paddingLeft) + margin
        val right = minOf(viewport.right, origin[0] + scene.width - scene.paddingRight) - margin
        val top = maxOf(viewport.top, origin[1] + scene.paddingTop) + margin
        val bottom = minOf(viewport.bottom, origin[1] + scene.height - scene.paddingBottom) - margin
        val maxWidth = (right - left).coerceAtLeast(1)
        val panelWidth = minOf(width, maxWidth)
        val above = position[1] - top - margin
        val below = bottom - position[1] - anchor.height - margin
        val opensBelow = below >= preferredHeight || below >= above
        val room = if (opensBelow) below else above
        val height = minOf(preferredHeight, room.coerceAtLeast(minOf(preferredHeight, margin * 12)),
            (bottom - top).coerceAtLeast(1))
        val desiredY = if (opensBelow) position[1] + anchor.height + margin else position[1] - margin - height
        val y = desiredY.coerceIn(top, maxOf(top, bottom - height))
        val x = (position[0] + anchor.width - panelWidth).coerceIn(left, maxOf(left, right - panelWidth))
        frame.layoutParams = FrameLayout.LayoutParams(panelWidth, height).apply {
            leftMargin = x - origin[0] - scene.paddingLeft
            topMargin = y - origin[1] - scene.paddingTop
        }
        frame.pivotX = (position[0] + anchor.width / 2f - x).coerceIn(0f, panelWidth.toFloat())
        frame.pivotY = if (opensBelow) 0f else height.toFloat()
        initialX = (anchor.width / panelWidth.toFloat()).coerceIn(.66f, .94f)
        initialY = (anchor.height / height.toFloat()).coerceIn(.58f, .89f)
    }

    override fun dismiss() {
        if (closing || removed) return
        closing = true
        if (!motion) {
            remove()
            return
        }
        if (television) {
            // The fading menu is visual only. Return focus before accepting another press.
            frame.cancelPendingInputEvents()
            frame.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
            frame.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            disableMenuActions(frame)
            frame.isFocusable = false
            frame.clearFocus()
            endInteraction()
        }
        frame.animate().cancel()
        frame.animate().scaleX(initialX).scaleY(initialY).alpha(0f).setInterpolator(easing)
            .setDuration(scene.material.animationMillis(if (BuildConfig.FIRE_TV) 117 else 145))
            .withEndAction(::remove).start()
    }

    private fun remove() {
        if (removed) return
        removed = true
        frame.animate().cancel()
        if (BuildConfig.FIRE_TV) frame.animate().setUpdateListener(null)
        scene.menuDismiss = null
        scene.menuSurface(null)
        scene.menus.removeView(frame)
        scene.menus.visibility = View.GONE
        endInteraction()
    }

    private fun endInteraction() {
        if (!blocksBackground) return
        blocksBackground = false
        scene.menuRequestClose = null
        scene.menus.setOnClickListener(null)
        if (television) scene.menus.isClickable = false
        layers.indices.forEach { i ->
            layers[i].importantForAccessibility = access[i]
            layers[i].descendantFocusability = focus[i]
        }
        if (anchor.isAttachedToWindow) {
            if (!anchor.isInTouchMode && anchor.isShown) anchor.requestFocus()
            if (television) scroller?.takeIf { it.isAttachedToWindow }?.scrollTo(0, scrollPosition)
            else scroller?.doOnPreDraw {
                if (scroller.isAttachedToWindow && scroller.scrollY != scrollPosition) {
                    scroller.scrollTo(0, scrollPosition)
                }
            }
        }
    }

    private fun disableMenuActions(view: View) {
        view.isEnabled = false
        view.isClickable = false
        view.isLongClickable = false
        view.isContextClickable = false
        if (view is ViewGroup) repeat(view.childCount) { disableMenuActions(view.getChildAt(it)) }
    }
}
