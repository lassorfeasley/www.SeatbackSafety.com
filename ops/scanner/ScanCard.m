// Capture with the scanner's macOS Image Capture driver. One window = one card.
#import <Cocoa/Cocoa.h>
#import <ImageCaptureCore/ImageCaptureCore.h>
#import <ImageIO/ImageIO.h>
#import "ScanAreaView.h"

static NSColor *Ink(void) { return [NSColor colorWithSRGBRed:.059 green:.090 blue:.165 alpha:1]; }
static NSColor *Border(void) { return [NSColor colorWithSRGBRed:.886 green:.910 blue:.941 alpha:1]; }
static NSColor *Muted(void) { return [NSColor colorWithSRGBRed:.33 green:.39 blue:.47 alpha:1]; }
static NSFont *Type(CGFloat size, NSFontWeight weight) {
    NSString *name = weight >= NSFontWeightSemibold ? @"FunnelDisplay-SemiBold" : @"FunnelDisplay-Regular";
    return [NSFont fontWithName:name size:size] ?: [NSFont systemFontOfSize:size weight:weight];
}

static NSColor *SelectedFaceColor(void) { return [NSColor colorWithSRGBRed:.94 green:.27 blue:.27 alpha:1]; }

@interface ScannerButtonCell : NSButtonCell
@property BOOL primary;
@property BOOL face;
@property BOOL associated;
@end
@implementation ScannerButtonCell
- (void)drawWithFrame:(NSRect)frame inView:(NSView *)view {
    BOOL selected = self.face && self.state == NSControlStateValueOn;
    if (self.face) {
        NSRect tile = NSInsetRect(frame, 1, 1);
        NSColor *red = SelectedFaceColor();
        [(selected ? red : NSColor.whiteColor) setFill];
        NSRectFill(tile);
        [(selected ? red : Ink()) setStroke];
        [NSBezierPath strokeRect:NSInsetRect(tile, .5, .5)];
        NSDictionary *numberStyle = @{NSFontAttributeName: Type(12, NSFontWeightSemibold),
                                      NSForegroundColorAttributeName: Ink()};
        NSSize numberSize = [self.title sizeWithAttributes:numberStyle];
        CGFloat down = view.isFlipped ? 1 : -1;
        CGFloat centerY = NSMidY(tile) + (self.associated ? 4 * down : 0);
        [self.title drawAtPoint:NSMakePoint(round(NSMidX(tile)-numberSize.width/2), round(centerY-numberSize.height/2))
                 withAttributes:numberStyle];
        if (self.associated) {
            NSBezierPath *check = [NSBezierPath bezierPath];
            CGFloat x = NSMidX(tile), y = NSMidY(tile) - 8 * down;
            [check moveToPoint:NSMakePoint(x-3,y)];
            [check lineToPoint:NSMakePoint(x-1,y+2*down)];
            [check lineToPoint:NSMakePoint(x+4,y-3*down)];
            check.lineWidth = 2;
            [(selected ? NSColor.whiteColor : Ink()) setStroke];
            [check stroke];
        }
        return;
    }
    BOOL dark = self.primary;
    NSColor *fill = dark ? Ink() : NSColor.whiteColor;
    if (self.highlighted) fill = dark ? Muted() : Border();
    if (!self.enabled) fill = dark ? [NSColor colorWithWhite:.86 alpha:1] : [NSColor colorWithWhite:.97 alpha:1];
    [fill setFill];
    NSRectFill(frame);
    [(dark ? fill : Border()) setStroke];
    [NSBezierPath strokeRect:NSInsetRect(frame, .5, .5)];
    NSColor *text = self.enabled ? (dark ? NSColor.whiteColor : Ink()) : Muted();
    NSDictionary *attributes = @{NSFontAttributeName: Type(13, NSFontWeightSemibold), NSForegroundColorAttributeName:text};
    NSSize size = [self.title sizeWithAttributes:attributes];
    [self.title drawAtPoint:NSMakePoint(round(NSMidX(frame)-size.width/2),round(NSMidY(frame)-size.height/2))
             withAttributes:attributes];
}
@end

