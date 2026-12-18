package com.example.orbittv

import android.content.Context
import android.content.SharedPreferences
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import java.util.Calendar

internal enum class OrbitInterface(val title: String) {
    AUTOMATIC("Automatic"), MOBILE("Mobile"), LANDSCAPE("Landscape"),
    TABLET("Regular Portrait"), DRIVE("Orbit Drive");

    companion object {
        fun saved(value: String?) = entries.firstOrNull { it.name == value }
    }
}

internal enum class DriveTile(val title: String, val icon: String) {
    SONGS("Songs", OrbitStyle.library), ALBUMS("Albums", OrbitStyle.album),
    ARTISTS("Artists", OrbitStyle.profile), PLAYLISTS("Playlists", OrbitStyle.playlist),
    FAVORITES("Favorites", OrbitStyle.favorite)
}

internal enum class DrivePanel(val title: String) {
    PLAYER("Now Playing"), RECENT("Recently Played"), PLAYLISTS("Your Playlists")
}

internal class DrivePreferences(private val prefs: SharedPreferences) {
    val layout get() = OrbitInterface.saved(prefs.getString("interface-layout", null))
    val regularLayout get() = OrbitInterface.saved(prefs.getString("interface-return", null))
        ?.takeUnless { it == OrbitInterface.DRIVE }

    fun initialLayout(restored: String?): OrbitInterface = layout ?: OrbitInterface.saved(restored)
        ?: if (flag("startup")) OrbitInterface.DRIVE else regularLayout ?: OrbitInterface.AUTOMATIC

    fun saveLayout(value: OrbitInterface): Boolean = prefs.edit().putString("interface-layout", value.name).apply {
        if (value != OrbitInterface.DRIVE) putString("interface-return", value.name)
    }.commit()
    fun flag(key: String, default: Boolean = false) = prefs.getBoolean("drive-$key", default)
    fun number(key: String, default: Int) = prefs.getInt("drive-$key", default)
    fun choice(key: String, default: String) = prefs.getString("drive-$key", default) ?: default
    fun save(key: String, value: Boolean) { prefs.edit().putBoolean("drive-$key", value).apply() }
    fun save(key: String, value: Int) { prefs.edit().putInt("drive-$key", value).apply() }
    fun save(key: String, value: String) { prefs.edit().putString("drive-$key", value).apply() }

    fun panels() = ordered(DrivePanel.entries, choice("panels", ""))
    fun panelVisible(panel: DrivePanel) = !flag("hide-panel-${panel.name}")
    fun restore() {
        val edit = prefs.edit()
        prefs.all.keys.filter { it.startsWith("drive-") && it !in setOf("drive-searches", "drive-startup") }.forEach(edit::remove)
        edit.apply()
    }

    companion object {
        fun <T : Enum<T>> ordered(all: List<T>, stored: String): List<T> {
            val custom = stored.split(',').mapNotNull { name -> all.firstOrNull { it.name == name } }.distinct()
            return custom + all.filterNot { it in custom }
        }

        fun day(choice: String, systemNight: Boolean, hour: Int) = when (choice) {
            "Day" -> true
            "Night" -> false
            "Automatic" -> hour in 7..18
            else -> !systemNight
        }
    }
}

