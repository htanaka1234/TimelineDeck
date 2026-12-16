#include <CoreGraphics/CoreGraphics.h>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <string_view>
#include <thread>

using namespace std::chrono_literals;

static void post(CGEventType type, CGPoint point) {
  CGEventRef event = CGEventCreateMouseEvent(nullptr, type, point, kCGMouseButtonLeft);
  if (!event) std::exit(2);
  if (type == kCGEventLeftMouseDown || type == kCGEventLeftMouseUp)
    CGEventSetIntegerValueField(event, kCGMouseEventClickState, 1);
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
}

int main(int argc, char **argv) {
  // Do not request permission. This tool is only for isolated UI tests.
  if (!CGPreflightPostEventAccess()) return 77;
  if (argc == 2 && std::string_view(argv[1]) == "--preflight") return 0;
  if (argc != 3) return 2;

  CGEventRef current = CGEventCreate(nullptr);
  if (!current) return 2;
  const CGPoint original = CGEventGetLocation(current);
  CFRelease(current);
  const CGPoint point = CGPointMake(std::atof(argv[1]), std::atof(argv[2]));
  post(kCGEventMouseMoved, point);
  std::this_thread::sleep_for(150ms);
  post(kCGEventLeftMouseDown, point);
  std::this_thread::sleep_for(150ms);
  const bool down = CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft);
  std::cout << "holding=" << down << std::endl;
  std::this_thread::sleep_for(1800ms);
  post(kCGEventLeftMouseUp, point);
  std::this_thread::sleep_for(120ms);
  CGWarpMouseCursorPosition(original);
  return 0;
}