static NSButton *Action(NSString *title, id target, SEL action, BOOL primary, BOOL face) {
    NSButton *button = [NSButton new];
    ScannerButtonCell *cell = [[ScannerButtonCell alloc] initTextCell:title];
    [cell setButtonType:face ? NSButtonTypeSwitch : NSButtonTypeMomentaryPushIn];
    cell.primary = primary;
    cell.face = face;
    button.cell = cell;
    button.title = title;
    button.target = target;
    button.action = action;
    button.focusRingType = NSFocusRingTypeExterior;
    return button;
}

static NSTextField *Label(NSString *text, CGFloat size, NSFontWeight weight, NSColor *color, NSRect frame) {
    NSTextField *label = [NSTextField labelWithString:text];
    label.font = Type(size, weight);
    label.textColor = color;
    label.frame = frame;
    return label;
}

static void Surface(NSView *parent, NSRect frame, NSColor *color) {
    NSView *surface = [[NSView alloc] initWithFrame:frame];
    surface.wantsLayer = YES;
    surface.layer.backgroundColor = color.CGColor;
    [parent addSubview:surface];
}

@interface ApprovedList : NSView
@end
@implementation ApprovedList
- (BOOL)isFlipped { return YES; }
@end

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
@property(strong) NSView *approvedRail;
@property(strong) NSScrollView *approvedScroll;
@property(strong) ApprovedList *approvedList;
@property(strong) NSTextField *approvedTitle;
@property(strong) NSMutableSet<NSNumber *> *associatedFaces;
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
@property BOOL showingBatch;
@property(strong) NSView *picker;
@property(strong) NSArray<NSView *> *setupControls;
@property(strong) NSArray<NSTextField *> *steps;
@property(strong) NSTextField *stageTitle;
@property(strong) NSTextField *stageHint;
@property(strong) NSTextField *emptyHint;
@property(strong) NSTextField *batchTitle;
@property(strong) NSButton *another;
@end

@implementation ScanCard
- (void)updateFaceButton:(NSButton *)button {
    BOOL associated = [self.associatedFaces containsObject:@(button.tag)];
    ((ScannerButtonCell *)button.cell).associated = associated;
    NSString *label = [NSString stringWithFormat:@"%@ %ld", button.tag > 0 ? @"Front" : @"Back", labs(button.tag)];
    button.toolTip = [label stringByAppendingString:associated ? @" · Has image" : @" · No image yet"];
    [button setAccessibilityLabel:button.toolTip];
    button.needsDisplay = YES;
}
- (void)addFacePicker:(NSView *)content {
    NSURL *file = [self.staging URLByAppendingPathComponent:@"associated-faces.json"];
    NSData *data = file ? [NSData dataWithContentsOfURL:file] : nil;
    NSArray *initial = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
    self.associatedFaces = [NSMutableSet setWithArray:[initial isKindOfClass:NSArray.class] ? initial : @[]];
    self.faceButtons = [NSMutableArray array];
    self.approvedFaces = [NSMutableDictionary dictionary];
    if (!self.panelCount) return;
    [content addSubview:Label(@"Faces in this scan", 14, NSFontWeightSemibold, Ink(), NSMakeRect(22,151,142,22))];
    [content addSubview:Label(@"Select all visible faces.", 12, NSFontWeightRegular, Muted(), NSMakeRect(170,152,158,18))];
    Surface(content, NSMakeRect(338,156,10,12), SelectedFaceColor());
    [content addSubview:Label(@"In this scan", 12, NSFontWeightMedium, Ink(), NSMakeRect(354,152,75,18))];
    Surface(content, NSMakeRect(438,156,10,12), Ink());
    Surface(content, NSMakeRect(439,157,8,10), NSColor.whiteColor);
    [content addSubview:Label(@"Excluded", 12, NSFontWeightMedium, Ink(), NSMakeRect(454,152,63,18))];
    [content addSubview:Label(@"✓  Already has an image", 12, NSFontWeightMedium, Ink(), NSMakeRect(525,152,180,18))];
    CGFloat gridWidth = 52 + self.panelCount * 32;
    CGFloat visibleWidth = MIN(gridWidth, 260);
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(22,69,visibleWidth,80)];
    scroll.hasHorizontalScroller = gridWidth > visibleWidth;
    self.scan.frame = NSMakeRect(NSMaxX(scroll.frame) + 12, 91, 118, 35);
    scroll.drawsBackground = NO;
    NSView *grid = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, gridWidth, 62)];
    scroll.documentView = grid;
    [content addSubview:scroll];
    for (NSInteger row = 0; row < 2; row++) {
        NSString *side = row ? @"Back" : @"Front";
        CGFloat y = row ? 1 : 32;
        [grid addSubview:Label(side, 12, NSFontWeightMedium, Muted(), NSMakeRect(0, y+4, 50, 18))];
        for (NSInteger column = 0; column < self.panelCount; column++) {
            NSInteger number = row && !self.booklet ? self.panelCount-column : column+1;
            NSButton *button = Action([@(number) stringValue], self, @selector(faceChanged:), NO, YES);
            button.frame = NSMakeRect(52+column*32, y, 31, 31);
            button.tag = row ? -number : number;
            button.state = NSControlStateValueOff;
            [self updateFaceButton:button];
            [grid addSubview:button];
            [self.faceButtons addObject:button];
        }
    }
}
- (void)addApprovedRail:(NSView *)content {
    self.approvedRail = [[NSView alloc] initWithFrame:NSMakeRect(633,181,147,334)];
    self.approvedRail.wantsLayer = YES;
    self.approvedRail.layer.backgroundColor = NSColor.whiteColor.CGColor;
    Surface(self.approvedRail, NSMakeRect(0,0,1,334), Border());
    self.approvedTitle = Label(@"Approved", 13, NSFontWeightSemibold, Ink(), NSMakeRect(12,301,130,21));
    [self.approvedRail addSubview:self.approvedTitle];
    self.approvedScroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(8,7,135,286)];
    self.approvedScroll.hasVerticalScroller = YES;
    self.approvedScroll.autohidesScrollers = YES;
    self.approvedScroll.drawsBackground = NO;
    self.approvedList = [[ApprovedList alloc] initWithFrame:NSMakeRect(0,0,112,286)];
    self.approvedScroll.documentView = self.approvedList;
    [self.approvedRail addSubview:self.approvedScroll];
    self.approvedRail.hidden = YES;
    [content addSubview:self.approvedRail];
}

