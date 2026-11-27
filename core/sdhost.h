// souldew mobile: the emulator host as a library. It runs one libretro core (melonDS DS, mGBA, SameBoy on iOS, Gambatte
// on Android) on its own thread inside the app – the same job the desktop's native/retro-host/retrohost.c does as a
// separate program – and gives the platform shell (Swift on iOS, Kotlin/JNI on Android) the picture, the sound, the
// game's RAM, the battery save and save states through plain C calls.
#ifndef SDHOST_H
#define SDHOST_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct sd_config {
  const char *core_path;   // the core library (a .framework binary on iOS, a .so on Android)
  const char *rom_path;    // the game
  const char *system_dir;  // the core's system folder (melonDS DS: its built-in BIOS needs nothing there)
  const char *save_dir;    // a folder the core may keep files in
  const char *sram_path;   // the battery save: read at the start (when it exists), written when the game saved
  const char *const *options; // "key=value" core options, NULL-terminated (may be NULL)
  const uint32_t *ram;     // the RAM regions the live reader reads: addr, len pairs (console bus addresses)
  int ram_n;               // number of pairs (max 4)
  int rgba;                // picture byte order: 0 = BGRA (iOS CoreGraphics), 1 = RGBA (Android Bitmap)
} sd_config;

/** Loads the core and the game and starts the emulation thread (paused when `paused`). 0 = ok, else an error in err. */
int sd_start(const sd_config *c, int paused, char *err, size_t errcap);
/** Writes the battery save one last time and ends the session. */
void sd_stop(void);
int sd_running(void);

/** Input: libretro joypad bits (RETRO_DEVICE_ID_JOYPAD_*), the pointer over the whole picture (-0x7fff…0x7fff). */
void sd_input(uint32_t buttons, int16_t px, int16_t py, int pressed);
/** 1 = normal, 0 = paused, 2–4 = fast-forward, >= 100 = as fast as it goes. */
void sd_speed(float s);
float sd_get_speed(void);
void sd_reset(void);
/** Runs exactly n frames, then pauses; blocks until they ran. Returns the frame number (0 when the session ended). */
uint64_t sd_step(uint32_t n);
uint64_t sd_frame_no(void);
/** Frames per second and speed (1 = full) over the last quarter second. */
void sd_stats(double *fps, double *speed);
/** What the core said when it loaded: JSON { core, version, width, height, fps, sampleRate, ram, saveSize, stateSize }. */
const char *sd_info_json(void);

/**
 * The last picture into dst (w*h*4 bytes, the byte order of sd_config.rgba). Returns 1 when a picture newer than
 * *seq was copied (and updates *seq, *w, *h), 0 when there is nothing new or it doesn't fit.
 */
int sd_video_copy(void *dst, size_t cap, int *w, int *h, uint64_t *seq);
/** The number of the newest picture (cheap: tells whether sd_video_copy would have something new). */
uint64_t sd_video_seq(void);
/** Like sd_video_copy, into rows `stride` bytes apart (an IOSurface) of at most maxw × maxh pixels. */
int sd_video_copy_rows(void *dst, size_t stride, int maxw, int maxh, int *w, int *h, uint64_t *seq);
/**
 * `cb` runs on the emulation thread when a new picture is there – once, until sd_frame_rearm() (call it before taking
 * the picture). The shell presents on that instead of polling at every display refresh. NULL turns it off.
 */
void sd_set_frame_notify(void (*cb)(void));
void sd_frame_rearm(void);
/** The size of the newest picture (0 × 0 before the first). */
void sd_video_size(int *w, int *h);

double sd_sample_rate(void);
/** Stereo s16 samples for the speaker (fills the rest with silence). Returns the frames that were real sound. */
size_t sd_audio_read(int16_t *dst, size_t frames);
void sd_audio_enable(int on);
/** What plays while fast-forwarding: 0 the recorded music goes on (default), 1 the sped-up original in pieces, 2 silence. */
void sd_turbo_audio(int mode);
/** Tests: the loudness (RMS, 0…1) of what went to the speaker since the last call; `looping`: the turbo music plays. */
double sd_audio_level(int *looping);

/** Bytes in all RAM regions together. */
size_t sd_ram_size(void);
/**
 * The RAM in the desktop host's RAM message format – u32 count, count × { u32 addr, u32 len, bytes } – with what
 * changed since the last call (all of it when `full`), copied between two frames, never torn. Returns the bytes
 * written to dst (cap must be >= sd_ram_size() + 4 + 8 * blocks; sd_ram_delta_cap() says how much).
 */
size_t sd_ram_delta(uint8_t *dst, size_t cap, int full);
size_t sd_ram_delta_cap(void);
/** A cheat: bytes into a RAM region between two frames. 1 = written. */
int sd_ram_write(uint32_t addr, const uint8_t *b, uint32_t len);

/** A save state (malloc'd, free with sd_free). 0 = ok. */
int sd_state_save(uint8_t **out, size_t *len);
int sd_state_load(const uint8_t *b, size_t len);
void sd_free(void *p);

/** Writes the battery save to sram_path now (when the game saved since). Counts every write in sd_sram_seq(). */
void sd_sram_flush(void);
uint64_t sd_sram_seq(void);

/**
 * A DS ROM without its big files (sound, movies, graphics archives over max_file bytes) – everything the ROM readers
 * of shared/live need (header, ARM9, overlays, the NARCs of names, Pokémon, trainers, zones) at a fraction of the
 * size: the WebView reads that instead of a 512 MB file. 0 = ok.
 */
int sd_nds_slim(const char *in, const char *out, uint32_t max_file);
/** CRC32 of a file (the catalog's checksums: a retail ROM or a modified one). 0 = ok. */
int sd_file_crc32(const char *path, uint32_t *crc, uint64_t *size);

/**
 * Shared World (the desktop's WATCH): `n` ranges (addr, len pairs; ≤ 16, ≤ 512 bytes in all; 0 = off) whose bytes are
 * kept with every frame. sd_frame_pull hands the page what came since its last pull – every frame's watched bytes (u32
 * count, count × { u32 len, u32 frame, bytes, zero padding to 4 bytes }) – and then the newest picture if it is newer than *seq (u32 1, u16 w,
 * u16 h, its first `rows` rows (0: all, < 0: no picture) in the sd_config.rgba byte order), else u32 0. The overlay draws partners for
 * exactly that picture.
 */
void sd_watch(const uint32_t *pairs, int n);
size_t sd_frame_pull(uint8_t *dst, size_t cap, uint64_t *seq, uint64_t *wseq, int rows);

/** Tests/benchmarks: run `frames` frames as fast as possible, nothing else (call before sd_start, it starts nothing). */
double sd_bench(const sd_config *c, int frames, char *err, size_t errcap);

#ifdef __cplusplus
}
#endif
#endif
