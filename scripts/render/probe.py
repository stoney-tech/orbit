from pathlib import Path
import sys, subprocess
p=sys.argv[1]
tv=p=='fire-tv'
base=Path(sys.argv[2])/p
src=Path('app/src/main/java/com/example/orbittv')
path=base/src/'MainActivity.kt'
source = Path(p)/src/path.name
s = (subprocess.check_output(["git", "show", f"{sys.argv[3]}:{source}"], text=True)
     if len(sys.argv) > 3 else source.read_text())
i=s.index('        rememberSectionPage()\n        render()',s.index('override fun onCreate('))
j=s.index('        super.onResume()',i)+len('        super.onResume()')
s=s[:i]+'''
        mode="stream"
        page="home"
        indexReady=true
        homeTitles=List(8) { CatalogueItem(it+1L,false,"Film $it","Local fixture",2025,null) }
        homeSeries=List(8) { CatalogueItem(it+20L,true,"Series $it","Local fixture",2025,null) }
        rememberSectionPage()
        render()
    }

    internal fun probeImage(): ImageView {
        val image = catalogueArtwork("file:///render-fixture.png")
        body.addView(image)
        checkNotNull(pendingVisible.remove(image)).invoke()
        return image
    }
    internal val observerCount get() = liveColors.size
    internal var renders=0
    internal val scene get() = root
    internal val routeName get() = renderedRoute
    internal val offset get() = trackList?.let { "row"+it.firstVisiblePosition+"@"+it.getChildAt(0)?.top } ?: pageScroll?.scrollY.toString()
    internal fun act(action:String) {
        when(action) {
            "details" -> {
                detailReturn=page
                selectedVideo=MediaEntry("file:///fixture.mp4","Orbit fixture",false)
                show("details")
            }
            "back" -> BACK
            "music" -> switch("music")
            "stream" -> switch("stream")
            "down", "menu", "right" -> for (key in 0..1) dispatchKeyEvent(android.view.KeyEvent(key, when(action) { "down" -> 20; "menu" -> 82; else -> 22 }))
            "scroll" -> pageScroll?.scrollTo(0,120)
            else -> show(action)
        }
    }
    override fun onResume() {
        super.onResume()
        if (indexReady) return
'''.replace('BACK','handleBack()' if tv else 'body.getChildAt(0).performClick()')+s[j:]
s=s.replace('private fun render() {','private fun render() {\n        renders++')
s=s.replace("root = OrbitGlassScene(this)", "root = OrbitGlassScene(this, false)")
path.write_text(s)
g=base/src/'OrbitLiquidGlass.kt'
s=(Path(p)/src/g.name).read_text()
i=s.index('    override fun onLayout(',s.index('class OrbitGlassScene'))
g.write_text(s[:i]+'''    var measures=0
    var layouts=0
    override fun onMeasure(w:Int,h:Int) {
        measures++
        super.onMeasure(w,h)
    }
'''+s[i:].replace('bottom: Int) {','bottom: Int) {\n        layouts++',1))
test=base/'app/src/test/java/com/example/orbittv/RenderHarness.kt'
test.write_text(Path('scripts/render/RenderHarness.kt').read_text().replace("REUSE",str(len(sys.argv) == 3).lower()).replace('IS_TV',str(tv).lower()).replace('SCREEN','w960dp-h540dp-land-mdpi' if tv else 'w390dp-h780dp-port-mdpi'))
