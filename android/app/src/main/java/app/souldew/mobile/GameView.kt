// The game's picture under the transparent WebView: each screen drawn where the page placed it (CSS pixels × density),
// showing its part of the core's picture, pixels kept sharp. Refreshed on every display frame with a new picture.
package app.souldew.mobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.view.Choreographer
import android.view.View
import java.nio.ByteBuffer
import java.nio.ByteOrder

class GameView(ctx: Context) : View(ctx), Choreographer.FrameCallback {
    data class Screen(val src: Rect, val dst: RectF, val r: Float)

    @Volatile var running = false
    private var screens: List<Screen> = emptyList()
    private val buf: ByteBuffer = ByteBuffer.allocateDirect(256 * 384 * 4).order(ByteOrder.nativeOrder())
    private val wh = IntArray(2)
    private val seq = LongArray(1)
    private var bmp: Bitmap? = null
    private val paint = Paint().apply { isFilterBitmap = false; isAntiAlias = false }
    private val clip = Path()
    private var ticking = false

    init {
        setBackgroundColor(Color.rgb(0x0e, 0x13, 0x0f))
        setWillNotDraw(false)
    }

    fun start() {
        running = true
        if (!ticking) {
            ticking = true
            Choreographer.getInstance().postFrameCallback(this)
        }
    }

    fun stop() {
        running = false
        bmp = null
        seq[0] = 0
        invalidate()
    }

    fun setScreens(list: List<Screen>) {
        screens = list
        invalidate()
    }

    override fun doFrame(frameTimeNanos: Long) {
        if (running) {
            buf.clear()
            if (Native.video(buf, wh, seq) && wh[0] > 0 && wh[1] > 0) {
                var b = bmp
                if (b == null || b.width != wh[0] || b.height != wh[1]) {
                    b = Bitmap.createBitmap(wh[0], wh[1], Bitmap.Config.ARGB_8888)
                    bmp = b
                }
                buf.position(0)
                buf.limit(wh[0] * wh[1] * 4)
                b!!.copyPixelsFromBuffer(buf)
                invalidate()
            }
            Choreographer.getInstance().postFrameCallback(this)
        } else ticking = false
    }

    override fun onDraw(canvas: Canvas) {
        val b = bmp ?: return
        for (s in screens) {
            canvas.save()
            clip.reset()
            clip.addRoundRect(s.dst, s.r, s.r, Path.Direction.CW)
            canvas.clipPath(clip)
            canvas.drawBitmap(b, s.src, s.dst, paint)
            canvas.restore()
        }
    }
}
