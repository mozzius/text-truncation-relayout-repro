# iOS: every truncated `<Text numberOfLines>` is laid out again on each draw

## The bug

`RCTTextLayoutManager` draws a Fabric `<Text>` on the main thread in
`drawAttributedString:paragraphAttributes:frame:drawHighlightPath:`. Before it
draws, it calls `processTruncatedAttributedText:textContainer:layoutManager:`.
For a Text with `numberOfLines` that is actually truncated, that method gives
the hidden ("truncated") character range the colours of the character just
before it, so the ellipsis doesn't pick up a colour or background from the
hidden text. That's the fix from
[#45412](https://github.com/react/react-native/pull/45412).

It does this unconditionally. For each of `NSForegroundColorAttributeName` and
`NSBackgroundColorAttributeName` it calls:

1. `[textStorage removeAttribute:key range:characterRange]`, then
2. `[textStorage addAttribute:key value:<colour of the previous character> range:characterRange]`
   (if that colour isn't nil).

Every one of those calls is an `NSTextStorage` edit. Each edit notifies the
layout manager
(`-[NSLayoutManager textStorage:edited:range:changeInLength:invalidatedRange:]`),
which throws the layout away, and TextKit lays the text out again
(`_fillLayoutHoleForCharacterRange:` → `NSATSTypesetter`) on the main thread
before the text is drawn.

In the common case, a single-colour string, the truncated range already has the
same colour as the character before it, and no background. So the edits
change nothing visible, but each truncated Text still costs three text storage
edits and the re-layout that follows them, on every draw.

### Expected

The fix-up only edits the text storage when the truncated range's colours
differ from the colours before it. A single-colour truncated Text is laid out
once.

### Actual

Every truncated Text gets three text storage edits (remove foreground, add
foreground, remove background) and is laid out again, whether or not the
colours differ.

## The repro app

`App.tsx` is a `FlatList` of 300 feed-like rows. Each row has three truncated
Texts:

- `Row N name: …` (`numberOfLines={1}`, plain, single colour)
- `Row N body: …` (`numberOfLines={2}`)
- `Row N meta: …` (`numberOfLines={1}`, plain, single colour)

The body is plain on most rows. On every 10th row (0, 10, 20…, light blue
background) the body ends in a blue `#this-hashtag-is-truncated` span that gets
cut off. There the truncated range has a mix of colours, so the fix-up has real
work to do, with or without the patch.

**Auto-scroll** (or launching with `-autoScroll 1`) scrolls through the whole
list once at a fixed speed, so every row is drawn exactly once.

## Build React Native from source (required)

By default `pod install` uses **prebuilt** React Native binaries
(`RCT_USE_RN_DEP` and `RCT_USE_PREBUILT_RNCORE` default to `1`).
`RCTTextLayoutManager.mm` is then not compiled at all, so a patch to it does
nothing. Build from source for both the stock and the patched run:

```sh
cd ReproducerApp
yarn install
cd ios
bundle install
RCT_USE_RN_DEP=0 RCT_USE_PREBUILT_RNCORE=0 bundle exec pod install
```

The `pod install` log should say `[ReactNativeCore] No prebuilt artifacts
found, reverting to building from source.` and `Installing React-Core (0.89.0)`.

If `pod install` fails with `Unicode Normalization not appropriate for
ASCII-8BIT`, run `export LANG=en_US.UTF-8` first.

## Steps to reproduce

Run the app on an iOS simulator or device from Xcode
(`ios/ReproducerApp.xcworkspace`) or with `yarn ios`.

### 1. Debugger check (no Instruments needed)

In Xcode: **Debug → Breakpoints → Create Symbolic Breakpoint…**, symbol:

```
-[NSLayoutManager textStorage:edited:range:changeInLength:invalidatedRange:]
```

Run the app. With stock React Native:

- It stops straight away, while the first screen is being drawn. The
  backtrace is
  `processTruncatedAttributedText:` → `-[NSConcreteTextStorage removeAttribute:range:]`
  → `-[NSTextStorage endEditing]` → `textStorage:edited:…`.
- In the debugger, `po [(NSTextStorage *)$x2 string]` (arm64) shows which Text
  it is. They're plain, single-colour ones such as `Row 9 meta: …`, `Row 9 body: …`
  and `Row 9 name: …`. Each Text stops 3 times.
- It keeps stopping for every truncated Text that gets drawn.

With the patch applied (see below), it only stops for the bodies of the
coloured rows (`Row 0 body`, `Row 10 body`, `Row 20 body`…), twice each, and
never for the plain Texts.

From the command line instead (simulator, from the repo root;
`docs/stops.lldb` sets the breakpoint and prints the first 10 stops):

```sh
# Terminal 1
lldb -o "process attach --name ReproducerApp --waitfor" -s docs/stops.lldb
# Terminal 2
xcrun simctl launch booted org.reactjs.native.example.ReproducerApp
```

Our transcripts are in `docs/lldb-stock.txt` and `docs/lldb-patched.txt`.

Avoid an *auto-continuing* breakpoint on the stock build for counting. It
works, but the stops come so often that the launch slows to a crawl, and on
the simulator iOS takes the app off screen before the list finishes drawing. To
count, use the injected counter below.

### 2. Count the edits (simulator, no debugger)

`tools/count-edits.m` is a small dylib that you inject into the app. It counts
calls to `processTruncatedAttributedText:`, text storage edits, and TextKit
layout passes, and logs the totals every second. From the repo root:

```sh
xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=16.0 \
  -fobjc-arc -dynamiclib -framework Foundation -framework UIKit \
  tools/count-edits.m -o /tmp/count-edits.dylib

# Terminal 1
xcrun simctl spawn booted log stream --predicate 'eventMessage CONTAINS "[count-edits]"'
# Terminal 2: a Release build installed on the booted simulator
SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=/tmp/count-edits.dylib \
  xcrun simctl launch booted org.reactjs.native.example.ReproducerApp -autoScroll 1
```

Wait about 20 seconds, until the numbers stop changing.

### 3. Instruments

1. Build for **Release**. Use **Product → Profile** in Xcode, or run
   `xcrun xctrace record --template "Time Profiler" --device <udid> --launch -- <path to ReproducerApp.app> -autoScroll 1`.
2. Choose **Time Profiler** and record while the list scrolls (tap
   **Auto-scroll**, or launch with `-autoScroll 1`).
3. In the call tree, select the main thread and find
   `-[RCTTextLayoutManager processTruncatedAttributedText:textContainer:layoutManager:]`
   (under `drawAttributedString:…`). Under it, nearly all of the time is in
   `-[NSConcreteTextStorage removeAttribute:range:]` /
   `addAttribute:value:range:` → `endEditing` → `textStorage:edited:…` →
   `_fillLayoutHoleForCharacterRange:…` → `NSATSTypesetter`.

## Results

These were measured on an iPhone 17 simulator (iOS 27.2) with Xcode 27.2 and a
Release build, with React Native 0.89.0 built from source. Raw output is in `docs/`.

**Text storage edits** (`tools/count-edits.m`; every run gave the same numbers, 3 runs each):

| | Stock | Patched |
| --- | ---: | ---: |
| First render: truncation passes | 272 | 272 |
| First render: text storage edits | 810 | **18** |
| Full scroll (`-autoScroll 1`): truncation passes | 902 | 902 |
| Full scroll: text storage edits | 2,700 | **60** |
| Full scroll: edits on the coloured rows | 90 | **60** |
| Full scroll: TextKit layout passes (`_fillLayoutHoleForCharacterRange:`) | 4,504 | **1,864** |

The first render covers rows 0–89. Stock makes 3 edits for every truncated
Text, 900 × 3 = 2,700 over the full scroll. Patched makes 2 edits for each
coloured row body (30 × 2 = 60) and none anywhere else. An lldb auto-continue
breakpoint on the patched build agrees: 18 hits on the first render and 60 on
the full scroll, all on `Row N body` strings that end in the hashtag.

**Time Profiler, simulator** (main thread, 25 s from launch with
`-autoScroll 1`, 3 runs each, see `docs/time-profiler.txt`):

| | Stock | Patched |
| --- | ---: | ---: |
| `processTruncatedAttributedText:` | 493–574 ms | **14–22 ms** |
| `drawAttributedString:…` (includes the above) | 704–807 ms | **235–264 ms** |

These are simulator numbers, so compare the two columns rather than reading
them as real costs. For a device figure: a separate benchmark on a physical
**iPhone 14** (Release, a 30 s scroll through a 1000-row feed-like FlatList)
put ~475 ms of the ~1,086 ms main-thread `drawAttributedString:` time in this
fix-up. With the patch it was ~3 ms.

## The fix (optional, off by default)

`patches-optional/react-native+0.89.0.patch` skips the edit for a colour key
when the whole truncated range already has the previous character's value for
it (including "no value"). The rest of the method is unchanged:

```objc
static BOOL RCTAttributedStringHasAttributeThroughoutRange(
    NSAttributedString *attributedString,
    NSAttributedStringKey key,
    id _Nullable value,
    NSRange range)
{
  NSRange effectiveRange;
  id current = [attributedString attribute:key
                                   atIndex:range.location
                     longestEffectiveRange:&effectiveRange
                                   inRange:range];
  return NSEqualRanges(effectiveRange, range) && (current == value || [current isEqual:value]);
}

// in processTruncatedAttributedText:
for (NSAttributedStringKey key in @[ NSForegroundColorAttributeName, NSBackgroundColorAttributeName ]) {
  id attribute = [textStorage attribute:key atIndex:characterRange.location - 1 effectiveRange:nil];
  if (RCTAttributedStringHasAttributeThroughoutRange(textStorage, key, attribute, characterRange)) {
    continue;
  }
  [textStorage removeAttribute:key range:characterRange];
  if (attribute != nullptr) {
    [textStorage addAttribute:key value:attribute range:characterRange];
  }
}
```

The coloured rows still get their truncated range recoloured, so the
ellipsis behaviour from
[#45412](https://github.com/react/react-native/pull/45412) is unchanged.

The patch is **not** applied on install, so the repo reproduces the bug as
cloned. To try it:

```sh
cd ReproducerApp
npx patch-package --patch-dir patches-optional
```

Then rebuild the iOS app (from source, see above) and repeat the steps. To
go back to stock, run `npx patch-package --patch-dir patches-optional --reverse`
and rebuild.

## Where it lives

`packages/react-native/ReactCommon/react/renderer/textlayoutmanager/platform/ios/react/renderer/textlayoutmanager/RCTTextLayoutManager.mm`,
`-processTruncatedAttributedText:textContainer:layoutManager:`. It's called
from `drawAttributedString:…` on every draw, and also from
`drawingFrameForAttributedString:…` when the
`enableIOSCompressedTextFrameAdjustment` feature flag is on (off by default).

The method is byte-for-byte identical in 0.85.0, 0.86.0, 0.87.0, 0.88.0,
0.89.0 and `main` (as of
[8c2589b](https://github.com/react/react-native/commit/8c2589b17b8e2f5b76bbab3d6a9fc59effd29784),
2026-12-14). The same fix applies to `main` with only the line offsets changed.
