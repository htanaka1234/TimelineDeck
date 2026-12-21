// Isolate Windows Tool Help enumeration. Report only aggregate counts and cost.
#include <windows.h>
#include <tlhelp32.h>
#include <chrono>
#include <cstdio>
#include <string_view>

using Clock = std::chrono::steady_clock;

static double ms(Clock::time_point begin, Clock::time_point end) {
    return std::chrono::duration<double, std::milli>(end - begin).count();
}

template<class Entry, class First, class Next>
static unsigned enumerate(HANDLE snapshot, First first, Next next) {
    Entry entry{};
    entry.dwSize = sizeof(entry);
    unsigned count = 0;
    if (first(snapshot, &entry)) {
        do {
            ++count;
            entry.dwSize = sizeof(entry);
        } while (next(snapshot, &entry));
    }
    return count;
}

int main(int argc, char** argv) {
    const bool processes = argc == 2 && std::string_view(argv[1]) == "--processes";
    if (argc != 1 && !processes) return 5;
    for (int trial = 0; trial <= 12; ++trial) {
        ULONG64 first, last;
        if (!QueryThreadCycleTime(GetCurrentThread(), &first)) return 1;
        const auto start = Clock::now();
        HANDLE snapshot = CreateToolhelp32Snapshot(processes ? TH32CS_SNAPPROCESS : TH32CS_SNAPTHREAD, 0);
        if (snapshot == INVALID_HANDLE_VALUE) return 2;
        const auto ready = Clock::now();

        const auto count = processes
            ? enumerate<PROCESSENTRY32W>(snapshot, Process32FirstW, Process32NextW)
            : enumerate<THREADENTRY32>(snapshot, Thread32First, Thread32Next);
        const auto error = GetLastError();
        CloseHandle(snapshot);
        if (!count || error != ERROR_NO_MORE_FILES) return 3;
        const auto end = Clock::now();
        if (!QueryThreadCycleTime(GetCurrentThread(), &last)) return 4;

        std::printf("{\"trial\":%d,\"%s\":%u,\"snapshot\":%.3f,\"walk\":%.3f,"
                    "\"total\":%.3f,\"cyclesM\":%.3f}\n",
            trial, processes ? "processes" : "threads", count, ms(start, ready), ms(ready, end), ms(start, end), (last - first) / 1e6);
    }
}
