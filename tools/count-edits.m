// Counts how often RN's truncation colour fix-up edits a text storage, without
// a debugger (lldb breakpoints slow the app down too much to count a full
// scroll). Injected into the app on the simulator; see BUG.md.
//
// Build:
//   xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=16.0 \
//     -fobjc-arc -dynamiclib -framework Foundation -framework UIKit \
//     tools/count-edits.m -o /tmp/count-edits.dylib
//
// Run (prints a line to the simulator log every second):
//   SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=/tmp/count-edits.dylib \
//     xcrun simctl launch <udid> org.reactjs.native.example.ReproducerApp -autoScroll 1
//   xcrun simctl spawn <udid> log stream --predicate 'eventMessage CONTAINS "[count-edits]"'

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

static long gTruncationPasses, gEdits, gEditsInFixup, gEditsOnColouredRows, gLayoutFills;
static int gInFixup;

static void Swizzle(Class cls, SEL sel, id (^makeBlock)(IMP original))
{
  Method method = class_getInstanceMethod(cls, sel);
  if (!method) {
    NSLog(@"[count-edits] missing -[%@ %@]", cls, NSStringFromSelector(sel));
    return;
  }
  method_setImplementation(method, imp_implementationWithBlock(makeBlock(method_getImplementation(method))));
}

__attribute__((constructor)) static void Install(void)
{
  // The app's classes aren't registered yet when an inserted library's constructor runs.
  dispatch_async(dispatch_get_main_queue(), ^{
    SEL fixupSel = NSSelectorFromString(@"processTruncatedAttributedText:textContainer:layoutManager:");
    Swizzle(NSClassFromString(@"RCTTextLayoutManager"), fixupSel, ^id(IMP original) {
      return ^(id self, NSTextStorage *textStorage, NSTextContainer *textContainer, NSLayoutManager *layoutManager) {
        gTruncationPasses++;
        gInFixup++;
        ((void (*)(id, SEL, id, id, id))original)(self, fixupSel, textStorage, textContainer, layoutManager);
        gInFixup--;
      };
    });

    // Called once per text storage edit, and invalidates the layout.
    SEL editedSel = @selector(textStorage:edited:range:changeInLength:invalidatedRange:);
    Swizzle([NSLayoutManager class], editedSel, ^id(IMP original) {
      return ^(id self, NSTextStorage *textStorage, NSUInteger mask, NSRange range, NSInteger delta, NSRange invalidated) {
        gEdits++;
        if (gInFixup) {
          gEditsInFixup++;
        }
        if ([textStorage.string containsString:@"#this-hashtag-is-truncated"]) {
          gEditsOnColouredRows++;
        }
        ((void (*)(id, SEL, id, NSUInteger, NSRange, NSInteger, NSRange))original)(
            self, editedSel, textStorage, mask, range, delta, invalidated);
      };
    });

    // Private: where TextKit 1 lays out (more) text.
    SEL fillSel = NSSelectorFromString(@"_fillLayoutHoleForCharacterRange:desiredNumberOfLines:isSoft:");
    Swizzle([NSLayoutManager class], fillSel, ^id(IMP original) {
      return ^(id self, NSRange range, NSUInteger lines, BOOL soft) {
        gLayoutFills++;
        ((void (*)(id, SEL, NSRange, NSUInteger, BOOL))original)(self, fillSel, range, lines, soft);
      };
    });

    [NSTimer scheduledTimerWithTimeInterval:1
                                    repeats:YES
                                      block:^(NSTimer *timer) {
                                        NSLog(
                                            @"[count-edits] truncationPasses=%ld textStorageEdits=%ld "
                                            @"editsInFixup=%ld editsOnColouredRows=%ld layoutFills=%ld",
                                            gTruncationPasses,
                                            gEdits,
                                            gEditsInFixup,
                                            gEditsOnColouredRows,
                                            gLayoutFills);
                                      }];
  });
}
