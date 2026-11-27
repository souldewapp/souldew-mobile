// souldew mobile's emulator host (see sdhost.h). Built from the desktop host (native/retro-host/retrohost.c): the same
// libretro environment, the same RAM regions found through the core's memory map, the same "settled" battery save and
// the same pacing – only in-process, with calls instead of a pipe.
#include "sdhost.h"
#include "sdhost_ext.h"
#include "libretro.h"
#ifdef SD_LINK
#include "sdlink.h" // (iOS: link sessions – the desktop's link host in the app; Android: not yet)
#endif

#include <dlfcn.h>
#include <errno.h>
#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __ANDROID__
#include <android/log.h>
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "sdhost", __VA_ARGS__)
#else
#define LOGI(...) (fprintf(stderr, "sdhost: " __VA_ARGS__), fputc('\n', stderr))
#endif

#define EXP RETRO_ENVIRONMENT_EXPERIMENTAL
#define IS(cmd, k) (((cmd) & ~EXP) == ((k) & ~EXP))

// A link session runs (core/sdlink.c): the play view's picture, sound, RAM mirror and buttons are its local seat's; the
// game of this host stands paused under it until the session hands the console back (the shell restarts it from there).
static atomic_int ext_on;
// this core's battery save is older than the session's (the link host wrote the run's save since): never written again –
// the shell starts the core afresh from the session's save and state once the session is over
static atomic_int sram_stale;
#ifdef SD_LINK
#define LINKED() atomic_load(&ext_on)
#else
#define LINKED() 0
#endif

static double now_s(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (double)ts.tv_sec + ts.tv_nsec / 1e9;
}
static void sleep_s(double s) {
  if (s <= 0) return;
  struct timespec ts = {(time_t)s, (long)((s - (time_t)s) * 1e9)};
  while (nanosleep(&ts, &ts) == -1 && errno == EINTR) {
  }
}

// ---- the core ------------------------------------------------------------------------------------------------------
static struct {
  void (*init)(void);
  void (*deinit)(void);
  void (*set_environment)(retro_environment_t);
  void (*set_video_refresh)(retro_video_refresh_t);
  void (*set_audio_sample)(retro_audio_sample_t);
  void (*set_audio_sample_batch)(retro_audio_sample_batch_t);
  void (*set_input_poll)(retro_input_poll_t);
  void (*set_input_state)(retro_input_state_t);
  void (*get_system_info)(struct retro_system_info *);
  void (*get_system_av_info)(struct retro_system_av_info *);
  void (*set_controller_port_device)(unsigned, unsigned);
  bool (*load_game)(const struct retro_game_info *);
  void (*unload_game)(void);
  void (*run)(void);
  void (*reset)(void);
  size_t (*serialize_size)(void);
  bool (*serialize)(void *, size_t);
  bool (*unserialize)(const void *, size_t);
  void *(*get_memory_data)(unsigned);
  size_t (*get_memory_size)(unsigned);
} core;
static void *core_lib;

#define MAX_OPTIONS 64
static struct { char *key, *value; } options[MAX_OPTIONS];
static int options_n;
static char *dir_system, *dir_save, *path_sram, *path_rom, *path_core;
static int want_rgba;

static int fastforwarding, options_follow_turbo, options_changed;
/** An option set to "turbo" is "enabled" while fast-forwarding and "disabled" at 1× (the core is told when it flips). */
static const char *core_option(const char *key) {
  for (int i = 0; i < options_n; i++)
    if (!strcmp(options[i].key, key)) return strcmp(options[i].value, "turbo") ? options[i].value : fastforwarding ? "enabled" : "disabled";
  return NULL;
}

static struct retro_memory_descriptor *memmap;
static unsigned memmap_n;
static int memmap_dirty;
static enum retro_pixel_format pixfmt = RETRO_PIXEL_FORMAT_0RGB1555;

// ---- input ---------------------------------------------------------------------------------------------------------
static pthread_mutex_t in_lock = PTHREAD_MUTEX_INITIALIZER;
static struct {
  uint32_t buttons;
  int16_t px, py;
  uint8_t pressed;
} input;
// a tap is often shorter than games look at the touch screen: every touch counts for at least this many frames
#define TOUCH_MIN_FRAMES 4
static int touch_latch;

static void input_poll(void) {}
static int16_t input_state(unsigned port, unsigned device, unsigned index, unsigned id) {
  if (port) return 0;
  int16_t v = 0;
  pthread_mutex_lock(&in_lock);
  switch (device & RETRO_DEVICE_MASK) {
  case RETRO_DEVICE_JOYPAD:
    v = id == RETRO_DEVICE_ID_JOYPAD_MASK ? (int16_t)(input.buttons & 0xffff) : (int16_t)((input.buttons >> id) & 1);
    break;
  case RETRO_DEVICE_POINTER:
    if (index == 0) {
      const int down = input.pressed || touch_latch > 0;
      if (id == RETRO_DEVICE_ID_POINTER_X) v = input.px;
      else if (id == RETRO_DEVICE_ID_POINTER_Y) v = input.py;
      else if (id == RETRO_DEVICE_ID_POINTER_PRESSED) v = (int16_t)down;
      else if (id == RETRO_DEVICE_ID_POINTER_COUNT) v = down ? 1 : 0;
    }
    break;
  }
  pthread_mutex_unlock(&in_lock);
  return v;
}

void sd_input(uint32_t buttons, int16_t px, int16_t py, int pressed) {
#ifdef SD_LINK
  if (LINKED()) return sdl_input(buttons, px, py, pressed);
#endif
  pthread_mutex_lock(&in_lock);
  if (pressed && !input.pressed) touch_latch = TOUCH_MIN_FRAMES;
  input.buttons = buttons;
  if (pressed || !touch_latch) input.px = px, input.py = py;
  input.pressed = (uint8_t)(pressed != 0);
  pthread_mutex_unlock(&in_lock);
}

// ---- audio: a ring the speaker callback drains ------------------------------------------------------------------------
#define RING (1 << 15) // stereo frames (~1 s at 32 kHz)
static int16_t ring[RING * 2];
static size_t ring_r, ring_w; // frame counters (wrap by mask)
static pthread_mutex_t au_lock = PTHREAD_MUTEX_INITIALIZER;
static int audio_on = 1, audio_wanted = 1;
static double sample_rate = 32768;

static void ring_put(const int16_t *d, size_t frames) {
  for (size_t i = 0; i < frames; i++) {
    if (ring_w - ring_r >= RING) ring_r = ring_w - RING + 1; // full: the oldest goes
    size_t k = (ring_w & (RING - 1)) * 2;
    ring[k] = d[i * 2], ring[k + 1] = d[i * 2 + 1];
    ring_w++;
  }
  // keep the latency short: more than ~150 ms waiting means the speaker fell behind – drop the oldest
  size_t max = (size_t)(sample_rate * 0.15);
  if (ring_w - ring_r > max) ring_r = ring_w - max;
}

// ---- turbo audio: what plays while fast-forwarding (the desktop's Settings › Turbo music, web/lib/turboaudio.mjs) --------
// "music" (default): the sound chip mixes music and effects into one signal, so the game's sound is recorded at 1× and,
// while fast-forwarding, the recorded music goes on at its normal pitch. The jump back comes from a similarity search
// like the desktop's: a dozen band energies every 1024 samples, the last seconds compared with every earlier stretch,
// the best match aligned to the sample and crossfaded – so it sounds like the music simply continues. No convincing
// repeat: a "bed" – back at least 12 s with a long crossfade. Nothing recorded yet: quiet (like the desktop).
// "original": the game's own fast-forward sound at normal pitch, in pieces (a block of every `speed` blocks).
// "mute": silence.
enum { TA_MUSIC, TA_ORIGINAL, TA_MUTE };
static atomic_int ta_mode = TA_MUSIC;
#define HOP 1024
#define BANDS 12
#define REC_SEC 40
static int16_t *rec;        // the 1× sound, a ring of rec_cap frames by absolute position
static float *feat;         // per hop: BANDS log energies (ring of feat_cap hops)
static size_t rec_cap, feat_cap;
static uint64_t rec_w, rec_from; // frames ever recorded; the oldest still continuous (after a jump: a state, a reset)
static float bq_c[BANDS][5], bq_z[BANDS][2], band_acc[BANDS];
static unsigned hop_n;
// the loop being played (absolute positions in rec), read by the speaker callback under au_lock
static int ta_playing;
static uint64_t lp_pos, lp_start, lp_end;
static unsigned lp_xf;
static uint64_t ff_blocks; // "original": blocks of the fast-forward sound seen

static void ta_alloc(void) {
  free(rec), free(feat);
  rec_cap = (size_t)(sample_rate * REC_SEC);
  feat_cap = rec_cap / HOP + 2;
  rec = malloc(rec_cap * 4);
  feat = malloc(feat_cap * BANDS * sizeof(float));
  if (!rec || !feat) free(rec), free(feat), rec = NULL, feat = NULL, rec_cap = feat_cap = 0;
  rec_w = rec_from = 0;
  hop_n = 0;
  memset(bq_z, 0, sizeof bq_z), memset(band_acc, 0, sizeof band_acc);
  // band-pass filters (RBJ, constant 0 dB peak), log-spaced 110 Hz … 7 kHz
  for (int k = 0; k < BANDS; k++) {
    double f = 110.0 * pow(7000.0 / 110.0, k / (double)(BANDS - 1)), w = 2 * M_PI * f / sample_rate, q = 2.0;
    double al = sin(w) / (2 * q), a0 = 1 + al;
    bq_c[k][0] = (float)(al / a0), bq_c[k][1] = 0, bq_c[k][2] = (float)(-al / a0);
    bq_c[k][3] = (float)(-2 * cos(w) / a0), bq_c[k][4] = (float)((1 - al) / a0);
  }
}
/** The recording goes on from here as a new piece (a loaded state, a reset: what came before doesn't continue). */
static void ta_cut(void) { rec_from = rec_w - rec_w % HOP + (rec_w % HOP ? HOP : 0), hop_n = 0; }

