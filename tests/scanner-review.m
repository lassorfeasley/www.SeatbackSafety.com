// Exercise the native review window without starting device discovery.
#define main ScannerHelperMain
#import "../ops/scanner/ScanCard.m"
#undef main
#include <assert.h>

// Stand in for the two ImageCaptureCore calls used by bed preview.
@interface PreviewScanner : NSObject
@property BOOL requestedOverview;
@property NSUInteger overviewResolution;
@end
@implementation PreviewScanner
- (id)selectedFunctionalUnit { return self; }
- (BOOL)canPerformOverviewScan { return YES; }
- (void)requestOverviewScan { self.requestedOverview = YES; }
@end

int main(int argc, const char **argv) {
    @autoreleasepool {
        assert(argc == 3);
        [NSApplication sharedApplication];
        ScanCard *app = [ScanCard new];
        app.staging = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES];
        NSURL *image = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[2]]];
        [@"[-2]" writeToURL:[app.staging URLByAppendingPathComponent:@"associated-faces.json"]
                  atomically:YES encoding:NSUTF8StringEncoding error:NULL];
        app.panelCount = 2;
        [app buildWindow];
        assert(app.approvedRail.hidden);
        assert(app.faceButtons[2].tag == -2);
        assert(((ScannerButtonCell *)app.faceButtons[2].cell).associated);
        for (NSButton *face in app.faceButtons) {
            assert(face.state == NSControlStateValueOff);
            assert([face.title integerValue] == labs(face.tag));
        }
        for (NSNumber *count in @[@1, @3, @128]) {
            ScanCard *layout = [ScanCard new];
            layout.panelCount = count.integerValue;
            [layout buildWindow];
            NSScrollView *tiles = layout.faceButtons.firstObject.enclosingScrollView;
            assert(NSMinX(layout.scan.frame) == NSMaxX(tiles.frame) + 12);
            assert(NSMidY(layout.scan.frame) >= NSMinY(tiles.frame) && NSMidY(layout.scan.frame) <= NSMaxY(tiles.frame));
            assert(tiles.hasHorizontalScroller == (count.integerValue == 128));
            for (NSButton *action in @[layout.autoArea, layout.wholeBed, layout.adjustArea, layout.fullSize, layout.discard, layout.approve]) {
                assert(!NSIntersectsRect(layout.scan.frame, action.frame));
            }
        }
        PreviewScanner *scanner = [PreviewScanner new];
        app.scanner = (ICScannerDevice *)scanner;
        app.scannerReady = YES;
        [app updateReviewControls];
        assert(app.bedPreview.enabled && !app.scan.enabled);
        [app scanSide:nil];
        assert(!app.scanning);
        [app previewBed:nil];
        assert(scanner.requestedOverview && app.scanning);
        assert(!app.bedPreview.enabled && !app.scan.enabled);
        app.scanning = NO;
        [app.faceButtons[0] performClick:nil];
        assert(app.bedPreview.enabled && app.scan.enabled);
        [app.faceButtons[0] performClick:nil];
        assert(app.bedPreview.enabled && !app.scan.enabled);
        app.panelCount = 0;
        [app updateReviewControls];
        assert(app.scan.enabled);
        app.panelCount = 2;
        app.pending = image;
        app.preview.image = [[NSImage alloc] initWithContentsOfURL:image];
        [app updateReviewControls];
        assert(!app.approve.enabled);
        [app approveSide:nil];
        assert(app.pending && app.count == 0);
        for (NSInteger i = 0; i < 4; i++) {
            NSButton *face = app.faceButtons[i];
            [face performClick:nil];
            if (i == 0) [app.faceButtons[1] performClick:nil];
            app.pending = image;
            app.preview.image = [[NSImage alloc] initWithContentsOfURL:image];
            [app updateReviewControls];
            assert(app.approve.enabled && !app.approve.hidden);
            assert(app.scan.hidden && app.bedPreview.hidden && app.finish.hidden);
            [app approveSide:nil];
            if (i == 0) {
                NSArray *first = app.approvedFaces.allValues.firstObject;
                assert(([first isEqualToArray:@[@1, @2]]));
            }
            assert(app.showingBatch && app.scan.hidden && app.picker.hidden);
            assert(!app.another.hidden && !app.finish.hidden && app.finish.enabled);
            assert(app.approve.hidden && app.bedPreview.hidden);
            [app.another performClick:nil];
            assert(!app.showingBatch && !app.scan.hidden && !app.picker.hidden);
            assert(!app.scan.enabled && app.bedPreview.enabled);
            assert(app.count == i+1 && !app.approvedRail.hidden);
            assert(face.state == NSControlStateValueOff && ((ScannerButtonCell *)face.cell).associated);
            assert(app.approvedList.subviews.count == (i+1)*2);
            assert([((NSImageView *)app.approvedList.subviews[i*2]).image isValid]);
        }
        app.pending = image;
        [app updateReviewControls];
        assert(!app.approve.enabled);
        [app discardSide:nil];
        assert(app.count == 4 && !app.approvedRail.hidden);
        assert([app.approvedTitle.stringValue isEqualToString:@"Approved (4)"]);
    }
}
