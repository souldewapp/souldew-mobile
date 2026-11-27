// souldew mobile: the link host on a thread of the app – see sdlink.h.
#include "sdlink.h"
#include "sdhost_ext.h"
#include "link/sdlink_internal.h"
#include "link/native/common/protocol.h"

#include <pthread.h>
#include <setjmp.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#define MAX_ARGS 96
#define BLOCK 1024

// ---- the session ------------------------------------------------------------------------------------------------------
static pthread_t thread;
static atomic_int active;     // the link host's thread runs
static atomic_int formed;     // 0 forming, 1 the consoles are up ("loaded"), -1 it ended before
static char form_err[512];
static pthread_mutex_t form_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t form_cond = PTHREAD_COND_INITIALIZER;
static char *save_path;
static double audio_rate = 32768;
static double st_fps, st_speed;
static uint64_t st_frame;

// ---- the page's messages ----------------------------------------------------------------------------------------------
struct msg {
  struct msg *next;
  uint32_t type;
  size_t len;
  uint8_t data[];
};
static struct msg *q_head, *q_tail;
static size_t q_count;
static pthread_mutex_t q_lock = PTHREAD_MUTEX_INITIALIZER;
static void (*notify)(void);

static void page_push(uint32_t type, const void *a, uint32_t na, const void *b, uint32_t nb) {
  struct msg *m = malloc(sizeof *m + na + nb);
  if (!m) return;
  m->next = NULL, m->type = type, m->len = (size_t)na + nb;
  if (na) memcpy(m->data, a, na);
  if (nb) memcpy(m->data + na, b, nb);
  pthread_mutex_lock(&q_lock);
  const int was_empty = !q_head;
  if (q_count > 20000) { // (the page stopped taking them: the oldest go – never unbounded memory)
    struct msg *o = q_head;
    q_head = o->next, q_count--;
    if (!q_head) q_tail = NULL;
    free(o);
  }
  if (q_tail) q_tail->next = m;
  else q_head = m;
  q_tail = m, q_count++;
  pthread_mutex_unlock(&q_lock);
  if (was_empty && notify) notify();
}

uint32_t sdl_poll(uint8_t **data, size_t *len) {
  pthread_mutex_lock(&q_lock);
  struct msg *m = q_head;
  if (m) {
    q_head = m->next, q_count--;
    if (!q_head) q_tail = NULL;
  }
  pthread_mutex_unlock(&q_lock);
  if (!m) return 0;
  const uint32_t type = m->type;
  *len = m->len;
  *data = malloc(m->len ? m->len : 1);
  if (*data && m->len) memcpy(*data, m->data, m->len);
  free(m);
  return type;
}
void sdl_free(void *p) { free(p); }
void sdl_set_notify(void (*cb)(void)) { notify = cb; }

static void page_clear(void) {
  pthread_mutex_lock(&q_lock);
  while (q_head) {
    struct msg *m = q_head;
    q_head = m->next;
    free(m);
  }
  q_tail = NULL, q_count = 0;
  pthread_mutex_unlock(&q_lock);
}

// ---- the RAM mirror (the local seat's --ram regions, as the link host streams them) ------------------------------------
static struct mirror {
  uint32_t addr, len;
  uint8_t *b;
  uint8_t *dirty; // per 1 KB block: changed since the page last pulled
} mir[4];
static int mir_n;
static pthread_mutex_t mir_lock = PTHREAD_MUTEX_INITIALIZER;