static void ta_record(const int16_t *d, size_t frames) {
  if (!rec) return;
  for (size_t i = 0; i < frames; i++) {
    size_t k = (size_t)(rec_w % rec_cap) * 2;
    rec[k] = d[i * 2], rec[k + 1] = d[i * 2 + 1];
    const float x = (d[i * 2] + d[i * 2 + 1]) * (1.0f / 65536);
    for (int b = 0; b < BANDS; b++) {
      const float *c = bq_c[b];
      float *z = bq_z[b];
      const float y = c[0] * x + z[0];
      z[0] = c[1] * x - c[3] * y + z[1];
      z[1] = c[2] * x - c[4] * y;
      band_acc[b] += y * y;
    }
    rec_w++;
    if (++hop_n >= HOP || rec_w % HOP == 0) {
      float *f = feat + (size_t)((rec_w - 1) / HOP % feat_cap) * BANDS;
      for (int b = 0; b < BANDS; b++) f[b] = logf(1e-9f + band_acc[b] / HOP), band_acc[b] = 0;
      hop_n = 0;
    }
  }
  if (rec_w - rec_from > rec_cap - HOP) rec_from = rec_w - (rec_cap - HOP); // the ring wrapped: the oldest went
}

static inline float rec_mono(uint64_t pos) {
  size_t k = (size_t)(pos % rec_cap) * 2;
  return (rec[k] + rec[k + 1]) * 0.5f;
}
/** Similarity of the hop windows ending at hop a and hop b (W hops each): Pearson correlation of the band energies. */
static float ta_score(uint64_t a, uint64_t b, unsigned W) {
  double sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  const unsigned n = W * BANDS;
  for (unsigned h = 0; h < W; h++) {
    const float *fa = feat + (size_t)((a - W + h) % feat_cap) * BANDS, *fb = feat + (size_t)((b - W + h) % feat_cap) * BANDS;
    for (int k = 0; k < BANDS; k++) sa += fa[k], sb += fb[k], saa += fa[k] * fa[k], sbb += fb[k] * fb[k], sab += fa[k] * fb[k];
  }
  const double va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  return va <= 1e-9 || vb <= 1e-9 ? 0.0f : (float)((sab - sa * sb / n) / sqrt(va * vb));
}

/** Fast-forward starts ("music"): finds where the recorded music goes on and sets up the loop. 0 = nothing to play. */
static int ta_start(void) {
  if (!rec || ta_mode != TA_MUSIC) return 0;
  const uint64_t end = rec_w - rec_w % HOP, from = rec_from;
  const double sr = sample_rate;
  if (end <= from || end - from < (uint64_t)(sr * 3.5)) return 0; // not enough recorded: quiet (desktop: MIN_PLAY)
  const uint64_t he = end / HOP, hf = (from + HOP - 1) / HOP;
  const unsigned W = (unsigned)(3.0 * sr / HOP);            // compare the last ~3 s
  const uint64_t minBack = (uint64_t)(6.0 * sr / HOP);       // a loop shorter than 6 s repeats a phrase, not the song
  float best = -1;
  uint64_t bestHop = 0;
  for (uint64_t e = he > minBack ? he - minBack : 0; he >= hf + minBack + W && e >= hf + W; e--) {
    float sc = ta_score(he, e, W);
    if (sc > best) best = sc, bestHop = e;
  }
  uint64_t start;
  unsigned xf;
  if (best >= 0.8f) {
    start = bestHop * HOP;
    xf = (unsigned)(sr * 0.03);
    // align to the sample: the piece before the jump against the piece before the new start (±1 hop)
    const unsigned L = 2048;
    double bestC = -1e30;
    int64_t bestO = 0;
    for (int64_t o = -HOP; o <= HOP; o += 2) {
      const uint64_t st = start + o;
      if (st < from + L + xf || st >= end) continue;
      double c = 0;
      for (unsigned i = 0; i < L; i += 2) c += rec_mono(end - L + i) * rec_mono(st - L + i);
      if (c > bestC) bestC = c, bestO = o;
    }
    start += bestO;
  } else {
    // no convincing repeat: a music bed – back at least 12 s (or as far as there is), a long crossfade
    const uint64_t avail = end - from, back = avail >= (uint64_t)(sr * 24) ? avail / 2 : avail * 2 / 3;
    start = end - back;
    xf = (unsigned)(sr * (back > sr * 6 ? 1.5 : 0.3));
  }
  if (start < from + xf) start = from + xf;
  if (start >= end || xf * 2 > end - start) return 0;
  pthread_mutex_lock(&au_lock);
  lp_start = start, lp_end = end, lp_pos = start, lp_xf = xf;
  ta_playing = 1;
  ring_r = ring_w;
  pthread_mutex_unlock(&au_lock);
  return 1;
}
static void ta_stop(void) {
  pthread_mutex_lock(&au_lock);
  ta_playing = 0;
  ring_r = ring_w;
  pthread_mutex_unlock(&au_lock);
}
/** The loop's next frames (speaker callback, au_lock held). */
static void ta_play(int16_t *dst, size_t frames) {
  for (size_t i = 0; i < frames; i++) {
    float l, r;
    size_t k = (size_t)(lp_pos % rec_cap) * 2;
    l = rec[k], r = rec[k + 1];
    const uint64_t left = lp_end - lp_pos;
    if (left <= lp_xf) {
      // crossfade into the loop's start: equal power
      const float t = 1.0f - (float)left / (float)(lp_xf ? lp_xf : 1);
      const size_t k2 = (size_t)((lp_start - left) % rec_cap) * 2;
      const float a = cosf(t * (float)M_PI_2), b = sinf(t * (float)M_PI_2);
      l = l * a + rec[k2] * b, r = r * a + rec[k2 + 1] * b;
    }
    dst[i * 2] = (int16_t)fmaxf(-32768.0f, fminf(32767.0f, l));
    dst[i * 2 + 1] = (int16_t)fmaxf(-32768.0f, fminf(32767.0f, r));
    if (++lp_pos >= lp_end) lp_pos = lp_start;
  }
}
/** "original": a block of the fast-forward sound out of every `speed` blocks, faded at its edges. */
static void ta_original(const int16_t *d, size_t frames, float spd) {
  const unsigned every = spd > 8 ? 8 : spd < 1 ? 1 : (unsigned)lroundf(spd), B = 1024, F = 64;
  int16_t tmp[2048];
  size_t done = 0;
  while (done < frames) {
    const uint64_t blk = ff_blocks / B;
    const size_t inBlk = (size_t)(ff_blocks % B), n = frames - done < B - inBlk ? frames - done : B - inBlk;
    if (blk % every == 0 && n <= 1024) {
      for (size_t i = 0; i < n; i++) {
        const size_t p = inBlk + i;
        const float g = p < F ? (float)p / F : p >= B - F ? (float)(B - 1 - p) / F : 1.0f;
        tmp[i * 2] = (int16_t)(d[(done + i) * 2] * g), tmp[i * 2 + 1] = (int16_t)(d[(done + i) * 2 + 1] * g);
      }
      ring_put(tmp, n);
    }
    ff_blocks += n, done += n;
  }
}

static float turbo_speed = 1;
static void audio_push(const int16_t *d, size_t frames) {
  if (!audio_on || !audio_wanted || !frames) return;
  if (fastforwarding) {
    if (ta_mode != TA_ORIGINAL) return;
    pthread_mutex_lock(&au_lock);
    ta_original(d, frames, turbo_speed);
    pthread_mutex_unlock(&au_lock);
    return;
  }
  ta_record(d, frames); // (only this thread writes the recording; the speaker reads it only while fast-forwarding)
  pthread_mutex_lock(&au_lock);
  ring_put(d, frames);
  pthread_mutex_unlock(&au_lock);
}
static void audio_sample(int16_t l, int16_t r) {
  int16_t s[2] = {l, r};
  audio_push(s, 1);
}
static size_t audio_batch(const int16_t *d, size_t frames) {
  audio_push(d, frames);
  return frames;
}
static double out_energy, out_frames; // what went to the speaker since the last sd_audio_level (tests)
static void out_measure(const int16_t *d, size_t frames) {
  double e = 0;
  for (size_t i = 0; i < frames * 2; i++) e += (double)d[i] * d[i];
  out_energy += e, out_frames += frames;
}
size_t sd_audio_read(int16_t *dst, size_t frames) {
  pthread_mutex_lock(&au_lock);
  if (ta_playing && rec) {
    ta_play(dst, frames);
    out_measure(dst, frames);
    pthread_mutex_unlock(&au_lock);
    return frames;
  }
  size_t have = ring_w - ring_r, n = have < frames ? have : frames;
  for (size_t i = 0; i < n; i++) {
    size_t k = ((ring_r + i) & (RING - 1)) * 2;
    dst[i * 2] = ring[k], dst[i * 2 + 1] = ring[k + 1];
  }
  ring_r += n;
  if (n < frames) memset(dst + n * 2, 0, (frames - n) * 2 * sizeof *dst);
  out_measure(dst, frames);
  pthread_mutex_unlock(&au_lock);
  return n;
}
double sd_audio_level(int *looping) {
  pthread_mutex_lock(&au_lock);
  double rms = out_frames > 0 ? sqrt(out_energy / (out_frames * 2)) / 32768 : 0;
  out_energy = out_frames = 0;
  if (looping) *looping = ta_playing;
  pthread_mutex_unlock(&au_lock);
  return rms;
}
double sd_sample_rate(void) { return sample_rate; }
void sd_audio_enable(int on) {
  pthread_mutex_lock(&au_lock);
  audio_wanted = on != 0;
  ring_r = ring_w;
  pthread_mutex_unlock(&au_lock);
}
void sd_turbo_audio(int mode) { ta_mode = mode == TA_ORIGINAL || mode == TA_MUTE ? mode : TA_MUSIC; }