- (void)appendApprovedImage:(NSImage *)source faces:(NSArray<NSNumber *> *)faces {
    NSInteger index = self.count;
    CGFloat y = index * 90;
    self.approvedList.frame = NSMakeRect(0,0,112,MAX(286,y+90));
    NSSize small = NSMakeSize(108,66);
    NSImage *thumb = [[NSImage alloc] initWithSize:small];
    [thumb lockFocus];
    [[NSColor colorWithWhite:.945 alpha:1] setFill];
    NSRectFill(NSMakeRect(0,0,small.width,small.height));
    NSSize original = source.size;
    CGFloat scale = MIN(small.width/MAX(1,original.width), small.height/MAX(1,original.height));
    CGFloat w = original.width*scale, h = original.height*scale;
    [source drawInRect:NSMakeRect((small.width-w)/2,(small.height-h)/2,w,h) fromRect:NSZeroRect
             operation:NSCompositingOperationSourceOver fraction:1];
    [thumb unlockFocus];
    NSImageView *image = [[NSImageView alloc] initWithFrame:NSMakeRect(4,y,108,66)];
    image.image = thumb;
    NSString *caption = [NSString stringWithFormat:@"Scan %ld", (long)index+1];
    NSMutableArray *labels = [NSMutableArray array];
    for (NSNumber *n in faces) [labels addObject:[NSString stringWithFormat:@"%@ %ld",
        n.integerValue > 0 ? @"Front" : @"Back", labs(n.integerValue)]];
    image.toolTip = labels.count ? [NSString stringWithFormat:@"%@ · %@", caption, [labels componentsJoinedByString:@", "]] : caption;
    [image setAccessibilityLabel:image.toolTip];
    [self.approvedList addSubview:image];
    [self.approvedList addSubview:Label(caption,11,NSFontWeightMedium,Muted(),NSMakeRect(4,y+68,108,18))];
    self.approvedTitle.stringValue = [NSString stringWithFormat:@"Approved (%ld)", (long)index+1];
    self.approvedRail.hidden = NO;
    self.preview.frame = NSMakeRect(20,191,593,313);
    [self.approvedList scrollRectToVisible:NSMakeRect(0,y,112,90)];
}

