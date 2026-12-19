/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
#include <node_api.h>

extern int renameat2(int, const char *, int, const char *, unsigned);
extern int *__errno(void);
enum { AT_FDCWD = -100, RENAME_NOREPLACE = 1 };

static napi_value publish(napi_env env, napi_callback_info info) {
    napi_value args[2], result;
    size_t count = 2;
    char paths[2][4096];
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 2)
        goto invalid;
    for (int i = 0; i < 2; ++i) {
        size_t length;
        if (napi_get_value_string_utf8(env, args[i], NULL, 0, &length) != napi_ok ||
            length >= sizeof(paths[i]) ||
            napi_get_value_string_utf8(env, args[i], paths[i], sizeof(paths[i]), NULL) != napi_ok)
            goto invalid;
        for (size_t j = 0; j < length; ++j) if (!paths[i][j]) goto invalid;
    }
    int status = renameat2(AT_FDCWD, paths[0], AT_FDCWD, paths[1], RENAME_NOREPLACE);
    napi_create_int32(env, status ? *__errno() : 0, &result);
    return result;
invalid:
    napi_throw_type_error(env, "EINVAL", "Invalid publication paths");
    return NULL;
}

NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env, "publish", NAPI_AUTO_LENGTH, publish, NULL, &fn);
    return fn;
}
