/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
#include "jni.h"
extern int start(int,char**) __asm__("_ZN4node5StartEiPPc");
JNIEXPORT jint JNICALL Java_dev_noobot_mobile_Main_boot(JNIEnv *env,jclass cls,jstring path){
 static char buf[4096]="node";
 if((*env)->GetStringUTFLength(env,path)>4089) return -1;
 (*env)->GetStringUTFRegion(env,path,0,(*env)->GetStringLength(env,path),buf+5);
 char *argv[]={buf,buf+5,0};
 return start(2,argv);
}
