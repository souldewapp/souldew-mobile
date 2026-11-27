// Android: the emulator host (../sdhost.c) for Kotlin (app.souldew.mobile.Native), plus the speaker through AAudio.
#include <jni.h>
#include <aaudio/AAudio.h>
#include <stdlib.h>
#include <string.h>
#include "../sdhost.h"

#define FN(name) Java_app_souldew_mobile_Native_##name

static jstring str(JNIEnv *e, const char *s) { return (*e)->NewStringUTF(e, s ? s : ""); }

JNIEXPORT jstring JNICALL FN(start)(JNIEnv *e, jclass c, jstring core, jstring rom, jstring sys, jstring save, jstring sram, jobjectArray opts, jintArray ram, jboolean paused) {
  const char *cp = (*e)->GetStringUTFChars(e, core, 0), *rp = (*e)->GetStringUTFChars(e, rom, 0), *sp = (*e)->GetStringUTFChars(e, sys, 0);
  const char *dp = (*e)->GetStringUTFChars(e, save, 0), *srp = (*e)->GetStringUTFChars(e, sram, 0);
  int no = opts ? (*e)->GetArrayLength(e, opts) : 0;
  const char **ov = calloc((size_t)no + 1, sizeof *ov);
  jstring *oj = calloc((size_t)no + 1, sizeof *oj);
  for (int i = 0; i < no; i++) {
    oj[i] = (jstring)(*e)->GetObjectArrayElement(e, opts, i);
    ov[i] = (*e)->GetStringUTFChars(e, oj[i], 0);
  }
  int nr = (*e)->GetArrayLength(e, ram);
  jint *rv = (*e)->GetIntArrayElements(e, ram, 0);
  uint32_t rr[8] = {0};
  for (int i = 0; i < nr && i < 8; i++) rr[i] = (uint32_t)rv[i];
  sd_config cfg = {cp, rp, sp, dp, srp, ov, rr, nr / 2, 1};
  char err[512] = "";
  int rc = sd_start(&cfg, paused ? 1 : 0, err, sizeof err);
  (*e)->ReleaseIntArrayElements(e, ram, rv, JNI_ABORT);
  for (int i = 0; i < no; i++) (*e)->ReleaseStringUTFChars(e, oj[i], ov[i]);
  free(ov);
  free(oj);
  (*e)->ReleaseStringUTFChars(e, core, cp), (*e)->ReleaseStringUTFChars(e, rom, rp), (*e)->ReleaseStringUTFChars(e, sys, sp);
  (*e)->ReleaseStringUTFChars(e, save, dp), (*e)->ReleaseStringUTFChars(e, sram, srp);
  if (rc) {
    char b[600];
    snprintf(b, sizeof b, "!%s", err);
    return str(e, b);
  }
  return str(e, sd_info_json());
}

