// SPDX-License-Identifier: MIT
// Isolated interoperability fixture. Never shares the host desktop.
#include <rfb/rfb.h>
#include <arpa/inet.h>
#include <stdlib.h>
#include <unistd.h>

static unsigned char pixels[64 * 48 * 4];
static int hits, keys;
static void report(rfbClientPtr client) {
    pixels[0] = hits;
    pixels[1] = keys;
    pixels[2] = 42;
    rfbMarkRectAsModified(client->screen, 0, 0, 1, 1);
}
static void pointer(int mask, int x, int y, rfbClientPtr client) {
    if (mask == 1 && x == 12 && y == 7) {
        hits++;
        report(client);
    }
}
static void key(rfbBool down, rfbKeySym sym, rfbClientPtr client) {
    if (down && sym == 'a') {
        keys++;
        report(client);
    }
}
int main(int argc, char **argv) {
    char *passwords[] = {getenv("NOOBOT_VNC_PASSWORD"), NULL};
    if (!passwords[0] || !*passwords[0]) return 2;
    rfbScreenInfoPtr s = rfbGetScreen(&argc, argv, 64, 48, 8, 3, 4);
    if (!s) return 3;
    s->listenInterface = htonl(INADDR_LOOPBACK);
    s->ipv6port = 0;
    s->port = 25989;
    s->frameBuffer = (char *)pixels;
    s->authPasswdData = passwords;
    s->passwordCheck = rfbCheckPasswordByList;
    s->ptrAddEvent = pointer;
    s->kbdAddEvent = key;
    s->cursor = NULL;
    alarm(60);
    rfbInitServer(s);
    if (s->listenSock < 0) return 4;
    rfbRunEventLoop(s, -1, FALSE);
    return 0;
}
