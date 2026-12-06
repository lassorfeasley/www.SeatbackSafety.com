#import "ScanAreaView.h"
#import <Vision/Vision.h>

const NSRect FullBed = {{0, 0}, {1, 1}};

// Compare a small copy of the overview with the exposed bed. This also
// finds worn, low-contrast or partially visible cards without four corners.
static NSRect ForegroundBounds(CGImageRef image) {
    const size_t resolution = 256;
    CGFloat scale = MIN(1, (CGFloat)resolution / MAX(CGImageGetWidth(image), CGImageGetHeight(image)));
    int w = (int)round(CGImageGetWidth(image) * scale), h = (int)round(CGImageGetHeight(image) * scale);
    if (w < 24 || h < 24) return NSZeroRect;
    CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL, w, h, 8, w * 4, rgb, kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(rgb);
    if (!ctx) return NSZeroRect;
    CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), image);
    const unsigned char *pixels = CGBitmapContextGetData(ctx);
    int histogram[3][256] = {0}, samples = 0, background[3] = {0};
    // Sample inside the rim so a narrow dark scanner frame cannot dominate.
    for (int y = 3; y < h - 3; y++) for (int x = 3; x < w - 3; x++) {
        if (x != 3 && x != w-4 && y != 3 && y != h-4) continue;
        const unsigned char *pixel = pixels + (y*w+x)*4;
        for (int c = 0; c < 3; c++) histogram[c][pixel[c]]++;
        samples++;
    }
    for (int c = 0; c < 3; c++) {
        int count = 0;
        while (background[c] < 255 && (count += histogram[c][background[c]]) < samples / 2) background[c]++;
    }
    NSMutableData *maskData = [NSMutableData dataWithLength:w*h];
    unsigned char *mask = maskData.mutableBytes;
    for (int y = 2; y < h-2; y++) for (int x = 2; x < w-2; x++) {
        const unsigned char *p = pixels + 4*(y*w+x);
        for (int c = 0; c < 3; c++) if (abs(p[c] - background[c]) >= 10) mask[y*w+x] = 1;
    }
    CGContextRelease(ctx);
    NSMutableData *queueData = [NSMutableData dataWithLength:w*h*sizeof(int)];
    int *queue = queueData.mutableBytes;
    NSRect documents = NSZeroRect;
    for (int i = 0; i < w*h; i++) {
        if (!mask[i]) continue;
        int head = 0, tail = 1, left = i%w, right = left, top = i/w, bottom = top;
        queue[0] = i;
        mask[i] = 0;
        while (head < tail) {
            int pos = queue[head++], x = pos%w, y = pos/w;
            left = MIN(left,x); right = MAX(right,x); top = MIN(top,y); bottom = MAX(bottom,y);
            const int neighbors[] = {pos-1, pos+1, pos-w, pos+w};
            for (int n = 0; n < 4; n++) if (mask[neighbors[n]]) {
                mask[neighbors[n]] = 0;
                queue[tail++] = neighbors[n];
            }
        }
        if (tail < w*h*.0015 || right-left < w*.035 || bottom-top < h*.035) continue;
        // Ignore a thin connected frame around an otherwise empty bed.
        if (right-left > w*.94 && bottom-top > h*.94 && tail < w*h*.12) continue;
        if (left == 2) left = 0;
        if (top == 2) top = 0;
        if (right == w-3) right = w-1;
        if (bottom == h-3) bottom = h-1;
        documents = NSUnionRect(documents, NSMakeRect((CGFloat)left/w, (CGFloat)(h-bottom-1)/h,
                                                       (CGFloat)(right-left+1)/w, (CGFloat)(bottom-top+1)/h));
    }
    return documents;
}

NSRect DocumentBounds(CGImageRef overview) {
    VNDetectRectanglesRequest *request = [VNDetectRectanglesRequest new];
    request.maximumObservations = 0; // Include separate documents in the same scan.
    request.minimumSize = 0.10;
    request.minimumAspectRatio = 0.12;
    request.minimumConfidence = 0.75;
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:overview options:@{}];
    NSRect documents = ForegroundBounds(overview);
    if (![handler performRequests:@[request] error:nil]) return documents;
    for (VNRectangleObservation *rectangle in request.results) {
        NSRect rect = rectangle.boundingBox;
        if (rect.size.width > .94 && rect.size.height > .94) continue;
        documents = NSUnionRect(documents, rect);
    }
    return NSIntersectionRect(documents, FullBed);
}

