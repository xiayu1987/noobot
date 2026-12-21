/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
#include <jni.h>
#include <fcntl.h>
#include <poll.h>
#include <pty.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include <cerrno>
#include <cstring>
#include <string>
#include <vector>

namespace {
struct Arguments {
    std::vector<std::string> strings;
    std::vector<char*> pointers;
    Arguments(JNIEnv* env, jobjectArray a) {
        for (int i = 0; i < env->GetArrayLength(a); ++i) {
            auto s = static_cast<jstring>(env->GetObjectArrayElement(a, i));
            const char* text = env->GetStringUTFChars(s, nullptr);
            strings.emplace_back(text);
            env->ReleaseStringUTFChars(s, text);
            env->DeleteLocalRef(s);
        }
        for (auto& s : strings) pointers.push_back(const_cast<char*>(s.c_str()));
        pointers.push_back(nullptr);
    }
};

int failure(JNIEnv* env) {
    const char* message = strerror(errno);
    env->ThrowNew(env->FindClass("java/io/IOException"), message);
    return -1;
}

winsize dimensions(jint size) {
    return {static_cast<unsigned short>(size & 65535), static_cast<unsigned short>(size >> 16), 0, 0};
}
}

extern "C" JNIEXPORT jint JNICALL Java_dev_noobot_mobile_TerminalSession_runPty(
        JNIEnv* env, jobject self, jobjectArray command, jobjectArray environment) {
    auto cls = env->GetObjectClass(self);
    auto state = env->GetMethodID(cls, "dimensions", "()I");
    auto input = env->GetMethodID(cls, "input", "()[B");
    auto output = env->GetMethodID(cls, "output", "([B)V");
    if (!state || !input || !output) return -1;
    Arguments args(env, command), vars(env, environment);
    char** argv = args.pointers.data();
    char** envp = vars.pointers.data();
    int size = env->CallIntMethod(self, state);
    if (!size) return 0;
    auto window = dimensions(size);
    int fd;
    pid_t parent = getpid();
    pid_t pid = forkpty(&fd, nullptr, nullptr, &window);
    if (pid == -1) return failure(env);
    if (!pid) {
        if (prctl(PR_SET_PDEATHSIG, SIGKILL) || getppid() != parent) _exit(126);
        sigset_t mask;
        sigemptyset(&mask);
        sigprocmask(SIG_SETMASK, &mask, nullptr);
        for (int s : {SIGINT, SIGQUIT, SIGPIPE, SIGCHLD, SIGHUP, SIGTERM, SIGTSTP, SIGTTIN, SIGTTOU})
            signal(s, SIG_DFL);
        execve(argv[0], argv, envp);
        _exit(127);
    }
    int status = 0;
    bool done = false;
    jbyte buffer[16384];
    std::vector<jbyte> pending;
    size_t offset = 0;
    if (fcntl(fd, F_SETFD, FD_CLOEXEC) || fcntl(fd, F_SETFL, O_NONBLOCK)) failure(env);
    while (!env->ExceptionCheck()) {
        int next = env->CallIntMethod(self, state);
        if (!next) break;
        if (size != next) {
            window = dimensions(next);
            ioctl(fd, TIOCSWINSZ, &window);
            size = next;
        }
        if (offset == pending.size()) {
            auto bytes = static_cast<jbyteArray>(env->CallObjectMethod(self, input));
            if (bytes) {
                pending.resize(env->GetArrayLength(bytes));
                env->GetByteArrayRegion(bytes, 0, pending.size(), pending.data());
                env->DeleteLocalRef(bytes);
                offset = 0;
            }
        }
        pollfd p{fd, static_cast<short>(POLLIN | (offset < pending.size() ? POLLOUT : 0)), 0};
        if (poll(&p, 1, 32) < 0) {
            if (errno == EINTR) continue;
            failure(env);
            break;
        }
        if (p.revents & POLLOUT) {
            ssize_t n = write(fd, pending.data() + offset, pending.size() - offset);
            if (n > 0) offset += n;
            else if (n < 0 && errno != EINTR && errno != EAGAIN) break;
        }
        if (p.revents & (POLLIN | POLLHUP | POLLERR)) {
            ssize_t n = read(fd, buffer, sizeof(buffer));
            if (n < 0 && (errno == EINTR || errno == EAGAIN)) continue;
            if (n <= 0) break;
            auto chunk = env->NewByteArray(n);
            if (!chunk) break;
            env->SetByteArrayRegion(chunk, 0, n, buffer);
            env->CallVoidMethod(self, output, chunk);
            env->DeleteLocalRef(chunk);
        } else if (waitpid(pid, &status, WNOHANG) == pid) {
            done = true;
            break;
        }
    }
    close(fd);
    for (int i = 0; !done; ++i) {
        pid_t result = waitpid(pid, &status, WNOHANG);
        if (result == pid || (result < 0 && errno == ECHILD)) break;
        if (i == 10 || i == 60) {
            int sig = i == 10 ? SIGTERM : SIGKILL;
            kill(-pid, sig);
            kill(pid, sig);
        }
        usleep(20000);
    }
    return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}
