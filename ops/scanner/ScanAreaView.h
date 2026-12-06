#import <Cocoa/Cocoa.h>

// The preview uses normalized, bottom-left image coordinates.
extern const NSRect FullBed;
NSRect DocumentBounds(CGImageRef overview);
NSRect PaddedDocuments(NSRect documents, NSSize overviewPixels, CGFloat overviewDpi, CGFloat scanDpi);
NSRect ScannerArea(NSRect selection, NSSize bed);

@interface ScanAreaView : NSImageView
@property BOOL editingArea;
@property BOOL focusArea;
@property BOOL manualArea;
@property NSRect area;
@end
