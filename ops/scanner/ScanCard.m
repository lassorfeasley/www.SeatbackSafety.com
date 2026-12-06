// Capture with the scanner's macOS Image Capture driver. One window = one card.
#import <Cocoa/Cocoa.h>
#import <ImageCaptureCore/ImageCaptureCore.h>
#import <ImageIO/ImageIO.h>
#import "ScanAreaView.h"

@interface ScanCard : NSObject <NSApplicationDelegate, NSWindowDelegate, ICDeviceBrowserDelegate, ICScannerDeviceDelegate>
@property(strong) NSURL *staging;
@property(strong) NSWindow *window;
@property(strong) ICDeviceBrowser *browser;
@property(strong) ICScannerDevice *scanner;
@property(strong) NSURL *originals;
@property(strong) NSPopUpButton *devices;
@property(strong) NSPopUpButton *resolution;
@property(strong) NSButton *scan;
@property(strong) NSButton *bedPreview;
@property(strong) NSButton *retry;
@property BOOL scanning;
@property(strong) NSTextField *status;
@property(strong) NSButton *finish;
@property NSInteger count;
@property NSInteger panelCount;
@property BOOL booklet;
@property(strong) NSMutableArray<NSButton *> *faceButtons;
@property(strong) NSMutableDictionary *approvedFaces;
@property(strong) NSURL *pending;
@property(strong) ScanAreaView *preview;
@property(strong) NSButton *autoArea;
@property(strong) NSButton *wholeBed;
@property(strong) NSButton *adjustArea;
@property NSRect detectedDocuments;
@property(strong) NSButton *approve;
@property(strong) NSButton *discard;
@property(strong) NSButton *fullSize;
@property BOOL scannerReady;
@end