// ---- video: converted to 32-bit right away, handed over under a lock ------------------------------------------------------
static pthread_mutex_t vid_lock = PTHREAD_MUTEX_INITIALIZER;
static uint32_t *frame_px; // the last picture, 32-bit in the order the platform wants
static size_t frame_cap;
static int frame_w, frame_h;
static uint64_t frame_seq;
static int want_frame = 1;
static void (*frame_notify)(void);
static atomic_int frame_armed = 1;

// One row into 32-bit pixels – memory order BGRA (iOS: little-endian 32-bit, alpha first, skipped) or RGBA (Android
// ARGB_8888 bitmaps). Branch-free inner loops the compiler vectorizes: this runs for every pixel of every frame.
static void convert_row(uint32_t *restrict out, const uint8_t *restrict row, unsigned w) {
  if (pixfmt == RETRO_PIXEL_FORMAT_XRGB8888) {
    const uint32_t *in = (const uint32_t *)row;
    if (!want_rgba)
      for (unsigned x = 0; x < w; x++) out[x] = in[x] | 0xff000000u; // XRGB is already BGRA in memory
    else
      for (unsigned x = 0; x < w; x++) {
        uint32_t c = in[x];
        out[x] = 0xff000000u | ((c & 0xffu) << 16) | (c & 0xff00u) | ((c >> 16) & 0xffu);
      }
  } else if (pixfmt == RETRO_PIXEL_FORMAT_RGB565) {
    const uint16_t *in = (const uint16_t *)row;
    for (unsigned x = 0; x < w; x++) {
      uint32_t c = in[x], r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
      r = (r << 3) | (r >> 2), g = (g << 2) | (g >> 4), b = (b << 3) | (b >> 2);
      out[x] = want_rgba ? (0xff000000u | (b << 16) | (g << 8) | r) : (0xff000000u | (r << 16) | (g << 8) | b);
    }
  } else {
    const uint16_t *in = (const uint16_t *)row;
    for (unsigned x = 0; x < w; x++) {
      uint32_t c = in[x], r = (c >> 10) & 31, g = (c >> 5) & 31, b = c & 31;
      r = (r << 3) | (r >> 2), g = (g << 3) | (g >> 2), b = (b << 3) | (b >> 2);
      out[x] = want_rgba ? (0xff000000u | (b << 16) | (g << 8) | r) : (0xff000000u | (r << 16) | (g << 8) | b);
    }
  }
}

// the previous frame as the core gave it: a frame that's the same again (a menu, text, a still scene – GB/GBA cores
// hand every frame over, changed or not) isn't a new picture: no conversion, no copy for the shell, no new layer
// contents for the compositor (measured in the Simulator: the render server's CPU halves on a still GB screen)
static uint8_t *prev_src;
static size_t prev_cap, prev_len;
static unsigned prev_w, prev_h;

static void video_refresh(const void *data, unsigned w, unsigned h, size_t pitch) {
  if (!data || !w || !h || data == RETRO_HW_FRAME_BUFFER_VALID || !want_frame) return;
  const size_t len = (size_t)pitch * (h - 1) + (size_t)w * (pixfmt == RETRO_PIXEL_FORMAT_XRGB8888 ? 4 : 2);
  if (prev_src && w == prev_w && h == prev_h && len == prev_len && !memcmp(prev_src, data, len)) return;
  if (len > prev_cap) {
    uint8_t *b = realloc(prev_src, len);
    if (b) prev_src = b, prev_cap = len;
  }
  if (prev_src && len <= prev_cap) memcpy(prev_src, data, len), prev_len = len, prev_w = w, prev_h = h;
  else prev_len = 0;
  pthread_mutex_lock(&vid_lock);
  size_t need = (size_t)w * h;
  if (need > frame_cap) {
    uint32_t *b = realloc(frame_px, need * 4);
    if (!b) {
      pthread_mutex_unlock(&vid_lock);
      return;
    }
    frame_px = b, frame_cap = need;
  }
  for (unsigned y = 0; y < h; y++) convert_row(frame_px + (size_t)y * w, (const uint8_t *)data + y * pitch, w);
  frame_w = (int)w, frame_h = (int)h;
  frame_seq++;
  pthread_mutex_unlock(&vid_lock);
  // tell the shell there's a new picture (once until it took one): it presents on this instead of asking at every
  // display refresh – no wake-ups while the picture stands still, and the display may idle down (ProMotion)
  if (frame_notify && atomic_exchange(&frame_armed, 0)) frame_notify();
}

void sd_set_frame_notify(void (*cb)(void)) {
  frame_notify = cb;
  atomic_store(&frame_armed, 1);
}
void sd_frame_rearm(void) { atomic_store(&frame_armed, 1); }
void sd_video_size(int *w, int *h) {
  pthread_mutex_lock(&vid_lock);
  *w = frame_px ? frame_w : 0, *h = frame_px ? frame_h : 0;
  pthread_mutex_unlock(&vid_lock);
}

int sd_video_copy_rows(void *dst, size_t stride, int maxw, int maxh, int *w, int *h, uint64_t *seq) {
  int ok = 0;
  pthread_mutex_lock(&vid_lock);
  if (frame_px && frame_seq != *seq && frame_w <= maxw && frame_h <= maxh && stride >= (size_t)frame_w * 4) {
    if (stride == (size_t)frame_w * 4) memcpy(dst, frame_px, (size_t)frame_w * frame_h * 4);
    else
      for (int y = 0; y < frame_h; y++) memcpy((uint8_t *)dst + (size_t)y * stride, frame_px + (size_t)y * frame_w, (size_t)frame_w * 4);
    *w = frame_w, *h = frame_h, *seq = frame_seq;
    ok = 1;
  }
  pthread_mutex_unlock(&vid_lock);
  return ok;
}

uint64_t sd_video_seq(void) {
  pthread_mutex_lock(&vid_lock);
  uint64_t s = frame_seq;
  pthread_mutex_unlock(&vid_lock);
  return s;
}

int sd_video_copy(void *dst, size_t cap, int *w, int *h, uint64_t *seq) {
  int ok = 0;
  pthread_mutex_lock(&vid_lock);
  if (frame_px && frame_seq != *seq && (size_t)frame_w * frame_h * 4 <= cap) {
    memcpy(dst, frame_px, (size_t)frame_w * frame_h * 4);
    *w = frame_w, *h = frame_h, *seq = frame_seq;
    ok = 1;
  }
  pthread_mutex_unlock(&vid_lock);
  return ok;
}

// ---- a link session's picture, sound and saves (core/sdlink.c) – sdhost_ext.h ------------------------------------------
void sd_ext_attach(int on) {
  if (on) atomic_store(&sram_stale, 1);
  atomic_store(&ext_on, on ? 1 : 0);
  pthread_mutex_lock(&au_lock);
  ring_r = ring_w; // (the other source's sound starts fresh)
  pthread_mutex_unlock(&au_lock);
}
int sd_ext_attached(void) { return atomic_load(&ext_on); }

void sd_ext_video565(const uint16_t *in, unsigned w, unsigned h) {
  if (!in || !w || !h) return;
  pthread_mutex_lock(&vid_lock);
  const size_t need = (size_t)w * h;
  if (need > frame_cap) {
    uint32_t *b = realloc(frame_px, need * 4);
    if (!b) {
      pthread_mutex_unlock(&vid_lock);
      return;
    }
    frame_px = b, frame_cap = need;
  }
  uint32_t *out = frame_px;
  for (size_t i = 0; i < need; i++) {
    uint32_t c = in[i], r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
    r = (r << 3) | (r >> 2), g = (g << 2) | (g >> 4), b = (b << 3) | (b >> 2);
    out[i] = want_rgba ? (0xff000000u | (b << 16) | (g << 8) | r) : (0xff000000u | (r << 16) | (g << 8) | b);
  }
  frame_w = (int)w, frame_h = (int)h;
  frame_seq++;
  pthread_mutex_unlock(&vid_lock);
  if (frame_notify && atomic_exchange(&frame_armed, 0)) frame_notify();
}

// the link host's sound comes at its own rate (SameBoy 48 kHz, mGBA 32/65 kHz, melonDS 32 kHz): linearly resampled to
// the rate the speaker was opened with (this host's core's)
static double rs_pos;
static int16_t rs_last[2];
void sd_ext_audio(const int16_t *d, size_t frames, double rate) {
  if (!audio_on || !audio_wanted || !frames || rate <= 0) return;
  const double step = rate / sample_rate;
  int16_t out[2048 * 2];
  size_t o = 0;
  pthread_mutex_lock(&au_lock);
  while (rs_pos < (double)frames) {
    const size_t i = (size_t)rs_pos;
    const double f = rs_pos - (double)i;
    const int16_t *a = i == 0 ? rs_last : d + (i - 1) * 2, *b = d + i * 2;
    out[o * 2] = (int16_t)(a[0] + (b[0] - a[0]) * f);
    out[o * 2 + 1] = (int16_t)(a[1] + (b[1] - a[1]) * f);
    if (++o == 2048) ring_put(out, o), o = 0;
    rs_pos += step;
  }
  rs_pos -= (double)frames;
  rs_last[0] = d[(frames - 1) * 2], rs_last[1] = d[(frames - 1) * 2 + 1];
  if (o) ring_put(out, o);
  pthread_mutex_unlock(&au_lock);
}