static void mirror_setup(int argc, const char *const *argv) {
  pthread_mutex_lock(&mir_lock);
  for (int i = 0; i < mir_n; i++) free(mir[i].b), free(mir[i].dirty);
  mir_n = 0;
  for (int i = 0; i + 1 < argc && mir_n < 4; i++) {
    if (strcmp(argv[i], "--ram")) continue;
    char *end = NULL;
    const unsigned long a = strtoul(argv[i + 1], &end, 0), n = end && *end == ':' ? strtoul(end + 1, NULL, 0) : 0;
    if (!n || n > 16u * 1024 * 1024) continue;
    mir[mir_n] = (struct mirror){(uint32_t)a, (uint32_t)n, calloc(1, n), calloc(1, n / BLOCK + 1)};
    if (mir[mir_n].b && mir[mir_n].dirty) mir_n++;
  }
  pthread_mutex_unlock(&mir_lock);
}

static void mirror_apply(const uint8_t *p, uint32_t n) {
  if (n < 4) return;
  uint32_t count;
  memcpy(&count, p, 4);
  uint32_t o = 4;
  pthread_mutex_lock(&mir_lock);
  for (uint32_t i = 0; i < count && o + 8 <= n; i++) {
    uint32_t addr, len;
    memcpy(&addr, p + o, 4), memcpy(&len, p + o + 4, 4);
    o += 8;
    if (o + len > n) break;
    for (int r = 0; r < mir_n; r++) {
      struct mirror *m = &mir[r];
      if (addr < m->addr || addr + len > m->addr + m->len) continue;
      memcpy(m->b + (addr - m->addr), p + o, len);
      for (uint32_t k = (addr - m->addr) / BLOCK; k <= (addr - m->addr + (len ? len - 1 : 0)) / BLOCK; k++) m->dirty[k] = 1;
      break;
    }
    o += len;
  }
  pthread_mutex_unlock(&mir_lock);
}

size_t sdl_ram_delta_cap(void) {
  size_t cap = 4;
  pthread_mutex_lock(&mir_lock);
  for (int i = 0; i < mir_n; i++) cap += mir[i].len + 8 * (mir[i].len / BLOCK + 1);
  pthread_mutex_unlock(&mir_lock);
  return cap;
}

size_t sdl_ram_delta(uint8_t *dst, size_t cap, int full) {
  uint8_t *p = dst + 4;
  uint32_t count = 0;
  pthread_mutex_lock(&mir_lock);
  for (int i = 0; i < mir_n; i++) {
    struct mirror *m = &mir[i];
    const uint32_t blocks = (m->len + BLOCK - 1) / BLOCK;
    for (uint32_t k = 0; k < blocks;) {
      if (!full && !m->dirty[k]) { k++; continue; }
      const uint32_t start = k;
      while (k < blocks && (full || m->dirty[k])) m->dirty[k++] = 0;
      const uint32_t off = start * BLOCK, end = k * BLOCK < m->len ? k * BLOCK : m->len, len = end - off, addr = m->addr + off;
      if ((size_t)(p - dst) + 8 + len > cap) {
        pthread_mutex_unlock(&mir_lock);
        return 0;
      }
      memcpy(p, &addr, 4), memcpy(p + 4, &len, 4), memcpy(p + 8, m->b + off, len);
      p += 8 + len, count++;
    }
  }
  pthread_mutex_unlock(&mir_lock);
  memcpy(dst, &count, 4);
  return (size_t)(p - dst);
}

// ---- the link host's messages ----------------------------------------------------------------------------------------
static void write_save(const uint8_t *p, size_t n) {
  if (!save_path || !n) return;
  char tmp[1100];
  snprintf(tmp, sizeof tmp, "%s.link-tmp", save_path);
  FILE *f = fopen(tmp, "wb");
  if (!f) return;
  const int ok = fwrite(p, 1, n, f) == n;
  fclose(f);
  if (ok && !rename(tmp, save_path)) sd_ext_sram_written();
  else unlink(tmp);
}

/** A number after `"key":` in a small JSON event (0 when it isn't there). */
static double json_num(const char *s, size_t n, const char *key) {
  char k[48];
  snprintf(k, sizeof k, "\"%s\":", key);
  const char *at = memmem(s, n, k, strlen(k));
  return at ? strtod(at + strlen(k), NULL) : 0;
}

