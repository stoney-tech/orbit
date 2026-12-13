package com.example.orbittv

import android.content.SharedPreferences

internal enum class ProviderSearchMethod(
    val label: String, val enabledByDefault: Boolean = false,
) {
    TORBOX("TorBox Library", enabledByDefault = true),
    TORBOX_API("TorBox API", enabledByDefault = true),
    TORZNAB("Torznab Fallback"),
    LOCAL("Local library", enabledByDefault = true),
    ORION("Orion", enabledByDefault = true),
    AVAILABILITY("Availability service"),
    BLENDER("Blender Open Movies");

    val externalDiscovery get() = this == TORZNAB || this == ORION || this == AVAILABILITY || this == BLENDER
}

internal enum class SearchAvailability(val label: String) {
    READY("Ready"), DISABLED("Disabled"), UNCONFIGURED("Configuration required"),
    CREDENTIALS_MISSING("Credentials missing"), UNSUPPORTED("Unsupported"),
}

internal data class SearchStep(val method: ProviderSearchMethod, val availability: SearchAvailability, val detail: String? = null) {
    val diagnostic get() = listOfNotNull("${method.label} skipped · ${availability.label}", detail).joinToString(" · ")
}

internal enum class DiscoveryActivity { QUERY_COMPLETED, SAVED_CATALOGUE_SEARCHED, OUTSIDE_CATALOGUE }

internal fun discoveryMissMessage(
    checked: List<ProviderSearchMethod>,
    external: List<SearchStep>,
    configured: Boolean,
    activity: Set<DiscoveryActivity> = emptySet(),
): String {
    if (DiscoveryActivity.QUERY_COMPLETED in activity) return "Search completed with zero matching discovery results."
    if (DiscoveryActivity.OUTSIDE_CATALOGUE in activity ||
        external.any { it.method == ProviderSearchMethod.BLENDER && it.availability == SearchAvailability.UNSUPPORTED }
    ) return "This title is outside the supported discovery catalogue."
    if (DiscoveryActivity.SAVED_CATALOGUE_SEARCHED in activity) {
        return "No matching references were found in the saved discovery catalogues."
    }
    val libraries = when {
        ProviderSearchMethod.TORBOX in checked && ProviderSearchMethod.LOCAL in checked -> "your TorBox or device library"
        ProviderSearchMethod.TORBOX in checked || ProviderSearchMethod.TORBOX_API in checked -> "your TorBox library"
        ProviderSearchMethod.LOCAL in checked -> "your device library"
        else -> null
    }
    val missing = external.filter { it.availability == SearchAvailability.CREDENTIALS_MISSING }
        .joinToString { it.method.label }
    val discovery = when {
        external.isNotEmpty() && external.all { it.availability == SearchAvailability.DISABLED } ->
            "External discovery is disabled."
        missing.isNotEmpty() -> "Discovery credentials are missing for $missing."
        !configured -> "External discovery is not configured."
        else -> "No enabled external discovery source is ready for this title."
    }
    return if (libraries != null) "No matching file exists in $libraries. $discovery" else discovery
}

internal data class TorBoxSearchPolicy(val connectMs: Int, val responseMs: Int, val retries: Int) {
    val scanMs get() = (connectMs + responseMs * (retries + 1)).coerceAtMost(100_000)
}

internal enum class DiscoveryMode(val label: String) {
    REMOTE("Remote Torznab"), DIRECT("Direct Torznab query"), RSS("Subscribed RSS feed"),
    IMPORTED("Imported catalogue"), LOCAL("Combined sources"), DISABLED("Disabled"),
}

/** A search reads one device-local preference snapshot before it sends any provider requests. */
internal class ProviderSearchPreferences(private val settings: SharedPreferences) {
    private fun key(method: ProviderSearchMethod) = "enabled-search:${method.name}"

    private fun legacyName(source: OptionalDiscovery) =
        if (source == OptionalDiscovery.REMOTE_TORZNAB) "HOSTED_TORZNAB" else "PAIRED_TORZNAB"

    private fun legacyEnabled(source: OptionalDiscovery) = settings.getBoolean("enabled-search:${legacyName(source)}", false)

    fun discoveryMode(): DiscoveryMode {
        val selected = settings.getString("torznab-discovery-mode", null)
        return DiscoveryMode.entries.firstOrNull { it.name == selected }
            ?: if (settings.getBoolean(key(ProviderSearchMethod.TORZNAB), torznabConnections.any(::legacyEnabled)))
                DiscoveryMode.REMOTE else DiscoveryMode.DISABLED
    }

    fun setDiscoveryMode(mode: DiscoveryMode) = settings.edit().putString("torznab-discovery-mode", mode.name)
        .putBoolean(key(ProviderSearchMethod.TORZNAB), mode == DiscoveryMode.REMOTE).apply()

    fun enabled(method: ProviderSearchMethod) = if (method == ProviderSearchMethod.TORZNAB)
        discoveryMode() != DiscoveryMode.DISABLED else settings.getBoolean(key(method), method.enabledByDefault)

    fun setEnabled(method: ProviderSearchMethod, enabled: Boolean) =
        settings.edit().putBoolean(key(method), enabled).apply()

    fun torznabConnection(configured: (OptionalDiscovery) -> Boolean): OptionalDiscovery? = when (discoveryMode()) {
        DiscoveryMode.LOCAL -> OptionalDiscovery.LOCAL_TORZNAB
        DiscoveryMode.REMOTE -> remoteConnection(configured)
        DiscoveryMode.DIRECT -> OptionalDiscovery.DIRECT_TORZNAB
        DiscoveryMode.RSS -> OptionalDiscovery.SUBSCRIBED_RSS
        DiscoveryMode.IMPORTED -> OptionalDiscovery.IMPORTED_CATALOGUE
        DiscoveryMode.DISABLED -> null
    }

    private fun remoteConnection(configured: (OptionalDiscovery) -> Boolean): OptionalDiscovery? {
        val preferred = settings.getString("torznab-search-connection", null)
        torznabConnections.firstOrNull { it.name == preferred }?.let { return it }
        val legacyOrder = settings.getString("provider-search-order", "").orEmpty().split(',')
        val previouslyEnabled = torznabConnections.filter(::legacyEnabled).sortedBy { source ->
            legacyOrder.indexOf(legacyName(source)).takeIf { it >= 0 } ?: Int.MAX_VALUE
        }
        val eligible = previouslyEnabled.ifEmpty { torznabConnections }
        return eligible.firstOrNull(configured) ?: previouslyEnabled.firstOrNull()
    }

    fun setTorznabConnection(source: OptionalDiscovery) {
        require(source in torznabConnections)
        settings.edit().putString("torznab-search-connection", source.name).apply()
    }

    fun torBoxPolicy() = TorBoxSearchPolicy(
        connectMs = settings.getInt("provider-timeout", 12).coerceIn(5, 30) * 1_000,
        responseMs = settings.getInt("torbox-search-response", 30).coerceIn(15, 60) * 1_000,
        retries = settings.getInt("torbox-search-retries", 1).coerceIn(0, 1),
    )

    companion object {
        val torznabConnections = listOf(OptionalDiscovery.REMOTE_TORZNAB, OptionalDiscovery.PAIRED_TORZNAB)
    }
}
