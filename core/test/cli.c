// Desktop check of the host library: boots a game with a core built for macOS, runs frames, checks the picture,
// the RAM delta, save states and the battery save. Not part of the apps.
//   cli <core.dylib> <rom> <system> <frames> [ram addr:len]
#include "../sdhost.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
int main(int argc, char **argv) {
  if (argc < 5) return 2;
  const char *sys = argv[3];
  uint32_t ram[4] = {0};
  int ram_n = 1;
  const char *nds_opts[] = {"melonds_console_mode=ds", "melonds_sysfile_mode=builtin", "melonds_boot_mode=direct", "melonds_jit_enable=enabled",
                            "melonds_render_mode=software", "melonds_threaded_renderer=enabled", "melonds_touch_mode=touch", "melonds_show_cursor=disabled",
                            "melonds_number_of_screen_layouts=1", "melonds_screen_layout1=top-bottom", "melonds_screen_gap=0", "melonds_network_mode=disabled",
                            "melonds_mic_input=silence", NULL};
  const char *gba_opts[] = {"mgba_skip_bios=ON", "mgba_use_bios=OFF", "mgba_idle_optimization=Remove Known", NULL};
  const char *const *opts = NULL;
  if (!strcmp(sys, "nds")) ram[0] = 0x02000000, ram[1] = 0x400000, opts = nds_opts;
  else if (!strcmp(sys, "gba")) ram[0] = 0x02000000, ram[1] = 0x40000, ram[2] = 0x03000000, ram[3] = 0x8000, ram_n = 2, opts = gba_opts;
  else ram[0] = 0xc000, ram[1] = 0x2000;
  system("mkdir -p /tmp/sdcli/sys /tmp/sdcli/save");
  sd_config c = {argv[1], argv[2], "/tmp/sdcli/sys", "/tmp/sdcli/save", "/tmp/sdcli/game.sav", opts, ram, ram_n, 1};
  char err[512];
  int frames = atoi(argv[4]);
  double fps = sd_bench(&c, frames, err, sizeof err);
  printf("bench: %d frames, %.1f fps\n", frames, fps);
  if (sd_start(&c, 1, err, sizeof err)) { printf("start failed: %s\n", err); return 1; }
  printf("info: %s\n", sd_info_json());
  sd_input(1 << 3, 0, 0, 0); // START held
  uint64_t f = sd_step(600);
  sd_input(0, 0, 0, 0);
  printf("stepped to %llu\n", (unsigned long long)f);
  size_t cap = sd_ram_delta_cap();
  uint8_t *d = malloc(cap);
  size_t n = sd_ram_delta(d, cap, 1);
  printf("ram full: %zu bytes (regions %zu), count %u\n", n, sd_ram_size(), *(uint32_t *)d);
  sd_step(30);
  n = sd_ram_delta(d, cap, 0);
  printf("ram delta after 30 frames: %zu bytes\n", n);
  uint8_t *st; size_t sl;
  printf("state save: %d (%zu bytes)\n", sd_state_save(&st, &sl), sl);
  sd_step(60);
  printf("state load: %d\n", sd_state_load(st, sl));
  sd_free(st);
  static uint32_t px[1024 * 1024];
  int w = 0, h = 0; uint64_t seq = 0;
  int got = sd_video_copy(px, sizeof px, &w, &h, &seq);
  printf("video: %d %dx%d seq %llu\n", got, w, h, (unsigned long long)seq);
  FILE *o = fopen("/tmp/sdcli/shot.ppm", "wb");
  fprintf(o, "P6\n%d %d\n255\n", w, h);
  for (int i = 0; i < w * h; i++) { uint32_t p = px[i]; fputc(p & 0xff, o); fputc((p >> 8) & 0xff, o); fputc((p >> 16) & 0xff, o); }
  fclose(o);
  sd_speed(1);
  struct timespec ts = {1, 0}; nanosleep(&ts, NULL);
  double fp, sp; sd_stats(&fp, &sp);
  printf("realtime: %.1f fps, speed %.2f\n", fp, sp);
  sd_stop();
  printf("stopped, sram seq %llu\n", (unsigned long long)sd_sram_seq());
  return 0;
}