static void on_event(const char *s, size_t n) {
  if (memmem(s, n, "\"event\":\"loaded\"", 16)) {
    const double r = json_num(s, n, "sampleRate");
    if (r > 0) audio_rate = r;
    pthread_mutex_lock(&form_lock);
    atomic_store(&formed, 1);
    pthread_cond_broadcast(&form_cond);
    pthread_mutex_unlock(&form_lock);
  } else if (memmem(s, n, "\"event\":\"audioRate\"", 19)) {
    const double r = json_num(s, n, "rate") > 0 ? json_num(s, n, "rate") : json_num(s, n, "sampleRate");
    if (r > 0) audio_rate = r;
  } else if (memmem(s, n, "\"event\":\"stats\"", 15)) {
    st_fps = json_num(s, n, "fps"), st_speed = json_num(s, n, "speed"), st_frame = (uint64_t)json_num(s, n, "frame");
  } else if (memmem(s, n, "\"event\":\"error\"", 15) && atomic_load(&formed) == 0) {
    const char *m = memmem(s, n, "\"message\":\"", 11);
    if (m) {
      m += 11;
      size_t k = 0;
      while (m + k < s + n && m[k] != '"' && k + 1 < sizeof form_err) k++;
      memcpy(form_err, m, k), form_err[k] = 0;
    }
  }
}

static void sink(uint32_t type, const void *a, uint32_t na, const void *b, uint32_t nb) {
  // (one buffer for the few messages that come in two parts: SRAM with a clock footer, SEATSTATE, SEATSRAM)
  uint8_t small[2048];
  const uint8_t *p = a;
  uint32_t n = na;
  uint8_t *joined = NULL;
  if (nb) {
    joined = na + nb <= sizeof small ? small : malloc((size_t)na + nb);
    if (!joined) return;
    memcpy(joined, a, na), memcpy(joined + na, b, nb);
    p = joined, n = na + nb;
  }
  switch (type) {
  case MSG_VIDEO:
    if (n >= 8) {
      uint16_t w, h;
      uint32_t fmt;
      memcpy(&w, p, 2), memcpy(&h, p + 2, 2), memcpy(&fmt, p + 4, 4);
      if (fmt == 2 && (size_t)w * h * 2 + 8 <= n) sd_ext_video565((const uint16_t *)(p + 8), w, h);
    }
    break;
  case MSG_AUDIO:
    sd_ext_audio((const int16_t *)p, n / 4, audio_rate);
    break;
  case MSG_RAM:
    mirror_apply(p, n);
    break;
  case MSG_SRAM:
    write_save(p, n);
    page_push(type, p, n, NULL, 0); // (the page keeps the session's last save of this seat too)
    break;
  case MSG_WATCHED:
  case MSG_DEPTH:
    break;
  case MSG_EVENT:
    on_event((const char *)p, n);
    page_push(type, p, n, NULL, 0);
    break;
  default: // LINPUT, SEATSRAM, SEATSTATE, STATE, MEM, LOG
    page_push(type, p, n, NULL, 0);
  }
  if (joined && joined != small) free(joined);
}

// ---- the thread ------------------------------------------------------------------------------------------------------
struct start {
  int argc;
  char *argv[MAX_ARGS + 2];
};

static void *link_main(void *arg) {
  struct start *s = arg;
  jmp_buf j;
  sdl_exit_point(&j);
  if (!setjmp(j)) sdl_linkhost_main(s->argc, s->argv);
  sdl_exit_point(NULL);
  sdl_linkhost_reset(); // (the consoles go; the next session finds a fresh link host)
  for (int i = 0; i < s->argc; i++) free(s->argv[i]);
  free(s);
  pthread_mutex_lock(&form_lock);
  if (atomic_load(&formed) == 0) atomic_store(&formed, -1);
  pthread_cond_broadcast(&form_cond);
  pthread_mutex_unlock(&form_lock);
  sd_ext_attach(0);
  atomic_store(&active, 0);
  return NULL;
}

