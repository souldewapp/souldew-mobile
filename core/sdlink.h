// souldew mobile: link sessions (trades, battles, raids – the desktop's docs/MULTIPLAYER.md) inside the app. The desktop's
// link host (native/link-host, copied unchanged into core/link/native/) runs every linked console of the session in
// lockstep on a thread of the app – the same program the desktop starts as a process, with the same arguments and the
// same messages, so a phone and a computer compute the same consoles. While a session runs, the play view's picture,
// sound, RAM mirror and buttons are the link host's local seat (core/sdhost.c routes them here); everything the page's
// link session (web/lib/linksession.mjs, the desktop's) needs – the buttons for the partners, hashes, waits, the seats'
// battery saves and states – comes out of sdl_poll.
#ifndef SDLINK_H
#define SDLINK_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Starts a session: `argv` are the link host's command-line words (server/lib/native.mjs linkArgs: --rom … --sram …
 * --state … [--model …] --local k --net --delay D --rtc ms --ram a:n … [--load f]), `save_path` where this player's
 * battery save goes when the game saves (the run's file, as in single play). Blocks until the consoles are formed
 * (the "loaded" event) – 0 – or they couldn't be (an error in err).
 */
int sdl_start(int argc, const char *const *argv, const char *save_path, char *err, size_t errcap);
/** Commands for the link host, framed as on the desktop's stdin: { u32 type, u32 length, payload }… */
int sdl_cmd(const uint8_t *framed, size_t len);
/** QUIT (the last battery save is written), then the consoles go. */
void sdl_stop(void);
/** 1 while a session's link host runs. */
int sdl_active(void);
/** The page's messages (EVENT, LINPUT, SEATSRAM, SEATSTATE, STATE, MEM, LOG): the next one – its type, a malloc'd copy
 *  (free with sdl_free) and its length – or 0 when there's none. */
uint32_t sdl_poll(uint8_t **data, size_t *len);
void sdl_free(void *p);
/** `cb` runs (on the link host's thread) when a message for the page arrives and the queue was empty. */
void sdl_set_notify(void (*cb)(void));
/** fps and speed from the link host's stats, and the session's frame. */
void sdl_stats(double *fps, double *speed, uint64_t *frame);

// ---- for core/sdhost.c (the play view's picture, sound, RAM and buttons while a session runs) ----------------------------
void sdl_input(uint32_t buttons, int16_t px, int16_t py, int pressed);
size_t sdl_ram_delta(uint8_t *dst, size_t cap, int full);
size_t sdl_ram_delta_cap(void);

#ifdef __cplusplus
}
#endif
#endif