// ---- environment ---------------------------------------------------------------------------------------------------
static void core_log(enum retro_log_level level, const char *fmt, ...) {
  if (level < RETRO_LOG_WARN) return;
  char buf[1024];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  LOGI("[core] %s", buf);
}

static bool environment(unsigned cmd, void *data) {
  if (IS(cmd, RETRO_ENVIRONMENT_GET_CAN_DUPE)) { *(bool *)data = true; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_PERFORMANCE_LEVEL)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY)) { *(const char **)data = dir_system; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY)) { *(const char **)data = dir_save; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_CORE_ASSETS_DIRECTORY)) { *(const char **)data = dir_system; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_PIXEL_FORMAT)) {
    enum retro_pixel_format f = *(enum retro_pixel_format *)data;
    if (f != RETRO_PIXEL_FORMAT_XRGB8888 && f != RETRO_PIXEL_FORMAT_RGB565 && f != RETRO_PIXEL_FORMAT_0RGB1555) return false;
    pixfmt = f;
    return true;
  }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS) || IS(cmd, RETRO_ENVIRONMENT_SET_CONTROLLER_INFO)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_SET_HW_RENDER) || IS(cmd, RETRO_ENVIRONMENT_GET_PREFERRED_HW_RENDER)) return false;
  if (IS(cmd, RETRO_ENVIRONMENT_GET_VARIABLE)) {
    struct retro_variable *v = data;
    if (!v || !v->key) return false;
    v->value = core_option(v->key);
    return v->value != NULL;
  }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE)) {
    *(bool *)data = options_changed != 0;
    options_changed = 0;
    return true;
  }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION)) { *(unsigned *)data = 0; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_VARIABLES) || IS(cmd, RETRO_ENVIRONMENT_SET_CORE_OPTIONS_DISPLAY)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_SET_SUPPORT_NO_GAME)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_GET_LOG_INTERFACE)) { ((struct retro_log_callback *)data)->log = core_log; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_GEOMETRY) || IS(cmd, RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_SET_MEMORY_MAPS)) {
    const struct retro_memory_map *m = data;
    free(memmap);
    memmap_n = m->num_descriptors;
    memmap = calloc(memmap_n ? memmap_n : 1, sizeof *memmap);
    if (!memmap) { memmap_n = 0; return false; }
    memcpy(memmap, m->descriptors, memmap_n * sizeof *memmap);
    memmap_dirty = 1;
    return true;
  }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_SUPPORT_ACHIEVEMENTS) || IS(cmd, RETRO_ENVIRONMENT_SET_SERIALIZATION_QUIRKS)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_GET_INPUT_BITMASKS)) return true;
  if (IS(cmd, RETRO_ENVIRONMENT_GET_AUDIO_VIDEO_ENABLE)) { *(int *)data = 1 | 2; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_FASTFORWARDING)) { *(bool *)data = fastforwarding != 0; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_LANGUAGE)) { *(unsigned *)data = RETRO_LANGUAGE_ENGLISH; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_USERNAME)) { *(const char **)data = "souldew"; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_MESSAGE_INTERFACE_VERSION)) { *(unsigned *)data = 1; return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_MESSAGE)) { LOGI("[core message] %s", ((const struct retro_message *)data)->msg); return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_SET_MESSAGE_EXT)) { LOGI("[core message] %s", ((const struct retro_message_ext *)data)->msg); return true; }
  if (IS(cmd, RETRO_ENVIRONMENT_GET_TARGET_REFRESH_RATE)) { *(float *)data = 60.0f; return true; }
  // (SameBoy otherwise makes its sound at half the Game Boy's clock – 2 MHz; the desktop's retrohost answers the same)
  if (IS(cmd, RETRO_ENVIRONMENT_GET_TARGET_SAMPLE_RATE)) { *(unsigned *)data = 48000; return true; }
  return false;
}

// ---- RAM regions ------------------------------------------------------------------------------------------------------
#define MAX_RAM 4
#define BLOCK 1024
static struct ram_region { uint32_t addr, len; uint8_t *ptr, *shadow; } ram[MAX_RAM];
static int ram_n;

static uint8_t *mem_at(uint32_t addr, uint32_t len) {
  if (!len) return NULL;
  for (unsigned i = 0; i < memmap_n; i++) {
    const struct retro_memory_descriptor *d = &memmap[i];
    if (!d->ptr || !d->len || addr < d->start || (uint64_t)addr + len > (uint64_t)d->start + d->len) continue;
    const uint64_t last = (uint64_t)addr + len - 1;
    if (d->select && ((((uint64_t)addr ^ d->start) & d->select) || ((last ^ d->start) & d->select))) continue;
    return (uint8_t *)d->ptr + d->offset + (addr - d->start);
  }
  return NULL;
}
// ---- WATCH (Shared World): a few bytes of RAM with every frame, as the desktop's retrohost sends them (WATCHED: u32 frame,
// the ranges' bytes, 0 outside the RAM regions) – the overlay draws for exactly the picture they belong to ------------
#define WATCH_MAX 16
#define WATCH_BYTES 512
#define WRING 16
static struct { uint32_t addr, len; } watch_r[WATCH_MAX];
static int watch_n;
static struct { uint16_t len; uint8_t b[4 + WATCH_BYTES]; } wring[WRING];
static uint64_t wring_w;
static pthread_mutex_t watch_lock = PTHREAD_MUTEX_INITIALIZER;

static void capture_watch(uint32_t frame) {
  pthread_mutex_lock(&watch_lock);
  uint8_t *o = wring[wring_w % WRING].b;
  memcpy(o, &frame, 4);
  size_t at = 4;
  for (int i = 0; i < watch_n; i++) {
    const uint32_t a = watch_r[i].addr, n = watch_r[i].len;
    const uint8_t *src = NULL;
    for (int k = 0; k < ram_n && !src; k++)
      if (ram[k].ptr && a >= ram[k].addr && (uint64_t)a + n <= (uint64_t)ram[k].addr + ram[k].len) src = ram[k].ptr + (a - ram[k].addr);
    if (src) memcpy(o + at, src, n);
    else memset(o + at, 0, n);
    at += n;
  }
  wring[wring_w % WRING].len = (uint16_t)at;
  wring_w++;
  pthread_mutex_unlock(&watch_lock);
}

void sd_watch(const uint32_t *pairs, int n) {
  pthread_mutex_lock(&watch_lock);
  int k = 0;
  uint32_t total = 0;
  for (int i = 0; i < n && k < WATCH_MAX; i++) {
    const uint32_t len = pairs[i * 2 + 1];
    if (!len || total + len > WATCH_BYTES) break;
    watch_r[k].addr = pairs[i * 2], watch_r[k].len = len, total += len, k++;
  }
  watch_n = k;
  pthread_mutex_unlock(&watch_lock);
}

size_t sd_frame_pull(uint8_t *dst, size_t cap, uint64_t *seq, uint64_t *wseq, int rows) {
  // u32 count, count × { u32 len, WATCHED bytes }, then u32 has-picture, [u16 w, u16 h, w*h*4 bytes BGRA/RGBA]
  size_t o = 4;
  uint32_t count = 0;
  pthread_mutex_lock(&watch_lock);
  uint64_t from = *wseq + WRING < wring_w ? wring_w - WRING : *wseq;
  for (uint64_t i = from; i < wring_w; i++) {
    const uint16_t len = wring[i % WRING].len;
    const uint32_t l = (len + 3u) & ~3u, real = len; // (each entry padded to 4 bytes: the picture after them stays aligned for the page's Uint32Array)
    if (o + 4 + l > cap) break;
    memcpy(dst + o, &real, 4), memcpy(dst + o + 4, wring[i % WRING].b, len);
    memset(dst + o + 4 + len, 0, l - len);
    o += 4 + l, count++;
  }
  *wseq = wring_w;
  pthread_mutex_unlock(&watch_lock);
  memcpy(dst, &count, 4);
  uint32_t has = 0;
  pthread_mutex_lock(&vid_lock);
  const int h = rows > 0 && rows < frame_h ? rows : frame_h;
  if (rows >= 0 && frame_px && frame_seq != *seq && o + 8 + (size_t)frame_w * h * 4 <= cap) { // (rows < 0: only the bytes)
    has = 1;
    memcpy(dst + o, &has, 4);
    const uint16_t ww = (uint16_t)frame_w, hh = (uint16_t)h;
    memcpy(dst + o + 4, &ww, 2), memcpy(dst + o + 6, &hh, 2);
    memcpy(dst + o + 8, frame_px, (size_t)frame_w * h * 4);
    o += 8 + (size_t)frame_w * h * 4;
    *seq = frame_seq;
  } else memcpy(dst + o, &has, 4), o += 4;
  pthread_mutex_unlock(&vid_lock);
  return o;
}

static void resolve_ram(void) {
  for (int i = 0; i < ram_n; i++) {
    uint8_t *p = mem_at(ram[i].addr, ram[i].len);
    if (!p && i == 0 && core.get_memory_data && core.get_memory_size) {
      size_t n = core.get_memory_size(RETRO_MEMORY_SYSTEM_RAM);
      if (n >= ram[i].len) p = core.get_memory_data(RETRO_MEMORY_SYSTEM_RAM);
    }
    ram[i].ptr = p;
    if (p && !ram[i].shadow) ram[i].shadow = calloc(1, ram[i].len);
  }
}