- (NSArray<NSNumber *> *)selectedFaces {
    NSMutableArray *faces = [NSMutableArray array];
    for (NSButton *button in self.faceButtons) if (button.state == NSControlStateValueOn) [faces addObject:@(button.tag)];
    return faces;
}
- (void)faceChanged:(id)sender {
    [self updateReviewControls];
}
- (void)clearFaces {
    for (NSButton *button in self.faceButtons) button.state = NSControlStateValueOff;
}
- (void)buildWindow {
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 780, 652)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"Scan a card · Seatback Safety";
    self.window.delegate = self;
    NSView *content = self.window.contentView;
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
    self.window.backgroundColor = NSColor.whiteColor;
    NSURL *logo = [[[NSBundle mainBundle].executableURL URLByDeletingLastPathComponent] URLByAppendingPathComponent:@"logo.png"];
    NSImageView *mark = [[NSImageView alloc] initWithFrame:NSMakeRect(22,602,28,28)];
    mark.image = [[NSImage alloc] initWithContentsOfURL:logo];
    [content addSubview:mark];
    self.stageTitle = Label(@"", 22, NSFontWeightSemibold, Ink(), NSMakeRect(60,599,295,32));
    [content addSubview:self.stageTitle];
    NSMutableArray *steps = [NSMutableArray array];
    for (NSString *name in @[@"1  Scan a side", @"2  Review", @"3  Add to card"]) {
        NSTextField *step = Label(name, 13, NSFontWeightSemibold, Muted(), NSMakeRect(376+steps.count*128,601,118,25));
        step.alignment = NSTextAlignmentCenter;
        [content addSubview:step];
        [steps addObject:step];
    }
    self.steps = steps;
    NSTextField *scannerLabel = Label(@"Scanner", 12, NSFontWeightMedium, Muted(), NSMakeRect(22,566,230,18));
    NSTextField *resolutionLabel = Label(@"Resolution", 12, NSFontWeightMedium, Muted(), NSMakeRect(302,566,145,18));
    [content addSubview:scannerLabel];
    [content addSubview:resolutionLabel];
    self.stageHint = Label(@"", 15, NSFontWeightMedium, Ink(), NSMakeRect(22,535,736,32));
    [content addSubview:self.stageHint];
    Surface(content, NSMakeRect(0,180,780,336), [NSColor colorWithWhite:.945 alpha:1]);
    for (NSNumber *y in @[@60, @180, @515]) Surface(content, NSMakeRect(0,y.doubleValue,780,1), Border());
    self.devices = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(22, 528, 268, 35)];
    self.devices.target = self;
    self.devices.action = @selector(connect:);
    self.resolution = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(302, 528, 135, 35)];
    self.resolution.target = self;
    self.resolution.action = @selector(resolutionChanged:);
    for (NSPopUpButton *menu in @[self.devices, self.resolution]) {
        menu.bordered = NO;
        menu.font = Type(14, NSFontWeightMedium);
        menu.wantsLayer = YES;
        menu.layer.borderColor = Border().CGColor;
        menu.layer.borderWidth = 1;
    }
    self.bedPreview = Action(@"Preview (optional)", self, @selector(previewBed:), NO, NO);
    self.bedPreview.frame = NSMakeRect(449, 528, 153, 35);
    self.scan = Action(@"Scan side", self, @selector(scanSide:), YES, NO);
    self.scan.frame = NSMakeRect(22, 94, 142, 35);
    self.scan.enabled = NO;
    self.retry = Action(@"Reconnect", self, @selector(connect:), NO, NO);
    self.retry.frame = NSMakeRect(22, 13, 90, 34);
    self.retry.enabled = NO;
    self.status = [NSTextField wrappingLabelWithString:@"Looking for a scanner…"];
    self.status.font = Type(12, NSFontWeightRegular);
    self.status.textColor = Muted();
    self.status.frame = NSMakeRect(125, 7, 437, 45);
    self.finish = Action(@"Add scans to card", self, @selector(done:), YES, NO);
    self.finish.frame = NSMakeRect(577, 13, 181, 34);
    self.finish.enabled = NO;
    self.preview = [[ScanAreaView alloc] initWithFrame:NSMakeRect(20, 191, 740, 313)];
    self.picker = [[NSView alloc] initWithFrame:NSMakeRect(0,60,780,120)];
    self.picker.boundsOrigin = NSMakePoint(0,60);
    [content addSubview:self.picker];
    [self addFacePicker:self.picker];
    self.setupControls = @[scannerLabel, resolutionLabel, self.devices, self.resolution, self.bedPreview];
    self.another = Action(@"Scan another side", self, @selector(anotherSide:), NO, NO);
    self.another.frame = NSMakeRect(405,95,162,38);
    self.batchTitle = Label(@"", 17, NSFontWeightSemibold, Ink(), NSMakeRect(22,97,371,29));
    [content addSubview:self.batchTitle];
    [content addSubview:self.another];
    self.preview.imageScaling = NSImageScaleProportionallyUpOrDown;
    self.preview.imageFrameStyle = NSImageFrameNone;
    self.preview.imageAlignment = NSImageAlignCenter;
    self.autoArea = Action(@"Auto area", self, @selector(useAutomaticArea:), NO, NO);
    self.wholeBed = Action(@"Full bed", self, @selector(useFullBed:), NO, NO);
    self.adjustArea = Action(@"Adjust area", self, @selector(adjustSelection:), NO, NO);
    self.adjustArea.frame = NSMakeRect(653, 111, 105, 34);
    self.autoArea.frame = NSMakeRect(449, 111, 98, 34);
    self.wholeBed.frame = NSMakeRect(553, 111, 94, 34);
    self.approve = Action(@"Approve side", self, @selector(approveSide:), YES, NO);
    self.discard = Action(@"Discard side", self, @selector(discardSide:), NO, NO);
    self.fullSize = Action(@"View full size", self, @selector(viewFullSize:), NO, NO);
    self.fullSize.frame = NSMakeRect(425, 111, 105, 34);
    self.discard.frame = NSMakeRect(536, 111, 105, 34);
    self.approve.frame = NSMakeRect(647, 111, 111, 34);
    for (NSView *view in @[self.preview, self.autoArea, self.wholeBed, self.adjustArea, self.approve, self.discard, self.fullSize, self.devices, self.resolution, self.bedPreview, self.scan, self.retry, self.status, self.finish]) [content addSubview:view];
    self.emptyHint = Label(@"", 15, NSFontWeightMedium, Muted(), NSZeroRect);
    self.emptyHint.alignment = NSTextAlignmentCenter;
    [content addSubview:self.emptyHint];
    [self addApprovedRail:content];
    [self updateReviewControls];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    NSURL *pictures = [NSFileManager.defaultManager URLsForDirectory:NSPicturesDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *originals = [pictures URLByAppendingPathComponent:@"Seatback Scans" isDirectory:YES];
    NSError *error = nil;
    if (![NSFileManager.defaultManager createDirectoryAtURL:originals withIntermediateDirectories:YES attributes:nil error:&error]) {
        fprintf(stderr, "%s\n", error.localizedDescription.UTF8String);
        exit(1);
    }
    self.originals = originals;
    [self buildWindow];
    self.browser = [ICDeviceBrowser new];
    self.browser.delegate = self;
    self.browser.browsedDeviceTypeMask = (ICDeviceTypeMask)(ICDeviceTypeMaskScanner | ICDeviceLocationTypeMaskLocal | ICDeviceLocationTypeMaskShared);
    [self.browser start];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}
