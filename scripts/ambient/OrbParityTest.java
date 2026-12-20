package com.example.orbittv;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import static org.junit.Assert.*;

// Standalone test using the existing scripts/ambient JUnit 4 + Robolectric 4.16.1 classpath.
// Compile with javac --release 17 and the Android SDK stubs. Run JUnitCore with the app's
// debug classes, -Drobolectric.offline=true and -Drobolectric.dependency.dir pointing to
// the cached API 34 instrumented SDK from run.py. Run separately for Android and Fire TV.
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class OrbParityTest {
    @Test public void matchesOriginalOrbPixels() throws Exception {
        var type = Class.forName("com.example.orbittv.OrbitMotionView$GlassOrb");
        var constructor = type.getDeclaredConstructor();
        constructor.setAccessible(true);
        var orb = constructor.newInstance();
        var draw = type.getDeclaredMethod("draw", Canvas.class, float.class, float.class, int.class, double.class);
        draw.setAccessible(true);
        var palette = type.getDeclaredField("facetShaders");
        palette.setAccessible(true);
        var glow = type.getDeclaredField("glow");
        glow.setAccessible(true);
        var hash = MessageDigest.getInstance("SHA-256");
        // Reuse one orb across rotations, exact and quantized tint changes, and resizes.
        for (int[] size : new int[][] {{256, 256}, {480, 270}, {180, 320}}) {
            var bitmap = Bitmap.createBitmap(size[0], size[1], Bitmap.Config.ARGB_8888);
            var canvas = new Canvas(bitmap);
            var pixels = ByteBuffer.allocate(bitmap.getByteCount());
            for (int tint : new int[] {0xff43a5cf, 0xff42a4ce, 0xffed6829}) {
                Object[] shaders = null;
                Object[] original = null;
                Object originalGlow = null;
                for (double time : new double[] {0, 0.016, 1.5, 6, 12, 23.99}) {
                    bitmap.eraseColor(0);
                    draw.invoke(orb, canvas, (float) size[0], (float) size[1], tint, time);
                    if (shaders == null) {
                        shaders = (Object[]) palette.get(orb);
                        original = shaders.clone();
                        originalGlow = glow.get(orb);
                        assertNotNull(originalGlow);
                        assertNotEquals(0, bitmap.getPixel(size[0] / 2, size[1] / 2));
                    } else {
                        assertSame(shaders, palette.get(orb));
                        assertSame(originalGlow, glow.get(orb));
                        for (int i = 0; i < shaders.length; i++) assertSame(original[i], shaders[i]);
                    }
                    pixels.clear();
                    bitmap.copyPixelsToBuffer(pixels);
                    hash.update(pixels.array());
                }
            }
            bitmap.recycle();
        }
        // SHA-256 of all 54 consecutive raw bitmaps from abb134f, API 34 native graphics.
        assertEquals("6e20d0fabfd41dbd874bcc461854b97acc137674518672b776fa3c6a9748a614", HexFormat.of().formatHex(hash.digest()));
    }
}
