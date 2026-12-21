// Run each sample in a fresh, windowless process. Never switch the desktop IME.
#include <windows.h>
#include <msctf.h>
#include <wrl/client.h>
#include <chrono>
#include <cstdio>
#include <string_view>

using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;

static void check(HRESULT result) {
    if (result != S_OK) throw result;
}

static double elapsed(Clock::time_point from, Clock::time_point to) {
    return std::chrono::duration<double, std::milli>(to - from).count();
}

static void measure(std::string_view mode) {
    ComPtr<ITfInputProcessorProfileMgr> profiles;
    check(CoCreateInstance(CLSID_TF_InputProcessorProfiles, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&profiles)));
    TF_INPUTPROCESSORPROFILE profile{};
    check(profiles->GetActiveProfile(GUID_TFCAT_TIP_KEYBOARD, &profile));
    if (profile.dwProfileType != TF_PROFILETYPE_INPUTPROCESSOR || profile.langid != 0x0411)
        throw E_INVALIDARG;

    if (mode == "ms") {
        CLSID japaneseIme{};
        check(CLSIDFromString(L"{03B5835F-F03C-411B-9CE2-AA23E1171E36}", &japaneseIme));
        ComPtr<IEnumTfInputProcessorProfiles> list;
        check(profiles->EnumProfiles(profile.langid, &list));
        ULONG count;
        do {
            check(list->Next(1, &profile, &count));
        } while (profile.clsid != japaneseIme || profile.catid != GUID_TFCAT_TIP_KEYBOARD ||
                 !(profile.dwFlags & TF_IPP_FLAG_ENABLED));
    }

    const auto start = Clock::now();
    if (mode == "ms" || mode == "reselect") {
        check(profiles->ActivateProfile(profile.dwProfileType, profile.langid, profile.clsid,
            profile.guidProfile, nullptr, TF_IPPMF_FORPROCESS));
    }
    const auto selected = Clock::now();
    ComPtr<IClassFactory> factory;
    if (mode == "factory")
        check(CoGetClassObject(profile.clsid, CLSCTX_INPROC_SERVER, nullptr, IID_PPV_ARGS(&factory)));
    const auto loaded = Clock::now();
    ComPtr<ITfThreadMgrEx> manager;
    check(CoCreateInstance(CLSID_TF_ThreadMgr, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&manager)));
    const DWORD flags = mode == "bare" ? TF_TMAE_NOACTIVATETIP | TF_TMAE_NOACTIVATEKEYBOARDLAYOUT : 0;
    TfClientId client;
    ULONG64 first, last;
    if (!QueryThreadCycleTime(GetCurrentThread(), &first)) throw E_FAIL;
    const auto before = Clock::now();
    check(manager->ActivateEx(&client, flags));
    const auto activated = Clock::now();
    if (!QueryThreadCycleTime(GetCurrentThread(), &last)) throw E_FAIL;

    ComPtr<ITfDocumentMgr> document;
    check(manager->CreateDocumentMgr(&document));
    check(manager->SetFocus(document.Get()));
    const auto end = Clock::now();
    TF_INPUTPROCESSORPROFILE active{};
    check(profiles->GetActiveProfile(GUID_TFCAT_TIP_KEYBOARD, &active));
    check(manager->Deactivate());
    if (active.clsid != profile.clsid || active.guidProfile != profile.guidProfile) throw E_UNEXPECTED;

    std::printf("{\"mode\":\"%s\",\"selection\":%.3f,\"factory\":%.3f,\"create\":%.3f,"
                "\"activate\":%.3f,\"focus\":%.3f,\"total\":%.3f,\"cyclesM\":%.3f}\n",
        mode.data(), elapsed(start, selected), elapsed(selected, loaded), elapsed(loaded, before),
        elapsed(before, activated), elapsed(activated, end), elapsed(start, end), (last - first) / 1e6);
}

int main(int argc, char** argv) {
    std::string_view mode = argc == 2 ? argv[1] : "";
    if (mode != "current" && mode != "reselect" && mode != "ms" && mode != "factory" && mode != "bare") {
        std::fprintf(stderr, "Usage: tsf.exe current|reselect|ms|factory|bare\n");
        return 2;
    }
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;
    int status = 0;
    try {
        measure(mode);
    } catch (HRESULT hr) {
        std::fprintf(stderr, "TSF probe failed (0x%08lx). Check the enabled Japanese IMEs.\n", hr);
        status = 1;
    }
    CoUninitialize();
    return status;
}
