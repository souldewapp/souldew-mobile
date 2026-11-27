// The desktop link host's IPC (native/common/hostio.h) inside the app: the desktop runs the link host as a program and
// talks to it over stdin/stdout; iOS can't start programs, so here it runs on a thread of the app (core/sdlink.c) and
// the same calls go straight to the app – messages to a sink, commands from a queue the app fills, and "the host ends"
// becomes the end of that thread (longjmp back to its start, which closes the consoles) instead of the end of the
// process. Everything else in core/link/native/ is the desktop's code, unchanged.
#include "native/common/hostio.h"
#include "native/common/protocol.h"
#include "sdlink_internal.h"

#include <errno.h>
#include <pthread.h>
#include <setjmp.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static const char *host_name = "linkhost";
static bool protocol_on = true;
static pthread_mutex_t out_lock = PTHREAD_MUTEX_INITIALIZER;
static sdl_sink_fn sink;

void sdl_set_sink(sdl_sink_fn fn) { sink = fn; }

void hostio_init(const char *name, bool protocol) {
  host_name = name;
  protocol_on = protocol;
}

void host_send2(uint32_t type, const void *a, uint32_t na, const void *b, uint32_t nb) {
  if (!protocol_on || !sink) return;
  pthread_mutex_lock(&out_lock);
  sink(type, a, na, b, nb);
  pthread_mutex_unlock(&out_lock);
}
void host_send(uint32_t type, const void *p, uint32_t n) { host_send2(type, p, n, NULL, 0); }

void host_event(const char *fmt, ...) {
  char buf[1024];
  va_list ap;
  va_start(ap, fmt);
  const int n = vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  if (n > 0) host_send(MSG_EVENT, buf, (uint32_t)(n < (int)sizeof buf ? n : (int)sizeof buf - 1));
}

void host_log(const char *fmt, ...) {
  char buf[2048];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  if (n <= 0) return;
  if (n >= (int)sizeof buf) n = sizeof buf - 1;
  while (n && buf[n - 1] == '\n') buf[--n] = 0;
  fprintf(stderr, "%s: %s\n", host_name, buf);
  host_send(MSG_LOG, buf, (uint32_t)n);
}

// ---- the end: back to the thread's start (sdlink.c), never the app's exit ------------------------------------------------
static __thread jmp_buf *exit_to;
static __thread int exit_code;
void sdl_exit_point(jmp_buf *j) { exit_to = j; }
int sdl_exit_code(void) { return exit_code; }

void host_exit(int code) {
  fflush(stderr);
  exit_code = code;
  if (exit_to) longjmp(*exit_to, 1);
  pthread_exit(NULL); // (not the link host's thread – never happens: only it calls this)
}

void host_json_escape(char *out, size_t cap, const char *s) {
  size_t o = 0;
  for (; *s && o + 7 < cap; s++) {
    const unsigned char c = (unsigned char)*s;
    if (c == '"' || c == '\\') out[o++] = '\\', out[o++] = (char)c;
    else if (c < 0x20) o += (size_t)snprintf(out + o, cap - o, "\\u%04x", c);
    else out[o++] = (char)c;
  }
  out[o] = 0;
}

void host_die(const char *fmt, ...) {
  char buf[1024], esc[1100];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  fprintf(stderr, "%s: %s\n", host_name, buf);
  host_json_escape(esc, sizeof esc, buf);
  host_event("{\"event\":\"error\",\"message\":\"%s\"}", esc);
  host_exit(1);
}

// ---- in: the command queue the app fills (sdl_cmd), taken by the frame loop between two frames ------------------------
#define QUEUE_BYTES_MAX (256u * 1024 * 1024)
static pthread_mutex_t q_lock = PTHREAD_MUTEX_INITIALIZER;
static struct host_cmd *queue;
static int q_len, q_cap;
static size_t q_bytes;
static uint32_t q_max_len = 64u * 1024 * 1024;

void host_start_reader(uint32_t max_len) { q_max_len = max_len; }

/** One command into the queue (`p` is taken over); false when the queue is full or it's too long. */
bool sdl_queue_push(uint32_t type, uint8_t *p, uint32_t len) {
  if (len > q_max_len) {
    free(p);
    type = CMD_QUIT, p = NULL, len = 0;
  }
  pthread_mutex_lock(&q_lock);
  if (q_bytes > QUEUE_BYTES_MAX || (q_len == q_cap && q_cap >= 65536)) {
    pthread_mutex_unlock(&q_lock);
    free(p);
    return false;
  }
  if (q_len == q_cap) {
    const int cap = q_cap ? q_cap * 2 : 256;
    struct host_cmd *b = realloc(queue, (size_t)cap * sizeof *b);
    if (!b) {
      pthread_mutex_unlock(&q_lock);
      free(p);
      return false;
    }
    queue = b, q_cap = cap;
  }
  queue[q_len++] = (struct host_cmd){type, len, p};
  q_bytes += len;
  pthread_mutex_unlock(&q_lock);
  return true;
}

void sdl_queue_clear(void) {
  pthread_mutex_lock(&q_lock);
  for (int i = 0; i < q_len; i++) free(queue[i].p);
  q_len = 0, q_bytes = 0;
  pthread_mutex_unlock(&q_lock);
}

int host_take_commands(struct host_cmd *out, int cap) {
  pthread_mutex_lock(&q_lock);
  const int n = q_len < cap ? q_len : cap;
  for (int i = 0; i < n; i++) out[i] = queue[i], q_bytes -= queue[i].len;
  memmove(queue, queue + n, (size_t)(q_len - n) * sizeof *queue);
  q_len -= n;
  pthread_mutex_unlock(&q_lock);
  return n;
}

// ---- platform ------------------------------------------------------------------------------------------------------------
double host_now(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (double)ts.tv_sec + ts.tv_nsec / 1e9;
}
void host_sleep(double s) {
  if (s <= 0) return;
  struct timespec ts = {(time_t)s, (long)((s - (double)(time_t)s) * 1e9)};
  while (nanosleep(&ts, &ts) && errno == EINTR) {
  }
}
FILE *host_fopen(const char *path, const char *mode) { return fopen(path, mode); }
void *host_read_file(const char *path, size_t *n) {
  *n = 0;
  FILE *f = fopen(path, "rb");
  if (!f) return NULL;
  fseek(f, 0, SEEK_END);
  const long sz = ftell(f);
  fseek(f, 0, SEEK_SET);
  void *b = sz > 0 ? malloc((size_t)sz) : NULL;
  if (b && fread(b, 1, (size_t)sz, f) != (size_t)sz) free(b), b = NULL;
  fclose(f);
  if (b) *n = (size_t)sz;
  return b;
}
char **host_utf8_argv(int *argc, char **argv) {
  (void)argc;
  return argv;
}
uint64_t host_fnv(uint64_t h, const void *p, size_t n) {
  const uint8_t *b = p;
  for (size_t i = 0; i < n; i++) h = (h ^ b[i]) * 1099511628211ull;
  return h;
}
