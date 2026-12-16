// Disposable Linux HotSpot test process only. Count callbacks on the UI test thread.
#include <jvmti.h>
static _Thread_local jlong count;

static void JNICALL allocated(jvmtiEnv *j, JNIEnv *e, jthread thread, jobject obj, jclass cls, jlong size) {
    count++;
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *unused) {
    jvmtiEnv *j;
    jvmtiCapabilities caps = { .can_generate_sampled_object_alloc_events = 1 };
    jvmtiEventCallbacks callbacks = { .SampledObjectAlloc = allocated };
    if ((*vm)->GetEnv(vm, (void **)&j, JVMTI_VERSION_1_2) ||
        (*j)->AddCapabilities(j, &caps) ||
        (*j)->SetEventCallbacks(j, &callbacks, sizeof(callbacks)) ||
        (*j)->SetHeapSamplingInterval(j, 0) ||
        (*j)->SetEventNotificationMode(j, JVMTI_ENABLE, JVMTI_EVENT_SAMPLED_OBJECT_ALLOC, NULL))
        return JNI_ERR;
    return JNI_VERSION_1_8;
}

JNIEXPORT jlong JNICALL Java_com_example_orbittv_RenderHarness_allocations(JNIEnv *e, jobject self) {
    return count;
}
