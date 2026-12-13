#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <shobjidl.h>
#include <combaseapi.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Storage.h>
#include <winrt/Windows.System.UserProfile.h>

#include <cstdio>
#include <cstdlib>
#include <io.h>
#include <fcntl.h>
#include <string>
#include <vector>

namespace {

std::string WideToUtf8(const wchar_t* wstr) {
    if (!wstr || !*wstr) return "";
    int len = WideCharToMultiByte(CP_UTF8, 0, wstr, -1, nullptr, 0, nullptr, nullptr);
    if (len <= 1) return "";
    std::string out(static_cast<size_t>(len - 1), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wstr, -1, &out[0], len, nullptr, nullptr);
    return out;
}

std::string JsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[7];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
                break;
        }
    }
    return out;
}

void PrintErr(const std::string& msg) {
    std::fwrite(msg.data(), 1, msg.size(), stderr);
    std::fwrite("\n", 1, 1, stderr);
}

void PrintOut(const std::string& msg) {
    std::fwrite(msg.data(), 1, msg.size(), stdout);
    std::fwrite("\n", 1, 1, stdout);
}

std::string FormatHResult(const char* context, HRESULT hr) {
    char buf[256];
    std::snprintf(buf, sizeof(buf), "%s (HRESULT=0x%08lX)", context, static_cast<unsigned long>(hr));
    return std::string(buf);
}

struct ComInit {
    HRESULT hr;
    ComInit() : hr(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)) {}
    ~ComInit() {
        if (SUCCEEDED(hr)) CoUninitialize();
    }
};

struct CoTaskMemStr {
    LPWSTR ptr = nullptr;
    ~CoTaskMemStr() {
        if (ptr) CoTaskMemFree(ptr);
    }
    CoTaskMemStr() = default;
    CoTaskMemStr(const CoTaskMemStr&) = delete;
    CoTaskMemStr& operator=(const CoTaskMemStr&) = delete;
};

int CmdList(IDesktopWallpaper* wallpaper) {
    UINT count = 0;
    HRESULT hr = wallpaper->GetMonitorDevicePathCount(&count);
    if (FAILED(hr)) {
        PrintErr(FormatHResult("GetMonitorDevicePathCount failed", hr));
        return 1;
    }

    std::string json = "[";
    bool first = true;
    for (UINT i = 0; i < count; ++i) {
        CoTaskMemStr monitorId;
        hr = wallpaper->GetMonitorDevicePathAt(i, &monitorId.ptr);
        if (FAILED(hr) || !monitorId.ptr) {
            continue;
        }

        RECT rect{};
        hr = wallpaper->GetMonitorRECT(monitorId.ptr, &rect);
        // S_FALSE or failure indicates an inactive/disconnected monitor path with no active rect.
        if (hr != S_OK) {
            continue;
        }

        CoTaskMemStr wpPath;
        HRESULT wpHr = wallpaper->GetWallpaper(monitorId.ptr, &wpPath.ptr);
        std::string wpUtf8 = (SUCCEEDED(wpHr) && wpPath.ptr) ? WideToUtf8(wpPath.ptr) : "";

        long width = rect.right - rect.left;
        long height = rect.bottom - rect.top;
        if (width <= 0 || height <= 0) {
            continue;
        }

        if (!first) json += ",";
        first = false;

        char numBuf[128];
        std::snprintf(numBuf, sizeof(numBuf),
            "\"x\":%ld,\"y\":%ld,\"width\":%ld,\"height\":%ld",
            rect.left, rect.top, width, height);

        json += "{\"id\":\"" + JsonEscape(WideToUtf8(monitorId.ptr)) + "\","
              + std::string(numBuf) + ","
              + "\"wallpaper\":\"" + JsonEscape(wpUtf8) + "\"}";
    }
    json += "]";

    PrintOut(json);
    return 0;
}

