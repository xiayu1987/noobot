/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
#include <stdlib.h>

extern int node_start(int argc, char **argv) __asm__("_ZN4node5StartEiPPc");

int main(int argc, char **argv) {
    return node_start(argc, argv);
}
