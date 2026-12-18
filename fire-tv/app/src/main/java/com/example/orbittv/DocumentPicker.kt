package com.example.orbittv

internal enum class PickerAction { OPEN_DOCUMENT, GET_CONTENT, OPEN_TREE }

internal enum class DocumentPicker(val requestCode: Int, val mimeType: String?) {
    MUSIC(1, "audio/*"),
    VIDEOS(1, "video/*"),
    COOKIES(914, "*/*"),
    CATALOGUE(915, "*/*"),
    FOLDER(913, null);

    val media get() = this == MUSIC || this == VIDEOS

    // A failed resolution and a handler disappearing at launch both return false.
    // A content URI cannot substitute for a writable directory tree.
    fun launch(tryStart: (PickerAction) -> Boolean): Boolean =
        if (this == FOLDER) tryStart(PickerAction.OPEN_TREE)
        else tryStart(PickerAction.OPEN_DOCUMENT) || tryStart(PickerAction.GET_CONTENT)

    fun codeFor(action: PickerAction) =
        if (media && action == PickerAction.GET_CONTENT) CONTENT_MEDIA_RESULT else requestCode

    val recoveryPage: String? get() = when (this) {
        MUSIC -> "music-sync"
        VIDEOS -> "connections"
        else -> null
    }

    companion object {
        const val CONTENT_MEDIA_RESULT = 916
        fun forMedia(music: Boolean) = if (music) MUSIC else VIDEOS
    }
}
