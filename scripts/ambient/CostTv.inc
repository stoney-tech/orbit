        val background = TvAmbientRenderer()
        for (style in TvAmbientStyle.entries) {
            measure(style.name) {
                background.draw(canvas, 640f, 360f, style, 0xff080810.toInt(), color, null, true, 1f, it * .058)
            }
        }
        for (style in listOf(TvAmbientStyle.AURORA, TvAmbientStyle.VELVET_NEBULA)) {
            measure("accent-${style.name}") {
                background.draw(canvas, 640f, 360f, style, 0xff080810.toInt(), color + it, null, false, 1f, it * .12)
            }
        }
        // Exercise the optional decoded artwork branch independently of assets in the APK.
        val vivid = TvVividBackdrop(null, false, null)
        val scene = TvVividScene.VELVET_NEBULA
        vivid.draw(canvas, 640f, 360f, scene, color, null, false, 1f, 0.0)
        val art = vivid.javaClass.getDeclaredField("art").apply { isAccessible = true }.get(vivid)!!
        val image = bitmap.copy(Bitmap.Config.ARGB_8888, false)
        art.javaClass.getDeclaredField("image").apply { isAccessible = true }.set(art, image)
        measure("velvet-bitmap") {
            vivid.draw(canvas, 640f, 360f, scene, color, null, false, 1f, it * .058)
        }