NSRect PaddedDocuments(NSRect documents, NSSize overviewPixels, CGFloat overviewDpi, CGFloat scanDpi) {
    if (NSIsEmptyRect(documents) || overviewPixels.width <= 0 || overviewPixels.height <= 0 ||
        overviewDpi <= 0 || scanDpi <= 0) return FullBed;
    CGFloat previewMargin = 300 * overviewDpi / scanDpi;
    return NSIntersectionRect(FullBed, NSInsetRect(documents, -previewMargin / overviewPixels.width,
                                                    -previewMargin / overviewPixels.height));
}

NSRect ScannerArea(NSRect selection, NSSize bed) {
    // Image Capture addresses the bed from the upper-left, in the unit's physical measurement units.
    return NSMakeRect(NSMinX(selection) * bed.width, (1 - NSMaxY(selection)) * bed.height,
                      selection.size.width * bed.width, selection.size.height * bed.height);
}

@interface ScanAreaView ()
@property NSPoint dragStart;
@end

@implementation ScanAreaView
- (BOOL)isFlipped { return NO; }
- (NSRect)imageRect {
    NSSize size = self.image.size;
    if (size.width <= 0 || size.height <= 0) return NSZeroRect;
    CGFloat scale = MIN(NSWidth(self.bounds) / size.width, NSHeight(self.bounds) / size.height);
    CGFloat width = size.width * scale, height = size.height * scale;
    return NSMakeRect(NSMidX(self.bounds) - width / 2, NSMidY(self.bounds) - height / 2, width, height);
}
- (void)drawRect:(NSRect)dirtyRect {
    if (self.editingArea && self.focusArea) {
        NSSize size = self.image.size;
        NSRect source = NSMakeRect(self.area.origin.x * size.width, self.area.origin.y * size.height,
                                   self.area.size.width * size.width, self.area.size.height * size.height);
        CGFloat scale = MIN(NSWidth(self.bounds) / NSWidth(source), NSHeight(self.bounds) / NSHeight(source));
        NSSize shown = NSMakeSize(NSWidth(source) * scale, NSHeight(source) * scale);
        NSRect target = NSMakeRect(NSMidX(self.bounds) - shown.width/2, NSMidY(self.bounds) - shown.height/2,
                                   shown.width, shown.height);
        [self.image drawInRect:target fromRect:source operation:NSCompositingOperationSourceOver fraction:1];
        return;
    }
    [super drawRect:dirtyRect];
    if (!self.editingArea) return;
    NSRect image = self.imageRect;
    NSRect selection = NSMakeRect(NSMinX(image) + NSMinX(self.area) * NSWidth(image),
                                  NSMinY(image) + NSMinY(self.area) * NSHeight(image),
                                  NSWidth(self.area) * NSWidth(image), NSHeight(self.area) * NSHeight(image));
    NSBezierPath *shade = [NSBezierPath bezierPathWithRect:image];
    [shade appendBezierPathWithRect:selection];
    shade.windingRule = NSWindingRuleEvenOdd;
    [[NSColor colorWithWhite:0 alpha:0.42] setFill];
    [shade fill];
    [NSColor.systemYellowColor setStroke];
    [NSBezierPath strokeRect:NSInsetRect(selection, 0.5, 0.5)];
}
- (void)resetCursorRects {
    [super resetCursorRects];
    if (self.editingArea && !self.focusArea) [self addCursorRect:self.imageRect cursor:NSCursor.crosshairCursor];
}
- (void)mouseDown:(NSEvent *)event {
    self.dragStart = [self convertPoint:event.locationInWindow fromView:nil];
}
- (void)mouseDragged:(NSEvent *)event {
    NSRect image = self.imageRect;
    if (!self.editingArea || self.focusArea || !NSPointInRect(self.dragStart, image)) return;
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    NSRect drag = NSMakeRect(MIN(point.x, self.dragStart.x), MIN(point.y, self.dragStart.y),
                             fabs(point.x - self.dragStart.x), fabs(point.y - self.dragStart.y));
    drag = NSIntersectionRect(drag, image);
    if (NSWidth(drag) < 3 || NSHeight(drag) < 3) return;
    self.area = NSMakeRect((NSMinX(drag) - NSMinX(image)) / NSWidth(image),
                           (NSMinY(drag) - NSMinY(image)) / NSHeight(image),
                           NSWidth(drag) / NSWidth(image), NSHeight(drag) / NSHeight(image));
    self.manualArea = YES;
    [self setNeedsDisplay:YES];
}
@end
