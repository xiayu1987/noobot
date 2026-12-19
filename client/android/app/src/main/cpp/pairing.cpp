/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
#include <jni.h>
#include <openssl/curve25519.h>
#include <openssl/mem.h>
#include <array>

namespace {
template <size_t Capacity> struct Buffer {
    std::array<uint8_t, Capacity> bytes{};
    size_t size = 0;

    bool read(JNIEnv *env, jbyteArray input) {
        if (!input) return false;
        const auto length = env->GetArrayLength(input);
        if (length <= 0 || static_cast<size_t>(length) > Capacity) return false;
        size = static_cast<size_t>(length);
        env->GetByteArrayRegion(input, 0, length, reinterpret_cast<jbyte *>(bytes.data()));
        return !env->ExceptionCheck();
    }

    ~Buffer() { OPENSSL_cleanse(bytes.data(), bytes.size()); }
};
}

extern "C" JNIEXPORT jlong JNICALL Java_dev_noobot_mobile_AdbPairingCrypto_begin(
        JNIEnv *env, jclass, jboolean alice, jbyteArray local, jbyteArray peer,
        jbyteArray password, jbyteArray output) {
    Buffer<64> me, other;
    Buffer<256> secret;
    if (!me.read(env, local) || !other.read(env, peer) || !secret.read(env, password) ||
        !output || env->GetArrayLength(output) != SPAKE2_MAX_MSG_SIZE) return 0;
    bssl::UniquePtr<SPAKE2_CTX> ctx(SPAKE2_CTX_new(alice ? spake2_role_alice : spake2_role_bob,
            me.bytes.data(), me.size, other.bytes.data(), other.size));
    std::array<uint8_t, SPAKE2_MAX_MSG_SIZE> msg{};
    size_t length = 0;
    if (!ctx || !SPAKE2_generate_msg(ctx.get(), msg.data(), &length, msg.size(),
            secret.bytes.data(), secret.size) || length != msg.size()) return 0;
    env->SetByteArrayRegion(output, 0, SPAKE2_MAX_MSG_SIZE, reinterpret_cast<const jbyte *>(msg.data()));
    return env->ExceptionCheck() ? 0 : reinterpret_cast<jlong>(ctx.release());
}

extern "C" JNIEXPORT jbyteArray JNICALL Java_dev_noobot_mobile_AdbPairingCrypto_finish(
        JNIEnv *env, jclass, jlong handle, jbyteArray input) {
    Buffer<SPAKE2_MAX_MSG_SIZE> msg;
    Buffer<SPAKE2_MAX_KEY_SIZE> key;
    if (!msg.read(env, input) || msg.size != msg.bytes.size() ||
        !SPAKE2_process_msg(reinterpret_cast<SPAKE2_CTX *>(handle), key.bytes.data(), &key.size,
                key.bytes.size(), msg.bytes.data(), msg.size) || key.size != key.bytes.size()) return nullptr;
    auto result = env->NewByteArray(SPAKE2_MAX_KEY_SIZE);
    if (result) env->SetByteArrayRegion(result, 0, SPAKE2_MAX_KEY_SIZE,
            reinterpret_cast<const jbyte *>(key.bytes.data()));
    return result;
}

extern "C" JNIEXPORT void JNICALL Java_dev_noobot_mobile_AdbPairingCrypto_release(
        JNIEnv *, jclass, jlong handle) {
    SPAKE2_CTX_free(reinterpret_cast<SPAKE2_CTX *>(handle));
}
