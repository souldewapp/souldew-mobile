/* SPDX-License-Identifier: GPL-2.0-or-later
 * Copyright (C) 2026 souldew contributors
 *
 * The fallback behind cc_resampler.h: a plain box decimator – the mean of every CC_DECIMATION_RATE input frames is one
 * output frame. No filter beyond that; it only has to keep the sound going if Gambatte ever leaves its sinc path. */
#include "cc_resampler.h"

static int32_t acc_l, acc_r;
static unsigned acc_n;

void CC_init(void) {
  acc_l = acc_r = 0;
  acc_n = 0;
}

void CC_renderaudio(audio_frame_t *sound_buf, unsigned samples) {
  int16_t out[2 * 128];
  size_t n = 0;
  for (unsigned i = 0; i < samples; i++) {
    acc_l += sound_buf[i].l;
    acc_r += sound_buf[i].r;
    if (++acc_n < CC_DECIMATION_RATE) continue;
    out[2 * n] = (int16_t)(acc_l / CC_DECIMATION_RATE);
    out[2 * n + 1] = (int16_t)(acc_r / CC_DECIMATION_RATE);
    acc_l = acc_r = 0;
    acc_n = 0;
    if (++n == 128) {
      audio_out_buffer_write(out, n);
      n = 0;
    }
  }
  if (n) audio_out_buffer_write(out, n);
}
