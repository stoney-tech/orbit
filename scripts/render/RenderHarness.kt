package com.example.orbittv

import android.view.*
import android.widget.TextView
import android.graphics.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.annotation.*

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34], manifest=Config.NONE, qualifiers="SCREEN")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RenderHarness {
    external fun allocations(): Long
    private fun views(v:View):List<View> = buildList {
        add(v)
        if(v is ViewGroup) repeat(v.childCount) { addAll(views(v.getChildAt(it))) }
    }

    private val info=View::class.java.getDeclaredField("mListenerInfo").apply { isAccessible=true }
    private fun listeners(v:View):Int {
        val obj=info.get(v) ?: return 0
        return obj.javaClass.declaredFields.filter { it.name.startsWith("mOn") && it.name.contains("Listener") }.sumOf {
            it.isAccessible=true
            when(val listener=it.get(obj)) {
                is Collection<*> -> listener.size
                null -> 0
                else -> 1
            }
        }
    }
    private fun hash(v:View):String {
        val bmp=Bitmap.createBitmap(v.width,v.height,Bitmap.Config.ARGB_8888)
        v.draw(Canvas(bmp))
        val buffer=java.nio.ByteBuffer.allocate(bmp.byteCount)
        bmp.copyPixelsToBuffer(buffer)
        check(buffer.array().any { it.toInt()!=0 })
        bmp.recycle()
        return java.security.MessageDigest.getInstance("SHA-256").digest(buffer.array()).joinToString("") { "%02x".format(it) }
    }
    @Test fun navigation() {
        val app=RuntimeEnvironment.getApplication()
        if(IS_TV) Shadows.shadowOf(app.packageManager).setSystemFeature("android.software.leanback",true)
        android.animation.ValueAnimator::class.java.getDeclaredMethod("setDurationScale",Float::class.javaPrimitiveType).invoke(null,0f)
        if(IS_TV) org.robolectric.shadows.ShadowWindowManagerGlobal::class.java.getDeclaredMethod("setInTouchMode",Boolean::class.javaPrimitiveType).apply { isAccessible=true }.invoke(null,false)
        val a=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val root=a.scene
        val loop=Shadows.shadowOf(android.os.Looper.getMainLooper())
        loop.idle()
        System.load(System.getProperty("render.counter"))
        val bean=java.lang.management.ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        val actions=listOf("search","settings","home","scroll","details","back","watchlist","home","music","stream") + if(IS_TV) listOf("down","menu","right") else emptyList()
        println("ROW action|route|added|removed|renders|measure|layout|bytes|objects|wallUs|cpuUs|listeners|focus|scroll|sha256")
        for(action in actions) {
            Shadows.shadowOf(a).setCurrentFocus(root.findFocus())
            val old=views(root).toSet()
            val n=a.renders
            root.measures=0
            root.layouts=0
            val cpu=bean.currentThreadCpuTime
            val mem=bean.currentThreadAllocatedBytes
            val objects=allocations()
            val start=System.nanoTime()
            a.act(action)
            loop.idle()
            val wall=(System.nanoTime()-start)/1000
            val count=allocations()-objects
            val bytes=bean.currentThreadAllocatedBytes-mem
            val elapsed=(bean.currentThreadCpuTime-cpu)/1000
            val new=views(root).toSet()
            check((old-new).none { it.isAttachedToWindow })
            if (IS_TV && action == "search") check(root.findFocus() is android.widget.EditText)
            val focus = root.findFocus()?.let { v ->
                listOfNotNull(v.tag as? String, v.contentDescription, (v as? TextView)?.text)
                    .firstOrNull { it.isNotBlank() } ?: v.javaClass.simpleName.ifBlank { v.javaClass.superclass.simpleName }
            } ?: "-"
            println("ROW "+listOf(action,a.routeName,(new-old).size,(old-new).size,a.renders-n,root.measures,root.layouts,bytes,count,wall,elapsed,new.sumOf(::listeners),focus,a.offset,hash(root)).joinToString("|"))
        }
        val brand = checkNotNull(root.findViewWithTag<android.widget.ImageView>("orbit-brand-mark"))
        check(brand.drawable != null)
        val image = a.probeImage()
        val target = com.bumptech.glide.request.target.DrawableImageViewTarget(image)
        check(target.request != null)
        val observers = a.observerCount
        val listenerCount = views(root).sumOf(::listeners) - listeners(image)
        repeat(3) {
            a.act("watchlist")
            loop.idle()
            check(!image.isAttachedToWindow && target.request == null)
            check(brand.isAttachedToWindow == REUSE)
            a.act("home")
            loop.idle()
            check(a.observerCount == observers)
            check(views(root).sumOf(::listeners) == listenerCount)
        }
        val last = checkNotNull(root.findViewWithTag<View>("orbit-brand-mark"))
        a.onConfigurationChanged(a.resources.configuration)
        loop.idle()
        check(!last.isAttachedToWindow)
    }
}
