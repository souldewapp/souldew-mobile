// core/sdhost.c ↔ core/sdlink.c: while a link session runs, the play view's picture, sound and saves come from the link
// host's local seat instead of this host's core (not for the shell).
#ifndef SDHOST_EXT_H
#define SDHOST_EXT_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** 1: the link host feeds the picture/sound/RAM/buttons (the core stays paused); 0: back to the core. */
void sd_ext_attach(int on);
int sd_ext_attached(void);
/** A picture (RGB565, packed) – what sd_video_copy hands the shell next. */
void sd_ext_video565(const uint16_t *px, unsigned w, unsigned h);
/** Stereo s16 at `rate` – into the speaker's ring (resampled to its rate). */
void sd_ext_audio(const int16_t *d, size_t frames, double rate);
/** The session wrote this player's battery save (counted like the core's own saves: sd_sram_seq). */
void sd_ext_sram_written(void);

#ifdef __cplusplus
}
#endif
#endif