- (void)updateReviewControls {
    NSUInteger stage = self.pending ? 1 : self.showingBatch ? 2 : 0;
    BOOL capture = stage == 0, batch = stage == 2;
    for (NSUInteger i = 0; i < self.steps.count; i++) {
        NSTextField *label = self.steps[i];
        label.drawsBackground = i == stage;
        label.backgroundColor = Ink();
        label.textColor = i == stage ? NSColor.whiteColor : Muted();
        [label setAccessibilityValue:i == stage ? @"Current step" : nil];
    }
    self.stageTitle.stringValue = batch ? @"Approved scans" : [NSString stringWithFormat:
        capture ? @"Prepare side %ld" : @"Review side %ld", (long)self.count + 1];
    for (NSView *control in self.setupControls) control.hidden = !capture;
    self.emptyHint.hidden = !capture || self.preview.image != nil || self.scanning;
    self.emptyHint.frame = NSMakeRect(NSMinX(self.preview.frame), NSMidY(self.preview.frame)-12, NSWidth(self.preview.frame), 24);
    self.emptyHint.stringValue = self.panelCount ? @"Select the panel faces on the glass to enable Scan side." : @"Place the card on the glass, then choose Scan side.";
    if (self.selectedFaces.count) self.emptyHint.stringValue = @"Choose Scan side to capture the selected faces.";
    self.stageHint.hidden = capture;
    self.stageHint.stringValue = batch ? @"Add the approved scans to this card, or place another side on the glass."
        : @"Check the scanned image, then approve it or discard it and try again.";
    self.picker.hidden = batch || !self.panelCount;
    self.scan.hidden = !capture;
    self.another.hidden = self.batchTitle.hidden = !batch;
    self.batchTitle.stringValue = [NSString stringWithFormat:@"%ld approved %@", (long)self.count, self.count == 1 ? @"scan" : @"scans"];
    self.finish.hidden = !self.count || stage == 1;
    self.finish.frame = batch ? NSMakeRect(577,95,181,38) : NSMakeRect(577,13,181,34);
    self.autoArea.hidden = self.wholeBed.hidden = !self.preview.editingArea;
    self.autoArea.enabled = !NSIsEmptyRect(self.detectedDocuments);
    self.adjustArea.hidden = !self.preview.editingArea || !self.preview.focusArea;
    self.approve.hidden = self.discard.hidden = self.fullSize.hidden = !self.pending || self.preview.editingArea;
    self.approve.enabled = self.pending && self.preview.image && !self.scanning && (!self.panelCount || self.selectedFaces.count);
    self.discard.enabled = self.pending && !self.scanning;
    self.fullSize.enabled = self.pending != nil;
    BOOL ready = capture && self.scannerReady && !self.scanning && !self.pending;
    BOOL assigned = !self.panelCount || self.selectedFaces.count > 0;
    self.scan.enabled = ready && assigned;
    self.scan.toolTip = assigned ? @"Capture this side at the selected resolution." : @"Select at least one panel face to enable Scan side.";
    self.bedPreview.enabled = ready && self.scanner.selectedFunctionalUnit.canPerformOverviewScan;
    self.bedPreview.toolTip = self.scannerReady && !self.scanner.selectedFunctionalUnit.canPerformOverviewScan
        ? @"This scanner does not support a bed overview." : @"Preview the scanner bed before choosing panel faces.";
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
    if (self.pending || self.showingBatch || self.preview.editingArea) return;
    self.status.stringValue = self.scannerReady ? @"Ready. Place one side on the scanner glass." : @"Scanner settings unavailable. Click Reconnect.";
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
    if (self.preview.focusArea) self.status.stringValue = @"Card area selected with up to 300 px of margin.";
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
            ? @"Full bed selected. Drag on the preview to adjust the scan area."
            : @"Card area selected with up to 300 px of margin.")
        : @"No bed preview received. Try Preview again or continue with the full bed.");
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
    NSArray *faces = self.selectedFaces;
    if (self.panelCount && !faces.count) return;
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
    self.approvedFaces[target.lastPathComponent] = faces;
    // Publish a small preview atomically so orientation can start during the next scan.
    NSBitmapImageRep *rep = [NSBitmapImageRep imageRepWithData:self.preview.image.TIFFRepresentation];
    NSData *jpeg = [rep representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@0.9}];
    [jpeg writeToURL:[self.staging URLByAppendingPathComponent:[name stringByAppendingString:@".preview"]] atomically:YES];
    [self.associatedFaces addObjectsFromArray:faces];
    for (NSButton *button in self.faceButtons) [self updateFaceButton:button];
    [self appendApprovedImage:self.preview.image faces:faces];
    [self clearFaces];
    self.count++;
    self.showingBatch = YES;
    self.status.stringValue = @"Side approved.";
    [self updateReviewControls];
}
- (void)anotherSide:(id)sender {
    if (!self.showingBatch || self.pending || self.scanning) return;
    self.showingBatch = NO;
    self.preview.image = nil;
    self.status.stringValue = self.scannerReady ? @"Place the next side on the scanner glass." : @"Connect a scanner to capture another side.";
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
        controller.panelCount = MAX(0, MIN(128, atoi(argv[2])));
        controller.booklet = atoi(argv[3]) == 1;
        app.delegate = controller;
        [app run];
        return 0;
    }
}
