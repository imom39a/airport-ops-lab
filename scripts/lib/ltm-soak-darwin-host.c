/* Passive macOS clock observation. No authority access or system mutation. */
#include <stdio.h>
#include <stdint.h>
#include <time.h>
#include <sys/sysctl.h>
#include <string.h>
#include <CommonCrypto/CommonDigest.h>

static int sample(clockid_t clock, uint64_t *value) {
  struct timespec t;
  if (clock_gettime(clock, &t) || t.tv_sec < 0 || t.tv_nsec < 0 ||
      t.tv_nsec >= 1000000000 || (uint64_t)t.tv_sec > UINT64_MAX / 1000000000)
    return 1;
  *value = (uint64_t)t.tv_sec * 1000000000 + (uint64_t)t.tv_nsec;
  return 0;
}
int main(void) {
  char boot[64] = {0}; size_t size = sizeof boot;
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  uint64_t before, awake, realtime, after;
  if (sysctlbyname("kern.bootsessionuuid", boot, &size, NULL, 0) ||
      size != 37 || boot[36] != 0 || strlen(boot) != 36) return 1;
  for (size_t i = 0; i < 36; i++) {
    int dash = i == 8 || i == 13 || i == 18 || i == 23;
    if (dash ? boot[i] != '-' : !((boot[i] >= '0' && boot[i] <= '9') ||
        (boot[i] >= 'A' && boot[i] <= 'F') || (boot[i] >= 'a' && boot[i] <= 'f'))) return 1;
  }
  if (sample(CLOCK_MONOTONIC_RAW, &before) || sample(CLOCK_UPTIME_RAW, &awake) ||
      sample(CLOCK_REALTIME, &realtime) || sample(CLOCK_MONOTONIC_RAW, &after) ||
      after < before || after - before > 10000000) return 1;
  CC_SHA256(boot, 36, digest);
  printf("{\"version\":1,\"kind\":\"darwin-host\",\"bootRef\":\"sha256:");
  for (size_t i = 0; i < sizeof digest; i++) printf("%02x", digest[i]);
  printf("\",\"continuousBeforeNs\":\"%llu\",\"awakeNs\":\"%llu\",\"realtimeNs\":\"%llu\",\"continuousAfterNs\":\"%llu\"}\n",
    (unsigned long long)before, (unsigned long long)awake,
    (unsigned long long)realtime, (unsigned long long)after);
  return ferror(stdout) ? 1 : 0;
}
