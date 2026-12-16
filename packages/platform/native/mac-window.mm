#include <AppKit/AppKit.h>
#include <CoreGraphics/CoreGraphics.h>
#include <node_api.h>
#include <cstring>
#include <unistd.h>
#include "mac-occlusion.h"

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
      // AppKit can report isOpaque=false for a normal Electron window even
      // with a solid background (e.g. its shaped frame). Apply Quartz's
      // whole-window alpha check below, just as for other applications.
      if (window != ownWindow && window.windowNumber > 0)
        [ownOccluders addObject:@(window.windowNumber)];
    }
    // Dock/Spaces retain full-screen helper surfaces that are not opaque
    // application windows even when Quartz reports alpha=1. Count normal,
    // floating and modal application levels; ignore Dock and higher layers.
    const auto dockLevel = CGWindowLevelForKey(kCGDockWindowLevelKey);
    const auto pid = getpid();

    napi_value result;
    napi_create_array(env, &result);
    napi_set_element(env, result, 0, jsRect(env, own));
    uint32_t index = 1;
    for (NSUInteger i = 0; i < aboveCount; ++i) {
      NSDictionary *entry = list[i];
      NSNumber *alpha = entry[(__bridge NSString *)kCGWindowAlpha];
      NSNumber *layer = entry[(__bridge NSString *)kCGWindowLayer];
      if (!alpha || !layer) continue;
      const bool sameProcess = [entry[(__bridge NSString *)kCGWindowOwnerPID] intValue] == pid;
      const bool peer = sameProcess && [ownOccluders containsObject:entry[(__bridge NSString *)kCGWindowNumber]];
      const QuartzWindow candidate{alpha.doubleValue, layer.integerValue, sameProcess, peer};
      if (!candidate.coversTile(dockLevel)) continue;
      CGRect rect;
      if (!bounds(entry, &rect)) continue;
      CGRect overlap = CGRectIntersection(own, rect);
      if (CGRectIsEmpty(overlap)) continue;
      napi_set_element(env, result, index++, jsRect(env, overlap));
    }
    return result;
  }
}

static napi_value primaryButtonDown(napi_env env, napi_callback_info) {
  napi_value value;
  const bool down = (NSEvent.pressedMouseButtons & 1) != 0 ||
      CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft);
  napi_get_boolean(env, down, &value);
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
