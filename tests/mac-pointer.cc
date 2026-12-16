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
  // Never request OS permissions; only exercise native input in an already
  // authorized test session. The app itself neither uses nor ships this tool.
  if (!CGPreflightPostEventAccess()) return 77;
  if (argc == 2 && std::string_view(argv[1]) == "--preflight") return 0;
  if (argc != 5) return 2;

  CGEventRef current = CGEventCreate(nullptr);
  if (!current) return 2;
  const CGPoint original = CGEventGetLocation(current);
  CFRelease(current);
  const CGPoint start = CGPointMake(std::atof(argv[1]), std::atof(argv[2]));
  const CGPoint end = CGPointMake(std::atof(argv[3]), std::atof(argv[4]));
  post(kCGEventMouseMoved, start);
  std::this_thread::sleep_for(150ms);
  post(kCGEventLeftMouseDown, start);
  for (int i = 1; i <= 8; ++i) {
    std::this_thread::sleep_for(40ms);
    post(kCGEventLeftMouseDragged, CGPointMake(start.x + (end.x - start.x) * i / 8,
                                              start.y + (end.y - start.y) * i / 8));
  }
  std::cout << "holding" << std::endl;
  std::this_thread::sleep_for(1400ms);
  post(kCGEventLeftMouseUp, end);
  std::this_thread::sleep_for(150ms);
  CGWarpMouseCursorPosition(original);
  return 0;
}
