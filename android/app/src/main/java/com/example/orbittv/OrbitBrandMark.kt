package com.example.orbittv

import android.content.Context
import android.view.View
import android.widget.ImageView

/** The approved mark. Theme-driven orb artwork belongs to the motion layer. */
internal fun orbitBrandMark(context: Context) = ImageView(context).apply {
    setImageResource(R.drawable.orbit_brand)
    scaleType = ImageView.ScaleType.FIT_CENTER
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    tag = "orbit-brand-mark"
}
