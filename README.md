# Text truncation re-layout repro (iOS)

A minimal reproduction of an iOS (Fabric) performance bug in React Native
0.89.0. Every truncated `<Text numberOfLines={n}>` gets its text storage edited
three times and laid out again by TextKit, on the main thread, each time it's
drawn. This happens even when the edits change nothing.

The app, bug writeup, and reproduction steps are in `ReproducerApp/`:

- `ReproducerApp/App.tsx` - a `FlatList` of 300 rows, each with three
  truncated Texts. Every 10th row has a differently coloured span at the cut.
- `ReproducerApp/BUG.md` - what the bug is, how to reproduce it (debugger,
  counter, Instruments), the numbers we measured, and how to try the fix.
- `ReproducerApp/patches-optional/react-native+0.89.0.patch` - the fix, as a
  `patch-package` patch. It is not applied by default; see `BUG.md`.
- `ReproducerApp/README.md` - the standard RN CLI getting-started
  instructions (Metro, `yarn ios`, etc.).
- `tools/count-edits.m` - a dylib to inject on the simulator that counts the
  text storage edits and layout passes without a debugger.
- `docs/` - lldb transcripts, counter output and Time Profiler numbers, stock
  vs patched.

## TL;DR

`-[RCTTextLayoutManager processTruncatedAttributedText:textContainer:layoutManager:]`
runs from `drawAttributedString:` for every truncated Text. For both the
foreground and background colour, it always calls `removeAttribute:range:` and
then `addAttribute:value:range:` on the truncated character range. Each call
is an `NSTextStorage` edit, which invalidates the `NSLayoutManager`'s layout,
so TextKit lays the text out again. Usually the truncated range already has
the same colour as the text before it, so nothing visible changes.

On the simulator, with all 300 rows drawn once:

| | Stock | Patched |
| --- | ---: | ---: |
| Text storage edits | 2,700 | 60 |
| `processTruncatedAttributedText:` main-thread time | 493–574 ms | 14–22 ms |

A separate benchmark on a physical iPhone 14 measured ~475 ms of ~1,086 ms
`drawAttributedString:` time in the fix-up, and ~3 ms with the patch.

**You must build React Native from source for the patch to take effect:**
`RCT_USE_RN_DEP=0 RCT_USE_PREBUILT_RNCORE=0 bundle exec pod install`. See
`ReproducerApp/BUG.md`.
