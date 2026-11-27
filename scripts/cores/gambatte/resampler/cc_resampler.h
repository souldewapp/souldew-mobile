/* SPDX-License-Identifier: GPL-2.0-or-later
 * Copyright (C) 2026 souldew contributors
 *
 * souldew's own stand-in for Gambatte-libretro's cc_resampler.h/.c ("Convoluted Cosine Resampler", GPL-3 – not
 * compatible with Gambatte's GPL-2.0-only, so it is not built). Same names, so libretro.cpp compiles unchanged:
 * CMakeLists.txt compiles a copy of libretro.cpp from the build folder next to this header, which its
 * #include "cc_resampler.h" finds first. Gambatte's default audio path – the sinc resampler in blipper.c (MIT) – is
 * what souldew uses; this is only the fallback the core takes when blipper can't allocate or a frontend asks for
 * gambatte_audio_resampler=cc (souldew never does). */
#ifndef CC_RESAMPLER_H
#define CC_RESAMPLER_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct audio_frame {
  int16_t l;
  int16_t r;
} audio_frame_t;

/* the core's native rate (2 MiHz) divided by this is the rate it reports while this path is in use (libretro.cpp) */
#define CC_DECIMATION_RATE 32

extern void audio_out_buffer_write(int16_t *samples, size_t num_samples); /* libretro.cpp: stereo frames */

void CC_init(void);
void CC_renderaudio(audio_frame_t *sound_buf, unsigned samples);

#ifdef __cplusplus
}
#endif

#endif
