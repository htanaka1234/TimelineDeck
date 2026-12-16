#pragma once

struct QuartzWindow {
  double alpha;
  long layer;
  bool sameProcess;
  bool peer;

  constexpr bool coversTile(long dockLevel) const {
    return alpha >= 1 && layer >= 0 && layer < dockLevel && (!sameProcess || peer);
  }
};

// The runners reported a full-screen Dock surface at layer 20, below the menu at 24.
static_assert(!QuartzWindow{1, 20, false, false}.coversTile(20), "Exclude the Dock itself");
static_assert(!QuartzWindow{1, 0, true, false}.coversTile(20), "Ignore Chromium helper surfaces");
static_assert(QuartzWindow{1, 8, true, true}.coversTile(20), "A peer deck can cover a tile");
static_assert(QuartzWindow{1, 0, false, false}.coversTile(20), "An external window can cover a tile");
static_assert(!QuartzWindow{0.5, 0, false, false}.coversTile(20), "Ignore translucent windows");