// ---- requests to the emulation thread ---------------------------------------------------------------------------------
static pthread_mutex_t cmd_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cmd_cond = PTHREAD_COND_INITIALIZER;
// the speed is set from the UI thread without waiting for the emulation thread (atomic, no lock): a tap on 2× must
// never block the main thread behind a frame, a save state or a RAM copy
static _Atomic float speed = 1.0f;
static atomic_int speed_set; // sd_speed() ran: a frame step in progress ends
static int want_quit, want_reset, want_flush;
static uint64_t flush_done;
static uint32_t step_left;
static uint64_t step_done_frame, frame_no;
static int stepping;
// RAM delta: the caller's buffer, filled by the emulation thread between two frames
static uint8_t *ram_req_dst;
static size_t ram_req_cap, ram_req_out;
static int ram_req, ram_req_full;
// save states
static int state_req; // 1 save, 2 load
static uint8_t *state_buf;
static size_t state_len;
static int state_ok;
#define MAX_WRITES 64
static struct { uint32_t addr, len; uint8_t *b; } writes[MAX_WRITES];
static int writes_n;

static pthread_t emu_thread;
static int running, loaded, load_failed;
static char load_err[512];
static char info_json[600];
static double core_fps = 60;
static double stat_fps, stat_speed;

static size_t do_ram_delta(uint8_t *dst, size_t cap, int full) {
  resolve_ram();
  uint8_t *p = dst + 4;
  uint32_t count = 0;
  for (int i = 0; i < ram_n; i++) {
    struct ram_region *r = &ram[i];
    if (!r->ptr || !r->shadow) continue;
    uint32_t at = 0;
    while (at < r->len) {
      uint32_t n = r->len - at < BLOCK ? r->len - at : BLOCK;
      if (!full && !memcmp(r->ptr + at, r->shadow + at, n)) { at += n; continue; }
      uint32_t start = at;
      while (at < r->len) {
        n = r->len - at < BLOCK ? r->len - at : BLOCK;
        if (!full && !memcmp(r->ptr + at, r->shadow + at, n)) break;
        memcpy(r->shadow + at, r->ptr + at, n);
        at += n;
      }
      uint32_t addr = r->addr + start, len = at - start;
      if ((size_t)(p - dst) + 8 + len > cap) return 0;
      memcpy(p, &addr, 4);
      memcpy(p + 4, &len, 4);
      memcpy(p + 8, r->shadow + start, len);
      p += 8 + len;
      count++;
    }
  }
  memcpy(dst, &count, 4);
  return (size_t)(p - dst);
}

static int do_ram_write(uint32_t addr, const uint8_t *b, uint32_t len) {
  for (int i = 0; i < ram_n; i++) {
    const struct ram_region *r = &ram[i];
    if (!r->ptr || addr < r->addr || (uint64_t)addr + len > (uint64_t)r->addr + r->len) continue;
    memcpy(r->ptr + (addr - r->addr), b, len);
    return 1;
  }
  return 0;
}

// ---- battery save ------------------------------------------------------------------------------------------------------
static uint64_t sram_sent, sram_seen, sram_writes;
static uint64_t fnv(const uint8_t *p, size_t n) {
  uint64_t h = 1469598103934665603ull;
  for (size_t i = 0; i < n; i++) h = (h ^ p[i]) * 1099511628211ull;
  return h;
}
static void sram_get(uint8_t **p, size_t *n) {
  *p = core.get_memory_data ? core.get_memory_data(RETRO_MEMORY_SAVE_RAM) : NULL;
  *n = *p && core.get_memory_size ? core.get_memory_size(RETRO_MEMORY_SAVE_RAM) : 0;
  if (!*n) *p = NULL;
}
static void write_file_atomic(const char *path, const void *b, size_t n) {
  char tmp[1100];
  snprintf(tmp, sizeof tmp, "%s.tmp", path);
  FILE *f = fopen(tmp, "wb");
  if (!f) return;
  size_t w = fwrite(b, 1, n, f);
  int ok = fflush(f) == 0 && w == n;
  fsync(fileno(f));
  fclose(f);
  if (ok) rename(tmp, path);
  else unlink(tmp);
}
// The cartridge clock (Game Boy MBC3: Gold/Silver/Crystal) – the desktop's retrohost.c, unchanged in what it does: souldew
// keeps it in the battery save as the 48-byte footer VBA-M, mGBA and SameBoy write (u32 seconds, minutes, hours, days,
// flags, the same latched, then the u64 Unix second it was saved); SameBoy keeps it as RETRO_MEMORY_RTC (32 bytes: the
// 5 registers, the latched 5, at 16 the u64 Unix second the clock was last brought up to). The same file then carries
// the clock into a link session (the link host's SameBoy) and back.
#define RTC_FOOTER 48
#define SAMEBOY_RTC 32
static uint8_t *rtc_mem(void) {
  uint8_t *r = core.get_memory_data ? core.get_memory_data(RETRO_MEMORY_RTC) : NULL;
  return r && core.get_memory_size && core.get_memory_size(RETRO_MEMORY_RTC) == SAMEBOY_RTC ? r : NULL;
}
static int rtc_footer(uint8_t out[RTC_FOOTER]) {
  const uint8_t *r = rtc_mem();
  if (!r) return 0;
  uint32_t v[10];
  for (int i = 0; i < 10; i++) v[i] = r[i];
  memcpy(out, v, 40);
  memcpy(out + 40, r + 16, 8);
  return 1;
}
static void rtc_from_footer(const uint8_t *f) {
  uint8_t *r = rtc_mem();
  if (!r) return;
  uint32_t v[10];
  uint64_t saved;
  memcpy(v, f, sizeof v);
  memcpy(&saved, f + 40, 8);
  if (saved < 852076800ull) return; // (no real clock data – before 1997: SameBoy keeps its own)
  for (int i = 0; i < 10; i++) r[i] = (uint8_t)v[i];
  memcpy(r + 16, &saved, 8); // (SameBoy then brings the clock up to now by itself)
}

/** Writes the battery save when it changed: `force` now, else once it stopped changing (games write it in steps). */
static void check_sram(int force) {
  uint8_t *p;
  size_t n;
  sram_get(&p, &n);
  if (!p || !path_sram || atomic_load(&sram_stale)) return;
  uint64_t h = fnv(p, n);
  const int settled = h == sram_seen;
  sram_seen = h;
  if (h == sram_sent || (!force && !settled)) return;
  sram_sent = h;
  uint8_t foot[RTC_FOOTER];
  if (rtc_footer(foot)) { // (a clock cartridge: the save memory, then its clock)
    uint8_t *both = malloc(n + RTC_FOOTER);
    if (both) {
      memcpy(both, p, n), memcpy(both + n, foot, RTC_FOOTER);
      write_file_atomic(path_sram, both, n + RTC_FOOTER);
      free(both);
    }
  } else write_file_atomic(path_sram, p, n);
  __atomic_add_fetch(&sram_writes, 1, __ATOMIC_SEQ_CST);
}
static void load_sram(void) {
  uint8_t *p;
  size_t n;
  sram_get(&p, &n);
  if (!p) return;
  if (path_sram) {
    FILE *f = fopen(path_sram, "rb");
    if (f) {
      size_t got = fread(p, 1, n, f);
      uint8_t footer[RTC_FOOTER];
      if (got == n && fread(footer, 1, RTC_FOOTER, f) == RTC_FOOTER) rtc_from_footer(footer); // (a clock cartridge's)
      fclose(f);
      LOGI("battery save: %zu of %zu bytes", got, n);
    }
  }
  sram_sent = sram_seen = fnv(p, n);
}

void sd_ext_sram_written(void) { __atomic_add_fetch(&sram_writes, 1, __ATOMIC_SEQ_CST); }

// ---- loading -----------------------------------------------------------------------------------------------------------
static void *read_file(const char *path, size_t *n) {
  FILE *f = fopen(path, "rb");
  if (!f) return NULL;
  fseek(f, 0, SEEK_END);
  long len = ftell(f);
  fseek(f, 0, SEEK_SET);
  void *b = len > 0 ? malloc((size_t)len) : NULL;
  if (b && fread(b, 1, (size_t)len, f) != (size_t)len) {
    free(b);
    b = NULL;
  }
  fclose(f);
  *n = b ? (size_t)len : 0;
  return b;
}

static void json_escape(char *out, size_t cap, const char *s) {
  size_t o = 0;
  for (; *s && o + 7 < cap; s++) {
    unsigned char c = (unsigned char)*s;
    if (c == '"' || c == '\\') out[o++] = '\\', out[o++] = (char)c;
    else if (c < 0x20) o += (size_t)snprintf(out + o, cap - o, "\\u%04x", c);
    else out[o++] = (char)c;
  }
  out[o] = 0;
}

static void *rom_data;
#define SYM(field, name)                                                                   \
  do {                                                                                     \
    core.field = (void *)dlsym(core_lib, name);                                             \
    if (!core.field) { snprintf(load_err, sizeof load_err, "%s missing in the core", name); return 0; } \
  } while (0)

