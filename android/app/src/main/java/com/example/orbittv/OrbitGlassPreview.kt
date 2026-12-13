package com.example.orbittv

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.roundToInt

/** A scrollable material preview using the same Android view compositor as the player dock. */
internal object OrbitGlassPreview {
    fun create(context: Context) = OrbitGlassScene(context, monitorPacing = false).apply {
        fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()
        val colors = intArrayOf(0xff2371a2.toInt(), 0xff2e947e.toInt(), 0xffb85d79.toInt(),
            0xff654ebe.toInt(), 0xffba6638.toInt(), 0xff2767a1.toInt())
        val artworkRail = LinearLayout(context)
        val titles = listOf("Tidal", "Fern", "Meridian", "Solstice", "Copper", "Blue Hour")
        titles.forEachIndexed { index, title ->
            val color = colors[index]
            val tile = TextView(context).apply {
                text = "\n$title"
                textSize = 29f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
                background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                    intArrayOf(color, Color.rgb(13, 17, 24), color))
            }
            artworkRail.addView(tile, LinearLayout.LayoutParams(dp(152), -1).apply {
                marginEnd = dp(3)
            })
        }
        underlay.addView(HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            contentDescription = "Scrollable color and text samples"
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(artworkRail, FrameLayout.LayoutParams(-2, -1))
        }, FrameLayout.LayoutParams(-1, -1))

        val panel = TextView(context).apply {
            text = "Surface preview"
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(OrbitStyle.text)
            gravity = Gravity.CENTER
            setPadding(dp(22), 0, dp(22), 0)
        }
        foreground.addView(panel, FrameLayout.LayoutParams(-2, dp(47), Gravity.CENTER))
        glassSurface(panel)

        fun sample(label: String, shape: String) = TextView(context).apply {
            text = label
            textSize = 13f
            gravity = Gravity.CENTER
            setTextColor(OrbitStyle.text)
            contentDescription = shape
        }
        val circle = sample("Aa", "Circular glass sample")
        foreground.addView(circle, FrameLayout.LayoutParams(dp(38), dp(38), Gravity.BOTTOM or Gravity.START).apply {
            bottomMargin = dp(6)
            marginStart = dp(15)
        })
        headerSurface(circle)
        val capsule = sample("Capsule", "Capsule glass sample")
        foreground.addView(capsule, FrameLayout.LayoutParams(dp(85), dp(32), Gravity.BOTTOM or Gravity.END).apply {
            bottomMargin = dp(9)
            marginEnd = dp(15)
        })
        inputSurface(capsule)
    }
}