@implementation ScanCard
- (void)addFacePicker:(NSView *)content {
    self.faceButtons = [NSMutableArray array];
    self.approvedFaces = [NSMutableDictionary dictionary];
    NSTextField *title = [NSTextField labelWithString:@"Faces in this scan"];
    title.frame = NSMakeRect(20, 224, 180, 20);
    [content addSubview:title];
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(20, 151, 660, 71)];
    scroll.hasHorizontalScroller = self.panelCount * 56 > 590;
    scroll.drawsBackground = NO;
    NSView *grid = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, MAX(660, 70 + self.panelCount * 56), 54)];
    scroll.documentView = grid;
    [content addSubview:scroll];
    for (NSInteger row = 0; row < 2; row++) {
        NSString *side = row ? @"Back" : @"Front";
        CGFloat y = row ? 1 : 28;
        NSTextField *label = [NSTextField labelWithString:side];
        label.frame = NSMakeRect(0, y, 60, 20);
        [grid addSubview:label];
        for (NSInteger column = 0; column < self.panelCount; column++) {
            NSInteger number = row && !self.booklet ? self.panelCount-column : column+1;
            NSButton *button = [NSButton checkboxWithTitle:[@(number) stringValue] target:nil action:nil];
            button.frame = NSMakeRect(70+column*56, y, 56, 23);
            button.tag = row ? -number : number;
            [button setAccessibilityLabel:[NSString stringWithFormat:@"%@ %ld", side, (long)number]];
            [grid addSubview:button];
            [self.faceButtons addObject:button];
        }
    }
}
- (void)clearFaces {
    for (NSButton *button in self.faceButtons) button.state = NSControlStateValueOff;
}
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 700, 600)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"Scan a card · Seatback Safety";
    self.window.delegate = self;
    NSView *content = self.window.contentView;
    self.devices = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(16, 548, 260, 32)];
    self.devices.target = self;
    self.devices.action = @selector(connect:);
    self.resolution = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(284, 548, 110, 32)];
    self.resolution.target = self;
    self.resolution.action = @selector(resolutionChanged:);
    self.bedPreview = [NSButton buttonWithTitle:@"Preview" target:self action:@selector(previewBed:)];
    self.bedPreview.frame = NSMakeRect(400, 547, 120, 32);
    self.scan = [NSButton buttonWithTitle:@"Scan side" target:self action:@selector(scanSide:)];
    self.scan.frame = NSMakeRect(527, 547, 155, 32);
    self.scan.enabled = NO;
    self.retry = [NSButton buttonWithTitle:@"Reconnect" target:self action:@selector(connect:)];
    self.retry.frame = NSMakeRect(16, 14, 100, 32);
    self.retry.enabled = NO;
    NSURL *pictures = [NSFileManager.defaultManager URLsForDirectory:NSPicturesDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *originals = [pictures URLByAppendingPathComponent:@"Seatback Scans" isDirectory:YES];
    NSError *error = nil;
    if (![NSFileManager.defaultManager createDirectoryAtURL:originals withIntermediateDirectories:YES attributes:nil error:&error]) {
        fprintf(stderr, "%s\n", error.localizedDescription.UTF8String);
        exit(1);
    }
    self.originals = originals;
    self.status = [NSTextField wrappingLabelWithString:@"Looking for a scanner…"];
    self.status.frame = NSMakeRect(20, 61, 660, 42);
    self.finish = [NSButton buttonWithTitle:@"Add scans to card" target:self action:@selector(done:)];
    self.finish.frame = NSMakeRect(500, 14, 182, 32);
    self.finish.enabled = NO;
    self.preview = [[ScanAreaView alloc] initWithFrame:NSMakeRect(18, 249, 664, 288)];
    [self addFacePicker:content];
    self.preview.imageScaling = NSImageScaleProportionallyUpOrDown;
    self.preview.imageFrameStyle = NSImageFrameNone;
    self.preview.imageAlignment = NSImageAlignCenter;
    self.autoArea = [NSButton buttonWithTitle:@"Auto area" target:self action:@selector(useAutomaticArea:)];
    self.wholeBed = [NSButton buttonWithTitle:@"Full bed" target:self action:@selector(useFullBed:)];
    self.adjustArea = [NSButton buttonWithTitle:@"Adjust area" target:self action:@selector(adjustSelection:)];
    self.adjustArea.frame = NSMakeRect(400, 112, 132, 32);
    self.autoArea.frame = NSMakeRect(164, 112, 110, 32);
    self.wholeBed.frame = NSMakeRect(280, 112, 110, 32);
    self.approve = [NSButton buttonWithTitle:@"Approve side" target:self action:@selector(approveSide:)];
    self.discard = [NSButton buttonWithTitle:@"Discard side" target:self action:@selector(discardSide:)];
    self.fullSize = [NSButton buttonWithTitle:@"View full size" target:self action:@selector(viewFullSize:)];
    self.fullSize.frame = NSMakeRect(16, 112, 138, 32);
    self.discard.frame = NSMakeRect(405, 112, 132, 32);
    self.approve.frame = NSMakeRect(542, 112, 140, 32);
    [self updateReviewControls];
    for (NSView *view in @[self.preview, self.autoArea, self.wholeBed, self.adjustArea, self.approve, self.discard, self.fullSize, self.devices, self.resolution, self.bedPreview, self.scan, self.retry, self.status, self.finish]) [content addSubview:view];
    self.browser = [ICDeviceBrowser new];
    self.browser.delegate = self;
    self.browser.browsedDeviceTypeMask = (ICDeviceTypeMask)(ICDeviceTypeMaskScanner | ICDeviceLocationTypeMaskLocal | ICDeviceLocationTypeMaskShared);
    [self.browser start];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}