int CmdSet(IDesktopWallpaper* wallpaper, const wchar_t* monitorArg, const wchar_t* fileArg) {
    if (!monitorArg || !*monitorArg || !fileArg || !*fileArg) {
        PrintErr("Usage: wallpaper-helper set --monitor <ID|ALL> --file <ABSOLUTE_PATH>");
        return 2;
    }

    DWORD attrs = GetFileAttributesW(fileArg);
    if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY)) {
        PrintErr("Target wallpaper file does not exist: " + WideToUtf8(fileArg));
        return 3;
    }

    LPCWSTR targetMonitor = (_wcsicmp(monitorArg, L"ALL") == 0) ? nullptr : monitorArg;

    HRESULT hr = wallpaper->SetPosition(DWPOS_FILL);
    if (FAILED(hr)) {
        PrintErr(FormatHResult("SetPosition(DWPOS_FILL) failed", hr));
        return 1;
    }

    hr = wallpaper->SetWallpaper(targetMonitor, fileArg);
    if (FAILED(hr)) {
        PrintErr(FormatHResult("SetWallpaper failed", hr));
        return 1;
    }

    PrintOut("{\"ok\":true}");
    return 0;
}

int CmdSetLockScreen(const wchar_t* fileArg) {
    if (!fileArg || !*fileArg) {
        PrintErr("Usage: wallpaper-helper set-lock-screen --file <ABSOLUTE_PATH>");
        return 2;
    }

    DWORD attrs = GetFileAttributesW(fileArg);
    if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY)) {
        PrintErr("Target lock screen image does not exist: " + WideToUtf8(fileArg));
        return 3;
    }

    bool winrtInitialized = false;
    try {
        winrt::init_apartment(winrt::apartment_type::single_threaded);
        winrtInitialized = true;
        auto file = winrt::Windows::Storage::StorageFile::GetFileFromPathAsync(fileArg).get();
        winrt::Windows::System::UserProfile::LockScreen::SetImageFileAsync(file).get();
        winrt::uninit_apartment();
        winrtInitialized = false;
    } catch (const winrt::hresult_error& error) {
        if (winrtInitialized) winrt::uninit_apartment();
        PrintErr(FormatHResult("Setting lock screen image failed", error.code()));
        return 1;
    }

    PrintOut("{\"ok\":true}");
    return 0;
}

} // namespace

int wmain(int argc, wchar_t* argv[]) {
    _setmode(_fileno(stdout), _O_BINARY);
    _setmode(_fileno(stderr), _O_BINARY);

    // Ensure PerMonitorV2 DPI awareness even if invoked without manifest support.
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    if (argc < 2) {
        PrintErr("Usage: wallpaper-helper <list|set|set-lock-screen> [options]");
        return 2;
    }

    ComInit com;
    if (FAILED(com.hr)) {
        PrintErr(FormatHResult("CoInitializeEx failed", com.hr));
        return 1;
    }

    int exitCode = 2;
    if (wcscmp(argv[1], L"set-lock-screen") == 0) {
        const wchar_t* fileArg = nullptr;
        for (int i = 2; i < argc; ++i) {
            if (wcscmp(argv[i], L"--file") == 0 && i + 1 < argc) {
                fileArg = argv[++i];
            }
        }
        exitCode = CmdSetLockScreen(fileArg);
        return exitCode;
    }

    IDesktopWallpaper* wallpaper = nullptr;
    HRESULT hr = CoCreateInstance(
        CLSID_DesktopWallpaper,
        nullptr,
        CLSCTX_ALL,
        IID_PPV_ARGS(&wallpaper)
    );
    if (FAILED(hr) || !wallpaper) {
        PrintErr(FormatHResult("CoCreateInstance(CLSID_DesktopWallpaper) failed", hr));
        return 1;
    }

    if (wcscmp(argv[1], L"list") == 0) {
        exitCode = CmdList(wallpaper);
    } else if (wcscmp(argv[1], L"set") == 0) {
        const wchar_t* monitorArg = nullptr;
        const wchar_t* fileArg = nullptr;
        for (int i = 2; i < argc; ++i) {
            if (wcscmp(argv[i], L"--monitor") == 0 && i + 1 < argc) {
                monitorArg = argv[++i];
            } else if (wcscmp(argv[i], L"--file") == 0 && i + 1 < argc) {
                fileArg = argv[++i];
            }
        }
        exitCode = CmdSet(wallpaper, monitorArg, fileArg);
    } else {
        PrintErr("Unknown command: " + WideToUtf8(argv[1]));
        exitCode = 2;
    }

    wallpaper->Release();
    return exitCode;
}
