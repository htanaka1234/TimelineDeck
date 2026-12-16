#include <AppKit/AppKit.h>
#include <CoreGraphics/CoreGraphics.h>
#include <node_api.h>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <unistd.h>

static napi_value jsRect(napi_env env, CGRect box) {
  napi_value array;
  napi_create_array_with_length(env, 4, &array);
  double edges[] = {CGRectGetMinX(box), CGRectGetMinY(box), CGRectGetMaxX(box), CGRectGetMaxY(box)};
  for (uint32_t i = 0; i < 4; ++i) {
    napi_value edge;
    napi_create_double(env, edges[i], &edge);
    napi_set_element(env, array, i, edge);
  }
  return array;
}

static bool bounds(NSDictionary *info, CGRect *box) {
  NSDictionary *value = info[(__bridge NSString *)kCGWindowBounds];
  return value && CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)value, box);
}

static NSWindow *windowFromHandle(napi_env env, napi_value arg) {
  size_t bytes = 0;
  void *data;
  if (napi_get_buffer_info(env, arg, &data, &bytes) != napi_ok || bytes != sizeof(void *)) return nil;
  void *pointer;
  std::memcpy(&pointer, data, sizeof(pointer));
  NSView *view = (__bridge NSView *)pointer;
  return view.window;
}

static napi_value scan(napi_env env, napi_callback_info info) {
  napi_value unavailable;
  napi_get_undefined(env, &unavailable);
  size_t argc = 2;
  napi_value args[2];
  bool peers = false;
  if (!NSThread.isMainThread || napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok ||
      argc < 1 || (argc == 2 && (napi_is_array(env, args[1], &peers) != napi_ok || !peers))) {
    napi_throw_type_error(env, nullptr, "Expected Electron NSView handles on the main thread");
    return nullptr;
  }

  @autoreleasepool {
    NSWindow *ownWindow = windowFromHandle(env, args[0]);
    NSInteger ownID = ownWindow.windowNumber;
    if (ownID <= 0) return unavailable;
    NSArray<NSDictionary *> *list = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));

    // Quartz returns front-to-back window bounds in points, relative to the
    // primary display's top-left. Never read window names or pixels.
    NSUInteger aboveCount = 0;
    CGRect own = CGRectNull;
    for (NSDictionary *entry in list) {
      if ([entry[(__bridge NSString *)kCGWindowNumber] integerValue] == ownID) {
        if (!bounds(entry, &own)) return unavailable;
        break;
      }
      ++aboveCount;
    }
    // A hidden/transitioning NSWindow may not appear in the onscreen list.
    if (CGRectIsNull(own) || CGRectIsEmpty(own)) return unavailable;

    // AppKit and Chromium can put auxiliary surfaces in front of their own
    // NSWindow (even a full-size surface). A known peer BrowserWindow may
    // occlude this window, but distinguish it from internal helper surfaces.
    NSMutableSet<NSNumber *> *ownOccluders = [NSMutableSet set];
    uint32_t count = 0;
    if (peers) napi_get_array_length(env, args[1], &count);
    for (uint32_t i = 0; i < count; ++i) {
      napi_value arg;
      if (napi_get_element(env, args[1], i, &arg) != napi_ok) continue;
      NSWindow *window = windowFromHandle(env, arg);
      if (window != ownWindow && window.isOpaque && window.windowNumber > 0)
        [ownOccluders addObject:@(window.windowNumber)];
    }
    const auto menuLevel = CGWindowLevelForKey(kCGMainMenuWindowLevelKey);
    const auto pid = getpid();
    const bool debug = std::getenv("TIMELINEDECK_DEBUG_MAC_GEOMETRY") != nullptr;

    napi_value result;
    napi_create_array(env, &result);
    napi_set_element(env, result, 0, jsRect(env, own));
    uint32_t index = 1;
    for (NSUInteger i = 0; i < aboveCount; ++i) {
      NSDictionary *entry = list[i];
      NSNumber *alpha = entry[(__bridge NSString *)kCGWindowAlpha];
      NSNumber *layer = entry[(__bridge NSString *)kCGWindowLayer];
      CGRect rect;
      if (!bounds(entry, &rect)) continue;
      CGRect overlap = CGRectIntersection(own, rect);
      if (CGRectIsEmpty(overlap)) continue;
      // Use the owner key only in-process, never return it.
      const auto owner = [entry[(__bridge NSString *)kCGWindowOwnerPID] intValue];
      const bool peer = [ownOccluders containsObject:entry[(__bridge NSString *)kCGWindowNumber]];
      if (debug) {
        NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:owner];
        std::fprintf(stderr, "Quartz candidate rect=[%.0f,%.0f,%.0f,%.0f] alpha=%.2f layer=%ld sharing=%ld self=%d peer=%d policy=%ld menu=%d\\n",
          CGRectGetMinX(rect), CGRectGetMinY(rect), CGRectGetMaxX(rect), CGRectGetMaxY(rect),
          alpha.doubleValue, static_cast<long>(layer.integerValue),
          static_cast<long>([entry[(__bridge NSString *)kCGWindowSharingState] integerValue]),
          owner == pid, peer, application ? static_cast<long>(application.activationPolicy) : -1L, static_cast<int>(menuLevel));
      }
      // Exclude system overlays above normal app windows.
      if (!alpha || alpha.doubleValue < 1 || !layer || layer.integerValue < 0 || layer.integerValue >= menuLevel) continue;
      if (owner == pid && !peer) continue;
      napi_set_element(env, result, index++, jsRect(env, overlap));
    }
    return result;
  }
}

static napi_value primaryButtonDown(napi_env env, napi_callback_info) {
  napi_value value;
  napi_get_boolean(env, (NSEvent.pressedMouseButtons & 1) != 0, &value);
  return value;
}

NAPI_MODULE_INIT() {
  const napi_property_descriptor methods[] = {
      {"scan", nullptr, scan, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"primaryButtonDown", nullptr, primaryButtonDown, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
  return exports;
}