static int load_core(void) {
  core_lib = dlopen(path_core, RTLD_NOW | RTLD_LOCAL);
  if (!core_lib) {
    snprintf(load_err, sizeof load_err, "core not loadable: %s", dlerror());
    return 0;
  }
  SYM(init, "retro_init"); SYM(deinit, "retro_deinit"); SYM(set_environment, "retro_set_environment");
  SYM(set_video_refresh, "retro_set_video_refresh"); SYM(set_audio_sample, "retro_set_audio_sample");
  SYM(set_audio_sample_batch, "retro_set_audio_sample_batch"); SYM(set_input_poll, "retro_set_input_poll");
  SYM(set_input_state, "retro_set_input_state"); SYM(get_system_info, "retro_get_system_info");
  SYM(get_system_av_info, "retro_get_system_av_info"); SYM(load_game, "retro_load_game"); SYM(run, "retro_run");
  SYM(unload_game, "retro_unload_game");
  SYM(reset, "retro_reset"); SYM(serialize_size, "retro_serialize_size"); SYM(serialize, "retro_serialize");
  SYM(unserialize, "retro_unserialize"); SYM(get_memory_data, "retro_get_memory_data");
  SYM(get_memory_size, "retro_get_memory_size");
  core.set_controller_port_device = (void *)dlsym(core_lib, "retro_set_controller_port_device");
  core.set_environment(environment);
  core.set_video_refresh(video_refresh);
  core.set_audio_sample(audio_sample);
  core.set_audio_sample_batch(audio_batch);
  core.set_input_poll(input_poll);
  core.set_input_state(input_state);
  core.init();
  struct retro_system_info sys;
  memset(&sys, 0, sizeof sys);
  core.get_system_info(&sys);
  struct retro_game_info info = {path_rom, NULL, 0, NULL};
  if (!sys.need_fullpath) {
    size_t n = 0;
    rom_data = read_file(path_rom, &n);
    if (!rom_data) {
      snprintf(load_err, sizeof load_err, "game not readable");
      return 0;
    }
    info.data = rom_data;
    info.size = n;
  }
  if (!core.load_game(&info)) {
    snprintf(load_err, sizeof load_err, "the core couldn't load the game");
    return 0;
  }
  if (core.set_controller_port_device) core.set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
  load_sram();
  resolve_ram();
  struct retro_system_av_info av;
  memset(&av, 0, sizeof av);
  core.get_system_av_info(&av);
  core_fps = av.timing.fps > 1 ? av.timing.fps : 60.0;
  sample_rate = av.timing.sample_rate > 1000 ? av.timing.sample_rate : 32768;
  ta_alloc();
  uint8_t *sp;
  size_t sn;
  sram_get(&sp, &sn);
  char regions[256] = "";
  size_t o = 0;
  for (int i = 0; i < ram_n && o < sizeof regions - 48; i++)
    o += (size_t)snprintf(regions + o, sizeof regions - o, "%s{\"addr\":%u,\"len\":%u,\"ok\":%s}", i ? "," : "", ram[i].addr, ram[i].len, ram[i].ptr ? "true" : "false");
  char name[120], ver[80];
  json_escape(name, sizeof name, sys.library_name ? sys.library_name : "?");
  json_escape(ver, sizeof ver, sys.library_version ? sys.library_version : "?");
  snprintf(info_json, sizeof info_json,
           "{\"core\":\"%s\",\"version\":\"%s\",\"width\":%u,\"height\":%u,\"fps\":%.4f,\"sampleRate\":%.1f,\"ram\":[%s],\"saveSize\":%zu,\"stateSize\":%zu}",
           name, ver, av.geometry.base_width, av.geometry.base_height, core_fps, sample_rate, regions, sn, core.serialize_size());
  return 1;
}

// ---- the emulation thread ------------------------------------------------------------------------------------------------
static void *emu_main(void *arg) {
  (void)arg;
  int ok = load_core();
  pthread_mutex_lock(&cmd_lock);
  loaded = ok;
  load_failed = !ok;
  pthread_cond_broadcast(&cmd_cond);
  pthread_mutex_unlock(&cmd_lock);
  if (!ok) return NULL;

  double next = now_s(), last_sram = now_s(), stat_t = now_s(), awake_since = now_s(), last_pic = 0;
  uint64_t stat_frames = 0;
  for (;;) {
    pthread_mutex_lock(&cmd_lock);
    if (atomic_exchange(&speed_set, 0) && step_left) {
      step_left = 0;
      stepping = 0;
      pthread_cond_broadcast(&cmd_cond);
    }
    float spd = LINKED() ? 0.0f : speed; // (a link session shows its own consoles: this game stands still under it)
    int quit = want_quit, reset = want_reset, flush = want_flush;
    want_reset = want_flush = 0;
    for (int i = 0; i < writes_n; i++) {
      do_ram_write(writes[i].addr, writes[i].b, writes[i].len);
      free(writes[i].b);
    }
    writes_n = 0;
    if (reset) {
      core.reset();
      memmap_dirty = 1;
      ta_cut();
    }
    if (memmap_dirty) memmap_dirty = 0, resolve_ram();
    if (state_req == 1) {
      size_t n = core.serialize_size();
      uint8_t *b = n ? malloc(n) : NULL;
      state_ok = b && core.serialize(b, n);
      if (!state_ok) free(b), b = NULL, n = 0;
      state_buf = b, state_len = n, state_req = 0;
      pthread_cond_broadcast(&cmd_cond);
    } else if (state_req == 2) {
      state_ok = core.unserialize(state_buf, state_len);
      memmap_dirty = 1;
      ta_cut();
      resolve_ram();
      state_req = 0;
      pthread_cond_broadcast(&cmd_cond);
    }
    if (ram_req) {
      ram_req_out = do_ram_delta(ram_req_dst, ram_req_cap, ram_req_full);
      ram_req = 0;
      pthread_cond_broadcast(&cmd_cond);
    }
    pthread_mutex_unlock(&cmd_lock);
    if (quit) break;
    if (flush) {
      check_sram(1);
      pthread_mutex_lock(&cmd_lock);
      flush_done++;
      pthread_cond_broadcast(&cmd_cond);
      pthread_mutex_unlock(&cmd_lock);
    }
    double t = now_s();
    if (spd <= 0.0f) {
      if (fastforwarding) ta_stop(), fastforwarding = 0; // paused while fast-forwarding: the turbo music stops too
      // paused: wait for a request (RAM, a state, a speed) – every request wakes it; the timeout only covers a speed
      // change that raced the wait (sd_speed doesn't block on the lock) and the battery-save check
      pthread_mutex_lock(&cmd_lock);
      if (!want_quit && !ram_req && !state_req && speed <= 0.0f && !want_reset && !writes_n) {
        struct timespec ts;
        clock_gettime(CLOCK_REALTIME, &ts);
        ts.tv_nsec += 100 * 1000000;
        if (ts.tv_nsec >= 1000000000) ts.tv_sec++, ts.tv_nsec -= 1000000000;
        pthread_cond_timedwait(&cmd_cond, &cmd_lock, &ts);
      }
      pthread_mutex_unlock(&cmd_lock);
      if (t - last_sram >= 0.5) last_sram = t, check_sram(0);
      next = now_s();
      continue;
    }
    const int turbo = spd > 1.01f;
    if (turbo != fastforwarding && options_follow_turbo) options_changed = 1;
    turbo_speed = spd;
    if (turbo && !fastforwarding && !stepping) ta_start(); // fast-forward begins: the turbo audio takes over
    else if (!turbo && fastforwarding) ta_stop();
    fastforwarding = turbo;
    audio_on = !stepping; // test steps: no sound (fast-forward: the turbo audio decides)
    // the picture: every frame at 1×; fast-forwarding only as often as the screen can show it (~60 Hz) – the other
    // frames' 32-bit conversion was work nobody saw (and the last frame of a test step is always there)
    want_frame = !turbo || (stepping && step_left <= 1) || t - last_pic >= 1.0 / 75;
    if (want_frame) last_pic = t;
    core.run();
    if (watch_n) capture_watch((uint32_t)(frame_no + 1)); // (tagged like the desktop's WATCHED: the frame number after it)
    pthread_mutex_lock(&in_lock);
    if (touch_latch > 0) touch_latch--;
    pthread_mutex_unlock(&in_lock);
    stat_frames++;
    pthread_mutex_lock(&cmd_lock);
    frame_no++;
    if (step_left && --step_left == 0) {
      speed = 0.0f;
      stepping = 0;
      step_done_frame = frame_no;
      pthread_cond_broadcast(&cmd_cond);
    }
    pthread_mutex_unlock(&cmd_lock);
    t = now_s();
    if (t - last_sram >= 0.5) last_sram = t, check_sram(0);
    if (t - stat_t >= 0.25) {
      stat_fps = stat_frames / (t - stat_t);
      stat_speed = stat_fps / core_fps;
      stat_t = t;
      stat_frames = 0;
    }
    double wait = 0;
    if (spd >= 100.0f) next = t;
    else {
      next += 1.0 / (core_fps * spd);
      if (next < t - 0.1) next = t; // fell behind: don't race to catch up
      wait = next - now_s();
    }
    if (wait > 0) {
      sleep_s(wait);
      awake_since = now_s();
    } else if (t - awake_since > 0.1) {
      // flat out (Max, or a speed this device can't reach – the DS interpreter on a phone): a short breather every
      // 100 ms, so the touch UI, the page and the sound keep their share of the CPU on phones with few fast cores
      sleep_s(0.001);
      awake_since = now_s();
    }
  }
  check_sram(1);
  return NULL;
}

// ---- public calls ------------------------------------------------------------------------------------------------------
static char *dupstr(const char *s) { return s ? strdup(s) : NULL; }

