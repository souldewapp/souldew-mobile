// The emulator host (core/sdhost.c) through JNI (core/jni/sdjni.c).
package app.souldew.mobile

object Native {
    init { System.loadLibrary("sdhost") }

    /** The core's info as JSON, or "!error". */
    @JvmStatic external fun start(core: String, rom: String, system: String, save: String, sram: String, options: Array<String>, ram: IntArray, paused: Boolean): String
    @JvmStatic external fun stop()
    @JvmStatic external fun input(buttons: Int, px: Int, py: Int, pressed: Int)
    @JvmStatic external fun speed(s: Float)
    @JvmStatic external fun reset()
    @JvmStatic external fun step(n: Int): Long
    /** fps, speed, frame, battery-save writes */
    @JvmStatic external fun stats(): DoubleArray
    @JvmStatic external fun ramDelta(full: Boolean): ByteArray
    @JvmStatic external fun ramWrite(addr: Int, data: ByteArray): Boolean
    @JvmStatic external fun stateSave(): ByteArray?
    @JvmStatic external fun stateLoad(data: ByteArray): Boolean
    @JvmStatic external fun flush()
    @JvmStatic external fun video(buf: java.nio.ByteBuffer, wh: IntArray, seq: LongArray): Boolean
    @JvmStatic external fun ndsSlim(input: String, out: String): Int
    @JvmStatic external fun audioStart(volume: Float)
    @JvmStatic external fun audioStop()
    @JvmStatic external fun audioVolume(v: Float)
    @JvmStatic external fun audioEnable(on: Boolean)
}
