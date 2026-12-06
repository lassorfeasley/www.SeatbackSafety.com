// Build with ops/scanner/ScanAreaView.m and the Cocoa and Vision frameworks.
#import "../ops/scanner/ScanAreaView.h"
#include <assert.h>

static void checkBounds(CGContextRef ctx, NSRect expected) {
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    NSRect bounds = DocumentBounds(image);
    CGImageRelease(image);
    if (NSIsEmptyRect(expected)) {
        assert(NSIsEmptyRect(bounds));
        return;
    }
    NSRect actual = ScannerArea(bounds, NSMakeSize(600, 800));
    // Map the scanner's top-down Y back to the synthetic drawing coordinates.
    actual.origin.y = 800 - NSMaxY(actual);
    assert(fabs(NSMinX(actual) - NSMinX(expected)) < 8);
    assert(fabs(NSMinY(actual) - NSMinY(expected)) < 8);
    assert(fabs(NSMaxX(actual) - NSMaxX(expected)) < 8);
    assert(fabs(NSMaxY(actual) - NSMaxY(expected)) < 8);
}

int main(void) {
    @autoreleasepool {
        CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
        CGContextRef ctx = CGBitmapContextCreate(NULL, 600, 800, 8, 0, rgb, (CGBitmapInfo)kCGImageAlphaNoneSkipLast);
        CGColorSpaceRelease(rgb);
        CGContextSetGrayFillColor(ctx, .99, 1);
        CGContextFillRect(ctx, CGRectMake(0, 0, 600, 800));
        CGContextSetGrayFillColor(ctx, .2, 1);
        CGContextFillRect(ctx, CGRectMake(440, 625, 3, 3)); // Dust away from the card
        checkBounds(ctx, NSZeroRect);
        CGContextSetGrayFillColor(ctx, .89, 1);
        NSRect card = NSMakeRect(0, 90, 275, 405); // Low contrast and flush to the bed edge
        CGContextFillRect(ctx, card);
        checkBounds(ctx, card);
        NSRect second = NSMakeRect(340, 520, 120, 140);
        CGContextFillRect(ctx, second);
        checkBounds(ctx, NSUnionRect(card, second));
        CGImageRef overview = CGBitmapContextCreateImage(ctx);
        ScanAreaView *view = [[ScanAreaView alloc] initWithFrame:NSMakeRect(0, 0, 275, 405)];
        view.image = [[NSImage alloc] initWithCGImage:overview size:NSMakeSize(600, 800)];
        view.area = NSMakeRect(0, 90./800, 275./600, 405./800);
        view.editingArea = view.focusArea = YES;
        CGColorSpaceRef displayRGB = CGColorSpaceCreateDeviceRGB();
        CGContextRef display = CGBitmapContextCreate(NULL, 275, 405, 8, 275*4, displayRGB,
                                                     kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
        [NSGraphicsContext saveGraphicsState];
        NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:display flipped:NO];
        [view drawRect:view.bounds];
        [NSGraphicsContext restoreGraphicsState];
        const unsigned char *pixels = CGBitmapContextGetData(display);
        for (int y = 10; y < 405; y += 50) for (int x = 10; x < 275; x += 50) {
            assert(abs(pixels[(y*275+x)*4] - 227) < 8);
        }
        CGColorSpaceRelease(displayRGB);
        CGContextRelease(display);
        CGImageRelease(overview);
        CGContextRelease(ctx);
    }
}