int sdl_start(int argc, const char *const *argv, const char *save, char *err, size_t errcap) {
  if (err && errcap) err[0] = 0;
  if (atomic_load(&active)) sdl_stop();
  if (argc < 1 || argc > MAX_ARGS) {
    snprintf(err, errcap, "bad arguments");
    return -1;
  }
  struct start *s = calloc(1, sizeof *s);
  if (!s) return -1;
  s->argv[s->argc++] = strdup("linkhost");
  for (int i = 0; i < argc; i++) s->argv[s->argc++] = strdup(argv[i]);
  free(save_path);
  save_path = save ? strdup(save) : NULL;
  form_err[0] = 0;
  st_fps = st_speed = 0, st_frame = 0;
  audio_rate = 32768;
  page_clear();
  sdl_queue_clear();
  mirror_setup(argc, argv);
  sdl_set_sink(sink);
  atomic_store(&formed, 0);
  atomic_store(&active, 1);
  pthread_attr_t at;
  pthread_attr_init(&at);
  pthread_attr_setstacksize(&at, 16u << 20); // (the emulators' frames go deep – the desktop's main thread has 8 MB)
  const int rc = pthread_create(&thread, &at, link_main, s);
  pthread_attr_destroy(&at);
  if (rc) {
    atomic_store(&active, 0);
    snprintf(err, errcap, "no link thread");
    return -1;
  }
  // the consoles are formed (or they couldn't be): the play view switches over only then
  struct timespec until;
  clock_gettime(CLOCK_REALTIME, &until);
  until.tv_sec += 60;
  pthread_mutex_lock(&form_lock);
  while (atomic_load(&formed) == 0)
    if (pthread_cond_timedwait(&form_cond, &form_lock, &until)) break;
  const int f = atomic_load(&formed);
  pthread_mutex_unlock(&form_lock);
  if (f != 1) {
    snprintf(err, errcap, "%s", form_err[0] ? form_err : "the games didn't start");
    sdl_stop();
    return -1;
  }
  sd_ext_attach(1);
  return 0;
}

int sdl_cmd(const uint8_t *b, size_t len) {
  if (!atomic_load(&active)) return 0;
  size_t o = 0;
  int n = 0;
  while (o + 8 <= len) {
    uint32_t type, l;
    memcpy(&type, b + o, 4), memcpy(&l, b + o + 4, 4);
    o += 8;
    if (l > len - o) break;
    uint8_t *p = l ? malloc(l) : NULL;
    if (l && !p) break;
    if (l) memcpy(p, b + o, l);
    o += l;
    if (sdl_queue_push(type, p, l)) n++;
  }
  return n;
}

void sdl_input(uint32_t buttons, int16_t px, int16_t py, int pressed) {
  if (!atomic_load(&active)) return;
  uint8_t *p = malloc(17);
  if (!p) return;
  const int16_t zero = 0;
  memcpy(p, &buttons, 4);
  for (int i = 0; i < 4; i++) memcpy(p + 4 + i * 2, &zero, 2); // (no analog sticks)
  memcpy(p + 12, &px, 2), memcpy(p + 14, &py, 2);
  p[16] = (uint8_t)(pressed != 0);
  sdl_queue_push(CMD_INPUT, p, 17);
}

void sdl_stop(void) {
  if (!atomic_load(&active)) {
    if (thread) pthread_join(thread, NULL), thread = 0;
    return;
  }
  sd_ext_attach(0);
  sdl_queue_push(CMD_QUIT, NULL, 0);
  pthread_join(thread, NULL);
  thread = 0;
  sdl_queue_clear();
}

int sdl_active(void) { return atomic_load(&active); }

void sdl_stats(double *fps, double *speed, uint64_t *frame) {
  *fps = st_fps, *speed = st_speed, *frame = st_frame;
}