internal class DriveUi(
    private val context: Context,
    private val prefs: DrivePreferences,
    private val accent: Int,
    private val automotive: Boolean = true,
    private val observe: ((Int) -> Unit) -> Unit,
) {
    val day = automotive && DrivePreferences.day(prefs.choice("appearance", "System appearance"),
        context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES,
        Calendar.getInstance().get(Calendar.HOUR_OF_DAY))
    val backdrop = if (day) 0xff182122.toInt() else 0xff090e10.toInt()
    private val glass = if (day) 0xff263538.toInt() else 0xff152024.toInt()
    private val fg = 0xfff2f7f7.toInt()
    private val television = BuildConfig.FIRE_TV && context.isOrbitTelevision()
    val dockWidth = prefs.number("dock-size", 82).coerceIn(70, 106)
    fun dp(value: Int) = (context.resources.displayMetrics.density * value + .5f).toInt()
    fun scaled(value: Int) = if (automotive) (value * prefs.number("scale", 100).coerceIn(90, 115) / 100f).toInt() else value
    fun row() = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
    fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    fun label(value: String, size: Int, bold: Boolean = false, secondary: Boolean = false) = TextView(context).apply {
        text = value
        val textScale = if (automotive) prefs.number("text-size", 100).coerceIn(90, 120) / 100f else 1f
        setTextSize(TypedValue.COMPLEX_UNIT_SP, size * textScale)
        setTextColor(if (secondary) 0xffb7c8cb.toInt() else fg)
        if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }

    fun panel(featured: Boolean = false) = column().apply {
        val base = if (day) 0xf5263538.toInt() else 0xe3131c24.toInt()
        val surface = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(base, base)).apply {
            cornerRadius = dp(22).toFloat()
        }
        fun tint(color: Int) {
            surface.colors = intArrayOf(ColorUtils.blendARGB(base, color, if (featured) .13f else .045f), base)
            surface.setStroke(dp(1), ColorUtils.setAlphaComponent(color, if (featured) 104 else 38))
        }
        tint(accent)
        observe(::tint)
        background = surface
        val inset = dp(scaled(14))
        setPadding(inset, inset, inset, inset)
    }

    fun dockPanel() = column().apply {
        gravity = Gravity.CENTER_HORIZONTAL
        background = shape(if (day) 0xff1d292b.toInt() else 0xff10181b.toInt(), 0x23ffffff, 22)
        setPadding(dp(5), dp(7), dp(5), dp(7))
    }

    fun control(value: String, icon: String? = null, primary: Boolean = false, vertical: Boolean = false,
                selected: Boolean = false, size: Int = 52, tile: Boolean = false, pill: Boolean = false,
                followAccent: Boolean = true, iconOnly: Boolean = false, quiet: Boolean = false, click: () -> Unit): LinearLayout = column().apply {
        if (!vertical) orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        minimumHeight = dp(maxOf(48, scaled(size)))
        minimumWidth = dp(48)
        val inset = dp(if (vertical && !tile) 2 else 9)
        setPadding(inset, dp(if (tile) 6 else 2), inset, dp(3))
        val radius = if (pill) 28 else if (vertical) 21 else 13
        val fill = if (primary) accent else if (selected) ColorUtils.blendARGB(glass, accent, .23f) else if (quiet) Color.TRANSPARENT else glass
        val luminous = television && (primary || selected || !quiet)
        val active = TvPillColors.music(television, automotive, primary, selected)
        val default = if (luminous) {
            val material = (context as? MainActivity)?.orbitGlassMaterial ?: GlassMaterial()
            material.fallbackSurface(context, GlassRole.CONTROL, accent,
                emphasized = primary || selected, liveTint = followAccent && (primary || selected)).apply {
                cornerRadius = dp(radius).toFloat()
            }
        } else shape(fill, if (selected) accent else if (quiet) Color.TRANSPARENT else 0x26ffffff, radius)
        background = StateListDrawable().apply {
            if (!television) addState(intArrayOf(android.R.attr.state_focused), shape(fill, fg, 15, 2))
            addState(intArrayOf(android.R.attr.state_pressed),
                pressedControl(luminous, primary || selected, fill, radius))
            if (active) addState(intArrayOf(android.R.attr.state_enabled),
                TvGlassSurfaces.activePill(context, radius, (context as? MainActivity)?.orbitGlassMaterial ?: GlassMaterial(), accent))
            addState(intArrayOf(), default)
        }
        if (television) showOrbitTvFocus(radius)
        val tone = if (active) TvPillColors.ink else if (primary && !television) OrbitStyle.onAccent(accent) else fg
        val graphic = icon?.let { OrbitIcon(it, dp(if (vertical) 26 else 23), tone) }
        graphic?.let {
            val measure = dp(if (tile) 48 else if (vertical) 32 else 24)
            addView(ImageView(context).apply {
                setImageDrawable(it)
                scaleType = ImageView.ScaleType.CENTER
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                if (tile) background = shape(ColorUtils.blendARGB(glass, accent, .20f), 0x38ffffff, 15)
                if (tile && !active) it.tint(ColorUtils.blendARGB(fg, accent, .4f))
            }, LinearLayout.LayoutParams(measure, measure).apply { if (tile) bottomMargin = dp(4) })
        }
        val title = label(value, if (vertical) 13 else 15, true).apply {
            setTextColor(tone)
            gravity = Gravity.CENTER
            if (icon != null && !vertical) setPadding(dp(7), 0, 0, 0)
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        if (!iconOnly) addView(title)
        contentDescription = value
        isSelected = selected
        isFocusable = true
        setOnClickListener { click() }
        if (followAccent && (primary || selected || tile)) observe { color ->
            if ((primary || selected) && !luminous) {
                default.setColor(if (primary) color else ColorUtils.blendARGB(glass, color, .23f))
                default.setStroke(dp(1), color)
            }
            if (tile) {
                if (!active) graphic?.tint(ColorUtils.blendARGB(fg, color, .4f))
                (getChildAt(0)?.background as? GradientDrawable)?.setColor(ColorUtils.blendARGB(glass, color, .20f))
            }
            if (primary && !television) {
                val foreground = OrbitStyle.onAccent(color)
                title.setTextColor(foreground)
                graphic?.tint(foreground)
            }
        }
    }

    private fun pressedControl(luminous: Boolean, active: Boolean, fill: Int, radius: Int): GradientDrawable {
        val original = if (luminous) 0xff2b4f58.toInt() else ColorUtils.blendARGB(fill, fg, .13f)
        return shape(original, fg, if (television) radius else 15).also {
            if (TvPressColors.music(television, automotive, luminous))
                TvGlassSurfaces.trackPress(context, it, active, original)
        }
    }

    private fun shape(color: Int, border: Int, radius: Int, thickness: Int = 1) = GradientDrawable().apply {
        cornerRadius = dp(radius).toFloat()
        setColor(color)
        setStroke(dp(thickness), border)
    }
}