- (void)updateReviewControls {
    self.autoArea.hidden = self.wholeBed.hidden = !self.preview.editingArea;
    self.autoArea.enabled = !NSIsEmptyRect(self.detectedDocuments);
    self.adjustArea.hidden = !self.preview.editingArea || !self.preview.focusArea;
    self.approve.hidden = self.discard.hidden = self.fullSize.hidden = self.preview.editingArea;
    self.approve.enabled = self.pending && self.preview.image && !self.scanning;
    self.discard.enabled = self.pending && !self.scanning;
    self.fullSize.enabled = self.pending != nil;
    self.scan.enabled = self.scannerReady && !self.scanning && !self.pending;
    self.bedPreview.enabled = self.scan.enabled && self.scanner.selectedFunctionalUnit.canPerformOverviewScan;
    self.bedPreview.toolTip = self.scannerReady && !self.scanner.selectedFunctionalUnit.canPerformOverviewScan
        ? @"This scanner does not support a bed overview." : @"Quick view of the scanner bed";
    self.finish.enabled = self.count > 0 && !self.scanning && !self.pending;
}
- (void)viewFullSize:(id)sender {
    if (self.pending) [NSWorkspace.sharedWorkspace openURL:self.pending];
}
- (void)discardSide:(id)sender {
    if (!self.pending || self.scanning) return;
    self.pending = nil;
    self.preview.image = nil;
    [self clearFaces];
    self.status.stringValue = @"Side discarded from this batch. You can scan it again.";
    [self updateReviewControls];
}
- (void)deviceBrowser:(ICDeviceBrowser *)browser didAddDevice:(ICDevice *)device moreComing:(BOOL)more {
    if (![device isKindOfClass:ICScannerDevice.class]) return;
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:device.name ?: @"Scanner" action:nil keyEquivalent:@""];
    item.representedObject = device;
    [self.devices.menu addItem:item];
    if (!self.scanner) { [self.devices selectItem:item]; [self connect:nil]; }
}
- (void)deviceBrowser:(ICDeviceBrowser *)browser didRemoveDevice:(ICDevice *)device moreGoing:(BOOL)more {
    NSInteger index = [self.devices indexOfItemWithRepresentedObject:device];
    if (index >= 0) [self.devices removeItemAtIndex:index];
    [self didRemoveDevice:device];
}
- (void)didRemoveDevice:(ICDevice *)device {
    if (device != self.scanner) return;
    self.scanner = nil;
    self.scan.enabled = NO;
    self.scanning = NO;
    self.devices.enabled = self.resolution.enabled = YES;
    [self clearArea];
    self.scannerReady = NO;
    [self updateReviewControls];
    self.retry.enabled = self.devices.numberOfItems > 0;
    self.status.stringValue = @"Scanner disconnected. Reconnect it to continue.";
}
- (void)connect:(id)sender {
    ICScannerDevice *next = self.devices.selectedItem.representedObject;
    if (!next || self.scanning) return;
    if (next != self.scanner) {
        self.scanner.delegate = nil;
        if (self.scanner.hasOpenSession) [self.scanner requestCloseSession];
    }
    [self clearArea];
    self.scannerReady = NO;
    self.scanner = next;
    next.delegate = self;
    [self updateReviewControls];
    self.retry.enabled = NO;
    self.status.stringValue = [NSString stringWithFormat:@"Connecting to %@…", next.name];
    if (next.hasOpenSession) [next requestSelectFunctionalUnit:ICScannerFunctionalUnitTypeFlatbed];
    else [next requestOpenSession];
}
- (void)device:(ICDevice *)device didOpenSessionWithError:(NSError *)error {
    if (device != self.scanner) return;
    self.retry.enabled = YES;
    if (error) {
        self.status.stringValue = [NSString stringWithFormat:@"%@. Close any other scanner window and click Reconnect.", error.localizedDescription];
        return;
    }
    self.status.stringValue = @"Loading scanner settings…";
    [self.scanner requestSelectFunctionalUnit:ICScannerFunctionalUnitTypeFlatbed];
}
- (void)device:(ICDevice *)device didCloseSessionWithError:(NSError *)error {
    if (device != self.scanner) return;
    self.scan.enabled = NO;
    self.retry.enabled = YES;
    self.devices.enabled = self.resolution.enabled = YES;
    self.scanning = NO;
    [self clearArea];
    self.scannerReady = NO;
    [self updateReviewControls];
    self.status.stringValue = error.localizedDescription ?: @"Scanner session closed. Click Reconnect.";
}
- (void)deviceDidBecomeReady:(ICDevice *)device {
    if (device != self.scanner || self.scanning) return;
    ICScannerFunctionalUnit *unit = self.scanner.selectedFunctionalUnit;
    if (unit.type != ICScannerFunctionalUnitTypeFlatbed &&
        [self.scanner.availableFunctionalUnitTypes containsObject:@(ICScannerFunctionalUnitTypeFlatbed)]) {
        [self.scanner requestSelectFunctionalUnit:ICScannerFunctionalUnitTypeFlatbed];
        return;
    }
    NSInteger selectedDpi = self.resolution.selectedTag;
    [self.resolution removeAllItems];
    NSMutableIndexSet *values = [unit.preferredResolutions mutableCopy] ?: [NSMutableIndexSet indexSet];
    for (NSNumber *dpi in @[@150, @300, @600, @1200, @(unit.resolution)]) {
        if (dpi.integerValue > 0 && [unit.supportedResolutions containsIndex:dpi.unsignedIntegerValue]) [values addIndex:dpi.unsignedIntegerValue];
    }
    [values enumerateIndexesUsingBlock:^(NSUInteger dpi, BOOL *stop) {
        [self.resolution addItemWithTitle:[NSString stringWithFormat:@"%lu dpi", (unsigned long)dpi]];
        self.resolution.lastItem.tag = dpi;
    }];
    if (![self.resolution selectItemWithTag:selectedDpi] && ![self.resolution selectItemWithTag:600] && ![self.resolution selectItemWithTag:300]) {
        [self.resolution selectItemWithTag:unit.resolution];
    }
    self.scannerReady = self.resolution.numberOfItems > 0 && unit.physicalSize.width > 0 && unit.physicalSize.height > 0;
    self.retry.enabled = YES;
    [self updateReviewControls];
    if (self.pending || self.preview.editingArea) return;
    self.status.stringValue = self.scan.enabled ? @"Ready. Place one side on the glass, then click Scan side." : @"Scanner settings unavailable. Click Reconnect.";
    NSLog(@"%@ — %@ (%ld dpi)", device.name, self.status.stringValue, (long)self.resolution.selectedTag);
}
- (void)scannerDevice:(ICScannerDevice *)scanner didSelectFunctionalUnit:(ICScannerFunctionalUnit *)unit error:(NSError *)error {
    if (scanner != self.scanner) return;
    if (error) { self.status.stringValue = error.localizedDescription; self.retry.enabled = YES; }
    else [self deviceDidBecomeReady:scanner];
}
- (void)clearArea {
    if (self.preview.editingArea) self.preview.image = nil;
    self.preview.editingArea = NO;
    self.preview.focusArea = NO;
    self.preview.manualArea = NO;
    self.preview.area = FullBed;
    self.detectedDocuments = NSZeroRect;
    [self.window invalidateCursorRectsForView:self.preview];
    [self.preview setNeedsDisplay:YES];
}
- (void)useAutomaticArea:(id)sender {
    ICScannerFunctionalUnit *unit = self.scanner.selectedFunctionalUnit;
    self.preview.area = PaddedDocuments(self.detectedDocuments, self.preview.image.size,
                                        unit.overviewResolution ?: 72, self.resolution.selectedTag);
    self.preview.focusArea = !NSEqualRects(self.preview.area, FullBed);
    if (self.preview.focusArea) self.status.stringValue = @"Card area selected with up to 300 px of margin. Click Scan side to capture it.";
    [self.window invalidateCursorRectsForView:self.preview];
    [self updateReviewControls];
    self.preview.manualArea = NO;
    [self.preview setNeedsDisplay:YES];
}
- (void)resolutionChanged:(id)sender {
    if (self.preview.editingArea && !self.preview.manualArea) [self useAutomaticArea:nil];
}
- (void)adjustSelection:(id)sender {
    self.preview.focusArea = NO;
    self.status.stringValue = @"Drag on the bed preview to set the scan area.";
    [self.window invalidateCursorRectsForView:self.preview];
    [self.preview setNeedsDisplay:YES];
    [self updateReviewControls];
}
- (void)useFullBed:(id)sender {
    [self adjustSelection:nil];
    self.preview.area = FullBed;
    self.preview.manualArea = YES;
    [self.preview setNeedsDisplay:YES];
}
- (void)beginCapture {
    [self clearArea];
    self.scanning = YES;
    self.devices.enabled = self.retry.enabled = self.resolution.enabled = NO;
    self.preview.image = nil;
    [self updateReviewControls];
}
- (void)previewBed:(id)sender {
    if (!self.bedPreview.enabled) return;
    [self beginCapture];
    self.scanner.selectedFunctionalUnit.overviewResolution = 72;
    self.status.stringValue = @"Previewing the scanner bed…";
    [self.scanner requestOverviewScan];
}
- (void)scannerDevice:(ICScannerDevice *)scanner didCompleteOverviewScanWithError:(NSError *)error {
    if (scanner != self.scanner) return;
    self.scanning = NO;
    self.devices.enabled = self.retry.enabled = self.resolution.enabled = YES;
    CGImageRef image = scanner.selectedFunctionalUnit.overviewImage;
    if (image && !error) {
        NSSize pixels = NSMakeSize(CGImageGetWidth(image), CGImageGetHeight(image));
        self.preview.image = [[NSImage alloc] initWithCGImage:image size:pixels];
        self.detectedDocuments = DocumentBounds(image);
        self.preview.editingArea = YES;
        [self useAutomaticArea:nil];
        [self.window invalidateCursorRectsForView:self.preview];
    }
    self.status.stringValue = error.localizedDescription ?: (self.preview.image
        ? (NSIsEmptyRect(self.detectedDocuments)
            ? @"Full bed selected. Drag on the preview to choose a scan area, then click Scan side."
            : @"Card area selected with up to 300 px of margin. Click Scan side to capture it.")
        : @"No bed preview received. Try Preview again or click Scan side.");
    [self updateReviewControls];
}
- (void)scanSide:(id)sender {
    if (!self.scan.enabled || self.scanning) return;
    ICScannerFunctionalUnit *unit = self.scanner.selectedFunctionalUnit;
    unit.pixelDataType = ICScannerPixelDataTypeRGB;
    if ([unit.supportedBitDepths containsIndex:8]) unit.bitDepth = ICScannerBitDepth8Bits;
    unit.resolution = self.resolution.selectedTag;
    unit.scanArea = ScannerArea(self.preview.editingArea ? self.preview.area : FullBed, unit.physicalSize);
    self.scanner.transferMode = ICScannerTransferModeFileBased;
    self.scanner.downloadsDirectory = self.originals;
    self.scanner.documentName = [@"Card scan " stringByAppendingString:NSUUID.UUID.UUIDString];
    self.scanner.documentUTI = @"public.jpeg";
    [self beginCapture];
    self.status.stringValue = @"Scanning this side…";
    [self.scanner requestScan];
}
- (void)scannerDevice:(ICScannerDevice *)scanner didCompleteScanWithError:(NSError *)error {
    if (scanner != self.scanner) return;
    self.scanning = NO;
    self.devices.enabled = self.retry.enabled = self.resolution.enabled = YES;
    [self updateReviewControls];
    if (error) self.status.stringValue = error.localizedDescription;
}
- (void)applicationWillTerminate:(NSNotification *)notification {
    if (self.scanning) [self.scanner cancelScan];
    if (self.scanner.hasOpenSession) [self.scanner requestCloseSession];
    [self.browser stop];
}
- (void)scannerDevice:(ICScannerDevice *)scanner didScanToURL:(NSURL *)url {
    if (scanner != self.scanner || !url || self.pending) return;
    self.pending = url;
    CGImageSourceRef source = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
    NSDictionary *options = @{(__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
        (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @1600};
    CGImageRef thumbnail = source ? CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options) : NULL;
    self.preview.image = thumbnail ? [[NSImage alloc] initWithCGImage:thumbnail size:NSZeroSize] : nil;
    if (thumbnail) CGImageRelease(thumbnail);
    if (source) CFRelease(source);
    self.status.stringValue = self.preview.image ? @"Review this side, then approve it or discard it to scan again."
        : @"Could not preview this side. Discard it and scan again as JPEG.";
    [self updateReviewControls];
}
- (void)approveSide:(id)sender {
    if (!self.pending || !self.preview.image || self.scanning) return;
    NSURL *url = self.pending;
    NSError *error = nil;
    NSFileManager *files = NSFileManager.defaultManager;
    NSString *ext = url.pathExtension.lowercaseString;
    if ([ext isEqualToString:@"jpeg"]) ext = @"jpg";
    NSString *name = [NSString stringWithFormat:@"scan-%04ld", (long)self.count + 1];
    NSURL *target = [self.staging URLByAppendingPathComponent:name];
    if ([@[@"jpg", @"png"] containsObject:ext]) {
        target = [target URLByAppendingPathExtension:ext];
        if (![files copyItemAtURL:url toURL:target error:&error]) {
            self.status.stringValue = error.localizedDescription;
            return;
        }
    } else if ([ext isEqualToString:@"pdf"]) {
        self.status.stringValue = @"The original PDF was saved. Choose JPEG in the scanner settings and scan again.";
        return;
    } else {
        // Keep the driver's original and give the browser a lossless image it can decode.
        CGImageSourceRef source = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
        if (!source || CGImageSourceGetCount(source) != 1) {
            if (source) CFRelease(source);
            self.status.stringValue = @"Choose JPEG, PNG, or single-page TIFF in the scanner settings and scan again.";
            return;
        }
        target = [target URLByAppendingPathExtension:@"png"];
        CGImageDestinationRef dest = CGImageDestinationCreateWithURL((__bridge CFURLRef)target, CFSTR("public.png"), 1, NULL);
        if (dest) CGImageDestinationAddImageFromSource(dest, source, 0, NULL);
        BOOL ok = dest && CGImageDestinationFinalize(dest);
        CFRelease(source);
        if (dest) CFRelease(dest);
        if (!ok) {
            [files removeItemAtURL:target error:NULL];
            self.status.stringValue = @"Could not prepare the image. Choose JPEG and scan again.";
            return;
        }
    }
    self.pending = nil;
    NSMutableArray *faces = [NSMutableArray array];
    for (NSButton *button in self.faceButtons) if (button.state == NSControlStateValueOn) [faces addObject:@(button.tag)];
    self.approvedFaces[target.lastPathComponent] = faces;
    // Publish a small preview atomically so orientation can start during the next scan.
    NSBitmapImageRep *rep = [NSBitmapImageRep imageRepWithData:self.preview.image.TIFFRepresentation];
    NSData *jpeg = [rep representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@0.9}];
    [jpeg writeToURL:[self.staging URLByAppendingPathComponent:[name stringByAppendingString:@".preview"]] atomically:YES];
    self.preview.image = nil;
    [self clearFaces];
    self.count++;
    self.status.stringValue = [NSString stringWithFormat:@"%ld approved. Scan another side or add these scans to the card.", (long)self.count];
    [self updateReviewControls];
}
- (void)done:(id)sender {
    if (self.pending || self.scanning || !self.count) return;
    NSError *error = nil;
    NSData *labels = [NSJSONSerialization dataWithJSONObject:self.approvedFaces options:0 error:&error];
    if (![labels writeToURL:[self.staging URLByAppendingPathComponent:@"faces.json"] options:NSDataWritingAtomic error:&error]) {
        self.status.stringValue = error.localizedDescription;
        return;
    }
    if (![@"" writeToURL:[self.staging URLByAppendingPathComponent:@"complete"] atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
        self.status.stringValue = error.localizedDescription;
        return;
    }
    [NSApp terminate:nil]; }
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 4) return 1;
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        __attribute__((objc_precise_lifetime)) ScanCard *controller = [ScanCard new];
        controller.staging = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES];
        controller.panelCount = MAX(1, MIN(128, atoi(argv[2])));
        controller.booklet = atoi(argv[3]) == 1;
        app.delegate = controller;
        [app run];
        return 0;
    }
}