int sd_start(const sd_config *c, int paused, char *err, size_t errcap) {
  if (running) sd_stop();
  atomic_store(&sram_stale, 0); // (a fresh start reads the save from disk: the newest one)
  memset(&core, 0, sizeof core);
  free(dir_system), free(dir_save), free(path_sram), free(path_rom), free(path_core);
  dir_system = dupstr(c->system_dir), dir_save = dupstr(c->save_dir), path_sram = dupstr(c->sram_path);
  path_rom = dupstr(c->rom_path), path_core = dupstr(c->core_path);
  want_rgba = c->rgba;
  for (int i = 0; i < options_n; i++) free(options[i].key), free(options[i].value);
  options_n = 0;
  options_follow_turbo = options_changed = fastforwarding = 0;
  for (int i = 0; c->options && c->options[i] && options_n < MAX_OPTIONS; i++) {
    const char *v = c->options[i], *eq = strchr(v, '=');
    if (!eq || eq == v) continue;
    options[options_n].key = strndup(v, (size_t)(eq - v));
    options[options_n].value = strdup(eq + 1);
    if (!strcmp(eq + 1, "turbo")) options_follow_turbo = 1;
    options_n++;
  }
  for (int i = 0; i < ram_n; i++) free(ram[i].shadow);
  memset(ram, 0, sizeof ram);
  ram_n = 0;
  for (int i = 0; i < c->ram_n && i < MAX_RAM; i++) ram[i].addr = c->ram[i * 2], ram[i].len = c->ram[i * 2 + 1], ram_n++;
  pixfmt = RETRO_PIXEL_FORMAT_0RGB1555;
  want_quit = want_reset = want_flush = 0;
  speed = paused ? 0.0f : 1.0f;
  step_left = 0, stepping = 0, frame_no = 0, frame_seq = 0, frame_w = frame_h = 0, prev_len = 0;
  loaded = load_failed = 0;
  load_err[0] = 0;
  info_json[0] = 0;
  ring_r = ring_w = 0;
  ta_playing = 0, ff_blocks = 0;
  memmap_n = 0;
  free(memmap);
  memmap = NULL;
  pthread_attr_t attr;
  pthread_attr_init(&attr);
  pthread_attr_setstacksize(&attr, 8 * 1024 * 1024); // melonDS keeps big things on the stack
  if (pthread_create(&emu_thread, &attr, emu_main, NULL)) {
    snprintf(err, errcap, "no thread");
    return -1;
  }
  pthread_attr_destroy(&attr);
  pthread_mutex_lock(&cmd_lock);
  while (!loaded && !load_failed) pthread_cond_wait(&cmd_cond, &cmd_lock);
  pthread_mutex_unlock(&cmd_lock);
  if (load_failed) {
    pthread_join(emu_thread, NULL);
    snprintf(err, errcap, "%s", load_err);
    // (the core's library stays loaded: a core that half-initialized must not be unloaded under its threads)
    return -1;
  }
  running = 1;
  return 0;
}

void sd_stop(void) {
  if (!running) return;
  pthread_mutex_lock(&cmd_lock);
  want_quit = 1;
  pthread_cond_broadcast(&cmd_cond);
  pthread_mutex_unlock(&cmd_lock);
  pthread_join(emu_thread, NULL);
  running = 0;
  if (core.unload_game) core.unload_game();
  if (core.deinit) core.deinit();
  // the library stays loaded (some cores don't survive dlclose + dlopen; loading it again is a no-op)
  free(rom_data);
  rom_data = NULL;
  pthread_mutex_lock(&vid_lock);
  frame_seq++;
  frame_w = frame_h = 0;
  pthread_mutex_unlock(&vid_lock);
}

int sd_running(void) { return running; }

void sd_speed(float s) {
  speed = isfinite(s) ? (s < 0 ? 0 : s) : 1000.0f;
  atomic_store(&speed_set, 1);
  // wakes a paused thread – only if the lock is free right away (the main thread never waits behind a frame, a save
  // state or a RAM copy); if it's held, the thread is busy and sees the new speed itself (or its wait ends ≤ 100 ms)
  if (pthread_mutex_trylock(&cmd_lock) == 0) {
    pthread_cond_broadcast(&cmd_cond);
    pthread_mutex_unlock(&cmd_lock);
  } else pthread_cond_broadcast(&cmd_cond);
}
float sd_get_speed(void) { return speed; }

void sd_reset(void) {
  pthread_mutex_lock(&cmd_lock);
  want_reset = 1;
  pthread_cond_broadcast(&cmd_cond);
  pthread_mutex_unlock(&cmd_lock);
}

uint64_t sd_step(uint32_t n) {
  if (!running || LINKED() || !n) return frame_no;
  pthread_mutex_lock(&cmd_lock);
  atomic_store(&speed_set, 0);
  step_left = n > 1000000 ? 1000000 : n;
  stepping = 1;
  speed = 1000.0f;
  step_done_frame = 0;
  pthread_cond_broadcast(&cmd_cond);
  while (running && step_left && !want_quit) pthread_cond_wait(&cmd_cond, &cmd_lock);
  uint64_t f = step_done_frame;
  pthread_mutex_unlock(&cmd_lock);
  return f;
}
uint64_t sd_frame_no(void) {
#ifdef SD_LINK
  if (LINKED()) {
    double f, s;
    uint64_t fr;
    sdl_stats(&f, &s, &fr);
    return fr;
  }
#endif
  return frame_no;
}
void sd_stats(double *fps, double *spd) {
#ifdef SD_LINK
  if (LINKED()) {
    uint64_t fr;
    return sdl_stats(fps, spd, &fr);
  }
#endif
  *fps = speed > 0 ? stat_fps : 0;
  *spd = speed > 0 ? stat_speed : 0;
}
const char *sd_info_json(void) { return info_json; }

size_t sd_ram_size(void) {
  size_t n = 0;
  for (int i = 0; i < ram_n; i++) n += ram[i].len;
  return n;
}
size_t sd_ram_delta_cap(void) {
#ifdef SD_LINK
  if (LINKED()) return sdl_ram_delta_cap();
#endif
  size_t n = 4;
  for (int i = 0; i < ram_n; i++) n += ram[i].len + 8 * (ram[i].len / BLOCK + 2);
  return n;
}
size_t sd_ram_delta(uint8_t *dst, size_t cap, int full) {
#ifdef SD_LINK
  if (LINKED()) return sdl_ram_delta(dst, cap, full);
#endif
  if (!running) return 0;
  pthread_mutex_lock(&cmd_lock);
  ram_req_dst = dst, ram_req_cap = cap, ram_req_full = full, ram_req_out = 0, ram_req = 1;
  pthread_cond_broadcast(&cmd_cond);
  while (ram_req && running) pthread_cond_wait(&cmd_cond, &cmd_lock);
  size_t out = ram_req_out;
  pthread_mutex_unlock(&cmd_lock);
  return out;
}
int sd_ram_write(uint32_t addr, const uint8_t *b, uint32_t len) {
  // (no cheats in a link session: the partners' copies of this console would differ)
  if (!running || LINKED() || !len || len > 65536) return 0;
  int inside = 0;
  for (int i = 0; i < ram_n; i++)
    if (addr >= ram[i].addr && (uint64_t)addr + len <= (uint64_t)ram[i].addr + ram[i].len) inside = 1;
  if (!inside) return 0;
  pthread_mutex_lock(&cmd_lock);
  int ok = 0;
  if (writes_n < MAX_WRITES) {
    uint8_t *c = malloc(len);
    if (c) {
      memcpy(c, b, len);
      writes[writes_n].addr = addr, writes[writes_n].len = len, writes[writes_n].b = c;
      writes_n++;
      ok = 1;
    }
  }
  pthread_cond_broadcast(&cmd_cond);
  pthread_mutex_unlock(&cmd_lock);
  return ok;
}

int sd_state_save(uint8_t **out, size_t *len) {
  *out = NULL, *len = 0;
  if (!running || LINKED()) return -1;
  pthread_mutex_lock(&cmd_lock);
  state_req = 1;
  pthread_cond_broadcast(&cmd_cond);
  while (state_req && running) pthread_cond_wait(&cmd_cond, &cmd_lock);
  int ok = state_ok;
  *out = state_buf, *len = state_len;
  state_buf = NULL, state_len = 0;
  pthread_mutex_unlock(&cmd_lock);
  return ok ? 0 : -1;
}
int sd_state_load(const uint8_t *b, size_t len) {
  if (!running || LINKED()) return -1;
  pthread_mutex_lock(&cmd_lock);
  state_buf = (uint8_t *)b, state_len = len, state_req = 2;
  pthread_cond_broadcast(&cmd_cond);
  while (state_req && running) pthread_cond_wait(&cmd_cond, &cmd_lock);
  int ok = state_ok;
  state_buf = NULL, state_len = 0;
  pthread_mutex_unlock(&cmd_lock);
  pthread_mutex_lock(&au_lock);
  ring_r = ring_w;
  pthread_mutex_unlock(&au_lock);
  return ok ? 0 : -1;
}
void sd_free(void *p) { free(p); }

void sd_sram_flush(void) {
  if (!running) return;
  pthread_mutex_lock(&cmd_lock);
  uint64_t want = flush_done + 1;
  want_flush = 1;
  pthread_cond_broadcast(&cmd_cond);
  while (running && flush_done < want && !want_quit) pthread_cond_wait(&cmd_cond, &cmd_lock);
  pthread_mutex_unlock(&cmd_lock);
}
uint64_t sd_sram_seq(void) { return __atomic_load_n(&sram_writes, __ATOMIC_SEQ_CST); }

