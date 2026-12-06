// Exercise the native review window without starting device discovery.
#define main ScannerHelperMain
#import "../ops/scanner/ScanCard.m"
#undef main
#include <assert.h>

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
        for (NSInteger i = 0; i < 4; i++) {
            NSButton *face = app.faceButtons[i];
            face.state = NSControlStateValueOn;
            app.pending = image;
            app.preview.image = [[NSImage alloc] initWithContentsOfURL:image];
            [app approveSide:nil];
            assert(app.count == i+1 && !app.approvedRail.hidden);
            assert(face.state == NSControlStateValueOff && ((ScannerButtonCell *)face.cell).associated);
            assert(app.approvedList.subviews.count == (i+1)*2);
            assert([((NSImageView *)app.approvedList.subviews[i*2]).image isValid]);
        }
        app.pending = image;
        [app discardSide:nil];
        assert(app.count == 4 && !app.approvedRail.hidden);
        assert([app.approvedTitle.stringValue isEqualToString:@"Approved (4)"]);
    }
}