JNIEXPORT void JNICALL FN(stop)(JNIEnv *e, jclass c) { sd_stop(); }
JNIEXPORT void JNICALL FN(input)(JNIEnv *e, jclass c, jint b, jint px, jint py, jint pressed) { sd_input((uint32_t)b, (int16_t)px, (int16_t)py, pressed); }
JNIEXPORT void JNICALL FN(speed)(JNIEnv *e, jclass c, jfloat s) { sd_speed(s); }
JNIEXPORT void JNICALL FN(reset)(JNIEnv *e, jclass c) { sd_reset(); }
JNIEXPORT jlong JNICALL FN(step)(JNIEnv *e, jclass c, jint n) { return (jlong)sd_step((uint32_t)n); }
JNIEXPORT jdoubleArray JNICALL FN(stats)(JNIEnv *e, jclass c) {
  double fps, spd;
  sd_stats(&fps, &spd);
  jdouble v[4] = {fps, spd, (double)sd_frame_no(), (double)sd_sram_seq()};
  jdoubleArray a = (*e)->NewDoubleArray(e, 4);
  (*e)->SetDoubleArrayRegion(e, a, 0, 4, v);
  return a;
}
JNIEXPORT jbyteArray JNICALL FN(ramDelta)(JNIEnv *e, jclass c, jboolean full) {
  size_t cap = sd_ram_delta_cap();
  uint8_t *b = malloc(cap);
  size_t n = b ? sd_ram_delta(b, cap, full) : 0;
  if (n < 4) {
    n = 4;
    if (b) memset(b, 0, 4);
  }
  jbyteArray a = (*e)->NewByteArray(e, (jsize)n);
  if (b) (*e)->SetByteArrayRegion(e, a, 0, (jsize)n, (const jbyte *)b);
  free(b);
  return a;
}
JNIEXPORT jboolean JNICALL FN(ramWrite)(JNIEnv *e, jclass c, jint addr, jbyteArray data) {
  jsize n = (*e)->GetArrayLength(e, data);
  jbyte *p = (*e)->GetByteArrayElements(e, data, 0);
  int ok = sd_ram_write((uint32_t)addr, (const uint8_t *)p, (uint32_t)n);
  (*e)->ReleaseByteArrayElements(e, data, p, JNI_ABORT);
  return ok == 1;
}
JNIEXPORT jbyteArray JNICALL FN(stateSave)(JNIEnv *e, jclass c) {
  uint8_t *b;
  size_t n;
  if (sd_state_save(&b, &n) || !b) return NULL;
  jbyteArray a = (*e)->NewByteArray(e, (jsize)n);
  (*e)->SetByteArrayRegion(e, a, 0, (jsize)n, (const jbyte *)b);
  sd_free(b);
  return a;
}
JNIEXPORT jboolean JNICALL FN(stateLoad)(JNIEnv *e, jclass c, jbyteArray data) {
  jsize n = (*e)->GetArrayLength(e, data);
  jbyte *p = (*e)->GetByteArrayElements(e, data, 0);
  int rc = sd_state_load((const uint8_t *)p, (size_t)n);
  (*e)->ReleaseByteArrayElements(e, data, p, JNI_ABORT);
  return rc == 0;
}
JNIEXPORT void JNICALL FN(flush)(JNIEnv *e, jclass c) { sd_sram_flush(); }
/** The last picture into a direct ByteBuffer (RGBA); wh[0..1] = size, seq[0] = its number. true when a new one came. */
JNIEXPORT jboolean JNICALL FN(video)(JNIEnv *e, jclass c, jobject buf, jintArray wh, jlongArray seqa) {
  void *p = (*e)->GetDirectBufferAddress(e, buf);
  jlong cap = (*e)->GetDirectBufferCapacity(e, buf);
  if (!p) return JNI_FALSE;
  jlong sq;
  (*e)->GetLongArrayRegion(e, seqa, 0, 1, &sq);
  uint64_t s = (uint64_t)sq;
  int w = 0, h = 0;
  int ok = sd_video_copy(p, (size_t)cap, &w, &h, &s);
  if (ok) {
    jint v[2] = {w, h};
    (*e)->SetIntArrayRegion(e, wh, 0, 2, v);
    jlong ns = (jlong)s;
    (*e)->SetLongArrayRegion(e, seqa, 0, 1, &ns);
  }
  return ok ? JNI_TRUE : JNI_FALSE;
}
JNIEXPORT jint JNICALL FN(ndsSlim)(JNIEnv *e, jclass c, jstring in, jstring out) {
  const char *a = (*e)->GetStringUTFChars(e, in, 0), *b = (*e)->GetStringUTFChars(e, out, 0);
  int rc = sd_nds_slim(a, b, 512 * 1024);
  (*e)->ReleaseStringUTFChars(e, in, a), (*e)->ReleaseStringUTFChars(e, out, b);
  return rc;
}

// ---- sound: AAudio pulls from the host's ring -----------------------------------------------------------------------------
static AAudioStream *stream;
static float volume = 0.8f;
static aaudio_data_callback_result_t on_audio(AAudioStream *s, void *user, void *data, int32_t frames) {
  int16_t *out = data;
  sd_audio_read(out, (size_t)frames);
  if (volume < 0.999f)
    for (int32_t i = 0; i < frames * 2; i++) out[i] = (int16_t)(out[i] * volume);
  return AAUDIO_CALLBACK_RESULT_CONTINUE;
}
JNIEXPORT void JNICALL FN(audioStart)(JNIEnv *e, jclass c, jfloat vol) {
  volume = vol;
  if (stream) return;
  AAudioStreamBuilder *b;
  if (AAudio_createStreamBuilder(&b) != AAUDIO_OK) return;
  AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_I16);
  AAudioStreamBuilder_setChannelCount(b, 2);
  AAudioStreamBuilder_setSampleRate(b, (int32_t)sd_sample_rate());
  AAudioStreamBuilder_setPerformanceMode(b, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
  AAudioStreamBuilder_setDataCallback(b, on_audio, NULL);
  if (AAudioStreamBuilder_openStream(b, &stream) == AAUDIO_OK) {
    sd_audio_enable(1);
    AAudioStream_requestStart(stream);
  } else stream = NULL;
  AAudioStreamBuilder_delete(b);
}
JNIEXPORT void JNICALL FN(audioStop)(JNIEnv *e, jclass c) {
  sd_audio_enable(0);
  if (!stream) return;
  AAudioStream_requestStop(stream);
  AAudioStream_close(stream);
  stream = NULL;
}
JNIEXPORT void JNICALL FN(audioVolume)(JNIEnv *e, jclass c, jfloat v) { volume = v; }
JNIEXPORT void JNICALL FN(audioEnable)(JNIEnv *e, jclass c, jboolean on) { sd_audio_enable(on); }