double sd_bench(const sd_config *c, int frames, char *err, size_t errcap) {
  char e[512];
  if (sd_start(c, 1, e, sizeof e)) {
    snprintf(err, errcap, "%s", e);
    return -1;
  }
  double t0 = now_s();
  sd_step((uint32_t)frames);
  double dt = now_s() - t0;
  sd_stop();
  return frames / dt;
}

// ---- files ---------------------------------------------------------------------------------------------------------------
static uint32_t crc_table[256];
static void crc_init(void) {
  if (crc_table[1]) return;
  for (uint32_t i = 0; i < 256; i++) {
    uint32_t c = i;
    for (int k = 0; k < 8; k++) c = c & 1 ? 0xedb88320u ^ (c >> 1) : c >> 1;
    crc_table[i] = c;
  }
}
int sd_file_crc32(const char *path, uint32_t *crc, uint64_t *size) {
  crc_init();
  FILE *f = fopen(path, "rb");
  if (!f) return -1;
  static uint8_t buf[1 << 16];
  uint32_t c = 0xffffffffu;
  uint64_t total = 0;
  size_t n;
  while ((n = fread(buf, 1, sizeof buf, f)) > 0) {
    for (size_t i = 0; i < n; i++) c = crc_table[(c ^ buf[i]) & 0xff] ^ (c >> 8);
    total += n;
  }
  fclose(f);
  *crc = c ^ 0xffffffffu;
  *size = total;
  return 0;
}

static uint32_t rd32(const uint8_t *b) { return (uint32_t)b[0] | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24); }
static void wr32(uint8_t *b, uint32_t v) { b[0] = (uint8_t)v, b[1] = (uint8_t)(v >> 8), b[2] = (uint8_t)(v >> 16), b[3] = (uint8_t)(v >> 24); }

// The paths the ROM readers of shared/live open by name (romloc, romtypes, romcaps) – kept whatever their size
static const char *const KEEP[] = {"msgdata/", "poketool/personal", "poketool/trainer/", "a/0/0/2", "a/0/1/2", "a/0/1/6", "a/0/9/", NULL};

/** File id → kept by name? Walks the name table (as shared/nds.mjs listNdsFiles does). */
static void nds_mark_names(const uint8_t *fnt, uint32_t fnt_size, uint8_t *keep, uint32_t nfiles) {
  struct { uint16_t dir; char prefix[256]; } stack[64];
  int sp = 0;
  stack[sp].dir = 0xf000, stack[sp].prefix[0] = 0, sp++;
  int guard = 0;
  while (sp > 0 && guard++ < 4096) {
    sp--;
    uint16_t dir = stack[sp].dir;
    char prefix[256];
    snprintf(prefix, sizeof prefix, "%s", stack[sp].prefix);
    uint32_t entry = (uint32_t)(dir & 0xfff) * 8;
    if (entry + 8 > fnt_size) continue;
    uint32_t p = rd32(fnt + entry);
    uint32_t file = (uint32_t)fnt[entry + 4] | ((uint32_t)fnt[entry + 5] << 8);
    int n_entries = 0;
    while (p < fnt_size && n_entries++ < 65536) {
      uint8_t len = fnt[p++];
      if (!len) break;
      int is_dir = len & 0x80, n = len & 0x7f;
      if (p + (uint32_t)n + (is_dir ? 2u : 0u) > fnt_size) break;
      char path[256];
      snprintf(path, sizeof path, "%s%.*s", prefix, n, (const char *)fnt + p);
      p += (uint32_t)n;
      if (is_dir) {
        uint16_t sub = (uint16_t)(fnt[p] | (fnt[p + 1] << 8));
        p += 2;
        if (sp < 64) {
          stack[sp].dir = sub;
          snprintf(stack[sp].prefix, sizeof stack[sp].prefix, "%s/", path);
          sp++;
        }
      } else {
        for (int k = 0; KEEP[k]; k++)
          if (!strncmp(path, KEEP[k], strlen(KEEP[k])) && file < nfiles) keep[file] = 1;
        file++;
      }
    }
  }
}

int sd_nds_slim(const char *in, const char *out, uint32_t max_file) {
  FILE *f = fopen(in, "rb");
  if (!f) return -1;
  fseek(f, 0, SEEK_END);
  long total = ftell(f);
  uint8_t hdr[0x4000];
  fseek(f, 0, SEEK_SET);
  if (total < 0x4000 || fread(hdr, 1, sizeof hdr, f) != sizeof hdr) {
    fclose(f);
    return -1;
  }
  // the pieces kept: arm9, arm7, the name table, the overlay tables; the file table is rewritten
  struct { int field; uint32_t off, size; } part[] = {{0x20, 0, 0}, {0x30, 0, 0}, {0x40, 0, 0}, {0x50, 0, 0}, {0x58, 0, 0}};
  const int sizeAt[] = {0x2c, 0x3c, 0x44, 0x54, 0x5c};
  for (int i = 0; i < 5; i++) part[i].off = rd32(hdr + part[i].field), part[i].size = rd32(hdr + sizeAt[i]);
  uint32_t fat_off = rd32(hdr + 0x48), fat_size = rd32(hdr + 0x4c);
  if (fat_off < 0x200 || (uint64_t)fat_off + fat_size > (uint64_t)total || fat_size > 65536 * 8) {
    fclose(f);
    return -1;
  }
  uint8_t *fat = malloc(fat_size ? fat_size : 1);
  fseek(f, fat_off, SEEK_SET);
  if (!fat || fread(fat, 1, fat_size, f) != fat_size) {
    free(fat);
    fclose(f);
    return -1;
  }
  // which files stay: the overlays, the files the readers open by name, every small one
  uint32_t nfiles = fat_size / 8;
  uint8_t *keep = calloc(nfiles ? nfiles : 1, 1);
  uint32_t fnt_off = rd32(hdr + 0x40), fnt_size = rd32(hdr + 0x44);
  if (keep && fnt_size && fnt_size < (8u << 20) && (uint64_t)fnt_off + fnt_size <= (uint64_t)total) {
    uint8_t *fnt = malloc(fnt_size);
    fseek(f, fnt_off, SEEK_SET);
    if (fnt && fread(fnt, 1, fnt_size, f) == fnt_size) nds_mark_names(fnt, fnt_size, keep, nfiles);
    free(fnt);
  }
  for (int t = 0; t < 2 && keep; t++) { // overlay tables (ARM9, ARM7): 32 bytes each, the file id at +24
    uint32_t ot = rd32(hdr + (t ? 0x58 : 0x50)), os = rd32(hdr + (t ? 0x5c : 0x54));
    if (!os || os > (1u << 20) || (uint64_t)ot + os > (uint64_t)total) continue;
    uint8_t *ov = malloc(os);
    fseek(f, ot, SEEK_SET);
    if (ov && fread(ov, 1, os, f) == os)
      for (uint32_t i = 0; i + 32 <= os; i += 32) {
        uint32_t id = rd32(ov + i + 24);
        if (id < nfiles) keep[id] = 1;
      }
    free(ov);
  }
  char tmp[1100];
  snprintf(tmp, sizeof tmp, "%s.tmp", out);
  FILE *o = fopen(tmp, "wb");
  if (!o) {
    free(keep);
    free(fat);
    fclose(f);
    return -1;
  }
  uint8_t *buf = malloc(1 << 20);
  long pos = 0x4000;
  fseek(o, pos, SEEK_SET);
  // copies [off, off+size) of the ROM to the end of the output (4-byte aligned) and returns its new offset
#define COPY(off_, size_, newoff_)                                                    \
  do {                                                                                \
    while (pos & 3) fputc(0, o), pos++;                                               \
    newoff_ = (uint32_t)pos;                                                          \
    fseek(f, (long)(off_), SEEK_SET);                                                 \
    uint32_t left_ = (size_);                                                         \
    while (left_) {                                                                   \
      size_t k_ = left_ < (1u << 20) ? left_ : (1u << 20);                            \
      size_t got_ = fread(buf, 1, k_, f);                                             \
      if (!got_) break;                                                               \
      fwrite(buf, 1, got_, o);                                                        \
      left_ -= (uint32_t)got_, pos += (long)got_;                                     \
    }                                                                                 \
  } while (0)
  for (int i = 0; i < 5; i++) {
    if (!part[i].size || (uint64_t)part[i].off + part[i].size > (uint64_t)total) continue;
    uint32_t no;
    COPY(part[i].off, part[i].size, no);
    wr32(hdr + part[i].field, no);
  }
  for (uint32_t i = 0; i + 8 <= fat_size; i += 8) {
    uint32_t s = rd32(fat + i), e = rd32(fat + i + 4);
    if (e < s || (uint64_t)e > (uint64_t)total || (e - s > max_file && !(keep && keep[i / 8]))) {
      wr32(fat + i, 0), wr32(fat + i + 4, 0);
      continue;
    }
    uint32_t no;
    COPY(s, e - s, no);
    wr32(fat + i, no), wr32(fat + i + 4, no + (e - s));
  }
  while (pos & 3) fputc(0, o), pos++;
  wr32(hdr + 0x48, (uint32_t)pos);
  fwrite(fat, 1, fat_size, o);
  pos += fat_size;
  wr32(hdr + 0x80, (uint32_t)pos); // the used ROM size
  fseek(o, 0, SEEK_SET);
  fwrite(hdr, 1, sizeof hdr, o);
  int ok = fflush(o) == 0;
  fclose(o);
  fclose(f);
  free(fat);
  free(keep);
  free(buf);
  if (!ok || rename(tmp, out)) {
    unlink(tmp);
    return -1;
  }
  return 0;
}
