// Between the in-app link host's pieces (core/link/*.c) and core/sdlink.c – not for the shell.
#ifndef SDLINK_INTERNAL_H
#define SDLINK_INTERNAL_H

#include <setjmp.h>
#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Where the link host's messages go (its thread, whole messages, in order). */
typedef void (*sdl_sink_fn)(uint32_t type, const void *a, uint32_t na, const void *b, uint32_t nb);
void sdl_set_sink(sdl_sink_fn fn);
/** host_exit / host_die jump back here (the link host's thread) instead of ending the app. */
void sdl_exit_point(jmp_buf *j);
int sdl_exit_code(void);
/** A command for the link host's frame loop (`p` malloc'd or NULL, taken over). */
bool sdl_queue_push(uint32_t type, uint8_t *p, uint32_t len);
void sdl_queue_clear(void);

/** The desktop's linkhost.c main(), renamed (core/link/u_linkhost.c). */
int sdl_linkhost_main(int argc, char **argv);
/** Its file-level state back to how a fresh process has it (the next session runs in the same process). */
void sdl_linkhost_reset(void);

#ifdef __cplusplus
}
#endif
#endif
