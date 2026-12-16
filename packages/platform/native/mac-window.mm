#include <AppKit/AppKit.h>
#include <CoreGraphics/CoreGraphics.h>
#include <node_api.h>
#include <cstring>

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

static napi_value scan(napi_env env, napi_callback_info info) {
  napi_value unavailable;
  napi_get_undefined(env, &unavailable);
  size_t argc = 1, bytes = 0;
  napi_value arg;
  void *data;
  if (!NSThread.isMainThread || napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr) != napi_ok ||
      argc != 1 || napi_get_buffer_info(env, arg, &data, &bytes) != napi_ok || bytes != sizeof(void *)) {
    napi_throw_type_error(env, nullptr, "Expected an Electron NSView handle on the main thread");
    return nullptr;
  }

  @autoreleasepool {
    void *pointer;
    std::memcpy(&pointer, data, sizeof(pointer));
    NSView *view = (__bridge NSView *)pointer;
    NSInteger ownID = view.window.windowNumber;
    if (ownID <= 0) return unavailable;
    NSArray<NSDictionary *> *list = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));

    // Quartz returns front-to-back window bounds in points, relative to the
    // primary display's top-left. Do not read window names, PIDs or pixels.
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

    napi_value result;
    napi_create_array(env, &result);
    napi_set_element(env, result, 0, jsRect(env, own));
    uint32_t index = 1;
    for (NSUInteger i = 0; i < aboveCount; ++i) {
      NSDictionary *entry = list[i];
      NSNumber *alpha = entry[(__bridge NSString *)kCGWindowAlpha];
      NSNumber *layer = entry[(__bridge NSString *)kCGWindowLayer];
      if (!alpha || alpha.doubleValue < 1 || !layer || layer.integerValue < 0) continue;
      CGRect rect;
      if (!bounds(entry, &rect)) continue;
      CGRect overlap = CGRectIntersection(own, rect);
      if (!CGRectIsEmpty(overlap)) napi_set_element(env, result, index++, jsRect(env, overlap));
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
