// The desktop's link host frame loop (native/link-host/linkhost.c, unchanged) as a function of the app: its main() is
// called on the link thread (core/sdlink.c), and its file-level state goes back to a fresh process's before the next
// session – on the desktop every session is a new process.
#include "sdlink_internal.h"
// (its main() ends in host_exit(), which never returns – the desktop's header doesn't say so)
#pragma clang diagnostic ignored "-Wreturn-type"
#define main sdl_linkhost_main
#include "native/link-host/linkhost.c"
#undef main

void sdl_linkhost_reset(void) {
  seats_close(); // (the consoles of the session that ended – the desktop's process exit freed them)
  for (int i = 0; i < rs.n; i++) free(rs.r[i].shadow);
  free(rs.msg);
  memset(&rs, 0, sizeof rs);
  memset(&cad, 0, sizeof cad);
  speed = 1.0f;
  step_left = until_frame = 0;
  view_seat = 0;
  state_loaded = -1;
  watch_frame0 = 0;
  memset(watch_done0, 0, sizeof watch_done0);
  free(dreq.buf);
  memset(&dreq, 0, sizeof dreq);
}
