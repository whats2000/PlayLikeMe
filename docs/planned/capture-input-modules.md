# Capture and input modules

Status: planned, not approved for building. The next development milestone
(1b in [the vision](../vision.md#milestones)). Part of [the design](../design.md).

## Why

Today one backend does everything for a target: the CDP backend finds the tab,
takes the screenshots and sends the input. Two things outgrow that:

- **Speed.** A real-time game needs a frame in tens of milliseconds. Chrome's own
  screenshot of a 1280x720 canvas game takes 550-750 ms as a PNG (measured
  2026-12-21; the runner's own work on the same frames was 30-40 ms a step), so a
  run reacts almost a second late. No Chrome option is fast enough: JPEG at
  quality 90 is still 115 ms and lossy, a screencast delivers a frame every
  200-500 ms. The operating system's window capture (Windows Graphics Capture)
  is the usual way to get frames in a few milliseconds, also from a covered
  window.
- **New devices.** Desktop applications, and later an Android emulator, need
  their own ways to capture and to send input, and should not need changes to
  the runner, the scheduler or the graphs.

## What changes

The backend becomes a combination of three kinds of module:

| Module | Does | First ones | Later |
|---|---|---|---|
| Target | Finds and binds a tab or window; reports where its content is on screen, its DPI, and whether it is alive and visible | Chrome tab (CDP) | Desktop window, emulator |
| Capture | Returns a frame of the target's content | CDP screenshot, OS window capture | ADB screenshot |
| Input | Move, click, drag, wheel, key, hold, type text | CDP input | OS input, ADB |

- **One coordinate space.** The target says where its content sits on screen and
  at which DPI; capture crops and scales to it, input maps frame pixels back
  from it. Swapping the capture method never moves a click.
- **Capabilities are derived** from the combination: `background_input` and
  `needs_focus` from the input module, `survives_minimise` and whether a covered
  window still captures from the capture module. The scheduler keeps reading the
  same capabilities.
- **Modules register themselves.** A module declares its kind, the platforms it
  runs on, what it needs (a Chrome debug port, a window handle, an ADB device)
  and its capabilities, and registers the way nodes do; a module shipped in its
  own package is found through a Python entry point, so a new device is added by
  installing a package, without touching PlayLikeMe.
- **The machine chooses, not the scenario.** A scenario names its kind of target
  (`launch.kind: chrome`); which capture and input modules serve it is a setting
  of the machine, with a default per platform (on Windows: OS window capture with
  CDP input). Scenarios stay portable.
- **Checked before trusted.** When a run starts on a capture module other than
  the target's own, its first frame is compared pixel for pixel with the
  target's own capture. If they differ, the run falls back to the target's own
  capture and says so: it never acts on frames it cannot line up.
- **Recorded.** A run's record names the modules it used, so a replay uses the
  same kind of frames.

## Order

1. A spike: OS window capture on a real Chrome window, its frame interval, and a
   pixel-for-pixel match of the page area with Chrome's own screenshot, at 100%
   and 125% display scale.
2. Split the CDP backend into a target, a capture and an input module, with no
   change in behaviour; the existing tests pass unchanged.
3. The registry and entry-point loading, and the machine setting.
4. OS window capture on Windows, with the start-of-run check.
5. Input the first scenarios already need: moving the pointer without a click,
   holding a key.
6. A desktop-window target and OS input.

## Open points

- The capture library: one built on Windows Graphics Capture that brings the full
  OpenCV package clashes with the headless OpenCV PlayLikeMe uses (both install
  `cv2`). Calling the API through the `winrt` bindings avoids that, with more
  code of our own. The spike decides.
- Whether the frame is taken from the window or the monitor, and what happens
  when the window is moved to a display with another scale during a run.
